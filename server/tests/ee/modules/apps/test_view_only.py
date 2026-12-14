"""Someone the organization lets only look (no data:edit, which every write route checks) is a viewer in every
app, whatever the app's own access says: the screens then hide what the server would refuse."""

import pytest
from fastapi import HTTPException

from src.modules.apps import policy
from src.modules.apps.policy import Actor, AppForbidden

ME = "fb3954a3-f8d4-4d47-8b51-f603fdc12c9e"
EDITOR_ACCESS = {"default_role": "editor", "members": {ME: "admin"}}


def test_without_data_edit_an_apps_editor_or_admin_is_a_viewer():
    looker = Actor(user_id=ME, can_write=False)
    assert policy.role_of(EDITOR_ACCESS, looker) == "viewer"
    assert policy.role_of({"default_role": "editor"}, looker) == "viewer"
    assert policy.role_of({"default_role": "none"}, looker) == "none"  # still can't see an app closed to them
    with pytest.raises(AppForbidden, match="only view"):
        policy.require(EDITOR_ACCESS, looker, "editor")
    # With it, the app's own access decides, as before; an organization admin is always an admin.
    assert policy.role_of(EDITOR_ACCESS, Actor(user_id=ME)) == "admin"
    assert policy.role_of({"default_role": "viewer"}, Actor(user_id=ME, org_admin=True, can_write=False)) == "admin"


@pytest.mark.asyncio
async def test_the_apps_api_asks_whether_the_organization_lets_them_change_data(monkeypatch):
    from src.modules.authentication.rbac import guard
    from src.modules.authentication.rbac.rbac_service import RBACService

    allowed = {"data:view"}

    async def check(user_id, permission_code, organization_id=None, project_id=None, **_):
        return permission_code in allowed

    async def require(user_id, permission_code, *, organization_id=None, project_id=None):
        if permission_code not in allowed:
            raise HTTPException(status_code=403)

    monkeypatch.setattr(RBACService, "check_permission", staticmethod(check))
    monkeypatch.setattr(guard, "require_permission", require)
    org = "af627df3-f2c3-44f6-b9f2-0b40e9e5c2de"
    assert (await policy.actor_for(ME, None, org, check_write=True)).can_write is False
    assert (await policy.actor_for(ME, None, org)).can_write is True  # chats and exports: unchanged
    allowed.add("data:edit")
    assert (await policy.actor_for(ME, None, org, check_write=True)).can_write is True


@pytest.mark.asyncio
async def test_a_project_editor_edits_that_projects_apps(monkeypatch):
    """The role in the app's own project counts: an organization member who is an editor of the project the app
    lives in can change its records (the route's check), and sees the edit buttons (their role)."""
    from types import SimpleNamespace

    from src.modules.apps import router as R
    from src.modules.apps import service as S

    org, project = "af627df3-f2c3-44f6-b9f2-0b40e9e5c2de", "992860a8-39e9-49df-b9ed-68a9b5f46e42"
    checked = []

    async def resolve(caller, db, requested=None):
        caller.organization_id = org
        return caller

    async def require(user_id, permission_code, *, organization_id=None, project_id=None):
        checked.append((permission_code, project_id))
        if permission_code == "data:edit" and project_id != project:
            raise HTTPException(status_code=403)

    async def load(app_id, organization_id, **_kw):
        return SimpleNamespace(id=app_id, project_id=project, access={"default_role": "editor"})

    async def actor_for(user_id, email, organization_id, *, check_write=False, project_id=None):
        writes = True
        try:
            await require(user_id, "data:edit", organization_id=organization_id, project_id=project_id)
        except HTTPException:
            writes = False
        return Actor(user_id=user_id, can_write=writes)

    monkeypatch.setattr(R, "resolve_organization", resolve)
    monkeypatch.setattr(R, "require_permission", require)
    monkeypatch.setattr(S, "load", load)
    monkeypatch.setattr(policy, "actor_for", actor_for)
    _, actor, app = await R._ctx({"id": ME}, "app-1", "data:edit")
    assert ("data:edit", project) in checked
    assert policy.role_of(app.access, actor) == "editor"
