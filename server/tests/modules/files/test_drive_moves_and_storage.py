"""Drive safety: storage against the plan, and moving a file between places of one organization (rights, the
organization's move-out rule, never into another organization). No database: everything around is faked."""
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException

from src.modules.files import quota
from src.modules.files import router as R

ORG, ME, OTHER, P1, P2 = (str(uuid.uuid4()) for _ in range(5))


class _Scalar:
    def __init__(self, v):
        self.v = v

    def scalar(self):
        return self.v


class _QuotaDb:
    def __init__(self, used):
        self.used = used

    async def execute(self, *_a, **_k):
        return _Scalar(self.used)


@pytest.mark.asyncio
async def test_storage_counts_against_the_plan_and_unlimited_plans_never_refuse():
    with patch("src.core.deployment_mode.is_self_host_deployment", lambda: False), \
         patch("src.modules.pricing.feature_gate.get_organization_plan", AsyncMock(return_value="free"), create=True), \
         patch("src.modules.pricing.plans.get_plan_config", lambda p: {"storage_limit_gb": 5}):
        s = await quota.storage(_QuotaDb(1024), ORG)
        assert s == {"used_bytes": 1024, "limit_bytes": 5 * 1024 ** 3, "plan": "free", "hard": True}
        await quota.ensure_room(_QuotaDb(1024), ORG, 1024)
        with pytest.raises(HTTPException) as e:
            await quota.ensure_room(_QuotaDb(5 * 1024 ** 3 - 10), ORG, 100)
    assert e.value.status_code == 507 and "storage is full" in e.value.detail and "Free plan" in e.value.detail
    with patch("src.core.deployment_mode.is_self_host_deployment", lambda: False), \
         patch("src.modules.pricing.feature_gate.get_organization_plan", AsyncMock(return_value="enterprise"), create=True), \
         patch("src.modules.pricing.plans.get_plan_config", lambda p: {"storage_limit_gb": -1}):
        await quota.ensure_room(_QuotaDb(10 ** 15), ORG, 10 ** 12)


@pytest.mark.asyncio
async def test_paid_plans_include_the_larger_of_the_plan_and_their_members_and_are_billed_past_it():
    with patch("src.core.deployment_mode.is_self_host_deployment", lambda: False), \
         patch("src.modules.pricing.feature_gate.get_organization_plan", AsyncMock(return_value="team"), create=True), \
         patch.object(quota, "_paid_seats", AsyncMock(return_value=30)):
        s = await quota.storage(_QuotaDb(700 * 1024 ** 3), ORG)
        assert s["hard"] is False and s["limit_bytes"] == 600 * 1024 ** 3  # 30 members x 20 GB > Team's 500 GB
        await quota.ensure_room(_QuotaDb(700 * 1024 ** 3), ORG, 1024 ** 3)  # past it: billed, not refused
    assert quota.included_gb("team", 5) == 500 and quota.included_gb("pro", 1) == 100
    assert quota.included_gb("free", 9) == 5 and quota.included_gb("enterprise", 50) is None


def test_billing_includes_the_same_storage_the_drive_shows():
    from src.modules.pricing.platform_usage import overage

    lines = overage({"storage_gb": 650.0, "run_minutes": 0, "warehouse_scan_gb": 0}, 30, "team")["lines"]
    assert lines["storage_gb"]["included"] == 600 and lines["storage_gb"]["over"] == 50
    assert "storage_gb" not in overage({"storage_gb": 10 ** 6}, 3, "enterprise")["lines"]


class _Db:
    def __init__(self, projects):
        self.projects = projects
        self.committed = False

    async def get(self, model, ident):
        return self.projects.get(str(ident))

    async def commit(self):
        self.committed = True

    async def refresh(self, obj):
        pass


def _file(owner=ME, project=P1):
    return SimpleNamespace(id=uuid.uuid4(), name="a.pdf", user_id=uuid.UUID(owner), project_id=uuid.UUID(project) if project else None,
                           folder_id=None, detail={})


async def _transfer(f, to, *, rule="editors", admin=False, editor=False, projects=None):
    caller = SimpleNamespace(user_id=ME, organization_id=ORG, project_id=str(f.project_id) if f.project_id else None)
    db = _Db(projects if projects is not None else {P2: SimpleNamespace(organization_id=uuid.UUID(ORG))})
    audit = AsyncMock()
    with patch.object(R, "_caller", AsyncMock(return_value=caller)), patch.object(R, "_load_file", AsyncMock(return_value=f)), \
         patch.object(R, "_may", AsyncMock(return_value=editor)), patch.object(R, "_audit", audit), \
         patch.object(R, "file_dict", lambda f, c: {"id": str(f.id), "project_id": str(f.project_id) if f.project_id else None}), \
         patch("src.modules.workspace.drive_rules.get_rules", AsyncMock(return_value={"move_out": rule})), \
         patch("src.modules.workspace.drive_rules.is_admin", AsyncMock(return_value=admin)):
        out = await R.transfer_file(str(f.id), R.TransferIn(to_project_id=to), project_id=caller.project_id,
                                    current_token={}, db=db)
    return out, audit, db


@pytest.mark.asyncio
async def test_a_move_between_projects_keeps_where_the_bytes_are_and_is_audited():
    f = _file()
    out, audit, db = await _transfer(f, P2)
    assert out["project_id"] == P2 and f.detail["stored_project_id"] == P1 and db.committed
    assert audit.await_args.args[1] == "file_transferred" and audit.await_args.kwargs["from_project_id"] == P1


@pytest.mark.asyncio
async def test_the_organization_rule_and_rights_decide():
    with pytest.raises(HTTPException) as off:
        await _transfer(_file(), P2, rule="off")
    assert off.value.status_code == 403 and "Copy it instead" in off.value.detail
    with pytest.raises(HTTPException) as admins:
        await _transfer(_file(), P2, rule="admins")
    assert "owners and admins" in admins.value.detail
    await _transfer(_file(), P2, rule="admins", admin=True)
    with pytest.raises(HTTPException) as theirs:
        await _transfer(_file(owner=OTHER), P2)
    assert "uploader or a data editor" in theirs.value.detail
    with pytest.raises(HTTPException) as mine_only:
        await _transfer(_file(owner=OTHER), None, editor=True)
    assert "Only your own files can go to My files" in mine_only.value.detail


@pytest.mark.asyncio
async def test_never_into_another_organization():
    elsewhere = {P2: SimpleNamespace(organization_id=uuid.uuid4())}
    with pytest.raises(HTTPException) as e:
        await _transfer(_file(), P2, projects=elsewhere)
    assert e.value.status_code == 404
