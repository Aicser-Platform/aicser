"""Private projects, narrow admin roles and the permission-check fixes that come with them."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest
from fastapi import HTTPException

from ee.modules.authentication.rbac import rbac_service as RS
from ee.modules.authentication.rbac.rbac_service import RBACService

P = RS.privacy  # the module rbac_service consults

MEMBER = {"org:view", "project:view", "chat:view", "chat:edit", "data:view", "knowledge:search"}
ADMIN = MEMBER | {"project:edit", "project:delete", "data:delete", "chat:delete"}


# ── the rule itself ──────────────────────────────────────────────────────────

def test_rules_default_to_private_and_stay_in_bounds():
    assert P.clean({}) == {"private_projects": "private", "review_hours": 24, "tell_owner": True, "hand_over_to": "manager"}
    rules = P.clean({"private_projects": "everyone", "review_hours": 900, "tell_owner": False, "hand_over_to": "x"})
    assert rules == {"private_projects": "private", "review_hours": 72, "tell_owner": False, "hand_over_to": "manager"}
    assert P.clean({"private_projects": "review", "review_hours": 0})["review_hours"] == 1


def test_private_mode_gives_nobody_anything_from_the_organization():
    assert P.allowed_from_organization(ADMIN, "private", reviewing=True) == set()
    assert P.allowed_from_organization(MEMBER, "private", reviewing=False) == set()


def test_open_mode_opens_to_owners_and_admins_only():
    assert P.allowed_from_organization(ADMIN, "open", reviewing=False) == ADMIN
    assert P.allowed_from_organization(MEMBER, "open", reviewing=False) == set()


def test_a_review_reads_and_never_changes():
    got = P.allowed_from_organization(ADMIN, "review", reviewing=True)
    assert got == {"org:view", "project:view", "chat:view", "data:view", "knowledge:search"}
    assert P.allowed_from_organization(ADMIN, "review", reviewing=False) == set()


# ── where every permission is decided ────────────────────────────────────────

def _perms(project_perms, org_perms):
    async def fake(user_id, organization_id=None, project_id=None, session=None):
        return set(project_perms) if project_id else set(org_perms)
    return fake


async def _check(code, *, private, mode, project_perms=(), org_perms=ADMIN, reviewing=False):
    org, project = str(uuid4()), str(uuid4())
    with patch.object(RBACService, "get_user_permissions", side_effect=_perms(project_perms, org_perms)), \
         patch.object(RBACService, "_is_self_host_default_project_for_non_admin", AsyncMock(return_value=False)), \
         patch.object(P, "project_privacy", AsyncMock(return_value=(private, org))), \
         patch.object(P, "load", AsyncMock(return_value=P.clean({"private_projects": mode}))), \
         patch.object(P, "reviewing", AsyncMock(return_value=reviewing)):
        return await RBACService.check_permission(str(uuid4()), code, org, project)


@pytest.mark.asyncio
async def test_an_admin_cannot_open_a_members_private_project():
    assert await _check("chat:view", private=True, mode="private") is False
    assert await _check("data:delete", private=True, mode="private") is False


@pytest.mark.asyncio
async def test_a_member_cannot_read_someone_elses_private_project_by_its_id():
    assert await _check("chat:view", private=True, mode="open", org_perms=MEMBER) is False


@pytest.mark.asyncio
async def test_the_projects_own_people_are_unaffected():
    assert await _check("chat:edit", private=True, mode="private", project_perms={"chat:edit"}) is True


@pytest.mark.asyncio
async def test_shared_projects_keep_organization_wide_permissions():
    assert await _check("data:delete", private=False, mode="private") is True


@pytest.mark.asyncio
async def test_open_mode_and_reviews():
    assert await _check("data:delete", private=True, mode="open") is True
    assert await _check("chat:view", private=True, mode="review", reviewing=True) is True
    assert await _check("chat:edit", private=True, mode="review", reviewing=True) is False
    assert await _check("chat:view", private=True, mode="review", reviewing=False) is False


@pytest.mark.asyncio
async def test_a_failed_privacy_lookup_keeps_the_project_closed():
    with patch.object(P, "project_privacy", AsyncMock(side_effect=RuntimeError("db down"))):
        assert await P.limit("u", str(uuid4()), ADMIN) == set()


@pytest.mark.asyncio
async def test_a_review_needs_a_reason_and_the_review_rule():
    with patch.object(P, "load", AsyncMock(return_value=P.clean({}))):
        with pytest.raises(ValueError, match="Say why"):
            await P.start_review("o", "p", "u", "because")
        with pytest.raises(ValueError, match="doesn't allow"):
            await P.start_review("o", "p", "u", "Legal asked for the March contracts.")


# ── the permission-check fixes ───────────────────────────────────────────────

@pytest.mark.asyncio
async def test_organization_checks_count_organization_roles_only():
    """A role in one project isn't a permission across the organization (rbac/database.py)."""
    from ee.modules.authentication.rbac import database as D

    seen = {}

    class FakeDB:
        async def execute(self, query):
            seen["sql"] = str(query.compile(compile_kwargs={"literal_binds": False}))
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: []))

    await D.get_user_permissions(str(uuid4()), str(uuid4()), None, FakeDB())
    assert "user_roles.project_id IS NULL" in seen["sql"]
    seen.clear()
    await D.get_user_permissions(str(uuid4()), str(uuid4()), str(uuid4()), FakeDB())
    assert "user_roles.project_id =" in seen["sql"] and "IS NULL" not in seen["sql"]


@pytest.mark.asyncio
async def test_a_role_check_that_fails_refuses():
    from ee.modules.authentication.rbac.decorators import require_role

    @require_role("org_admin", resource_type="organization")
    async def route(organization_id=None, current_token=None):
        return "ran"

    with patch.object(RBACService, "has_role", AsyncMock(side_effect=RuntimeError("db down"))):
        with pytest.raises(HTTPException) as err:
            await route(organization_id=str(uuid4()), current_token={"id": str(uuid4())})
    assert err.value.status_code == 403
    with patch.object(RBACService, "has_role", AsyncMock(return_value=True)):
        assert await route(organization_id=str(uuid4()), current_token={"id": str(uuid4())}) == "ran"


def test_an_account_switched_off_is_recognised():
    from src.shared.security_policy import account_off

    assert account_off(False, "active") is True
    assert account_off(True, "Suspended") is True
    assert account_off(None, None) is False
    assert account_off(True, "pending") is False


# ── narrow admin roles ───────────────────────────────────────────────────────

def test_narrow_admin_roles_are_members_with_one_area():
    import importlib

    seed = importlib.import_module("ee.scripts.seed_rbac")
    roles = {
        "org_billing_admin": {"org:manage_billing", "org:view_billing"},
        "org_people_admin": {"org:manage_users", "org:invite"},
        "org_security_admin": {"org:manage_security", "org:review_private", "audit:view"},
        "org_auditor": {"audit:view", "org:view_billing"},
    }
    src = open(seed.__file__).read()
    for name, extra in roles.items():
        assert f'"name": "{name}"' in src
        assert name in RBACService.SYSTEM_ROLE_NAMES
    assert set(seed.MEMBER_PERMISSIONS) >= {"ai:use", "chat:create"}
    for code in ("project:edit", "org:edit", "org:review_private"):
        assert code not in seed.MEMBER_PERMISSIONS and code not in seed.VIEWER_PERMISSIONS
