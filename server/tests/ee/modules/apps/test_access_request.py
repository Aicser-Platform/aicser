"""A link to an app that isn't shared with someone: they can ask for access, the app's admins get one notice a day
from them, and to anyone outside the app's organization the app doesn't exist."""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from src.modules.apps import router as R
from src.modules.notifications import notices

ORG, OTHER_ORG = "0b94030e-5d22-427c-a109-89ace1073ee1", "11111111-2222-3333-4444-555555555555"
APP = "af627df3-f2c3-44f6-b9f2-0b40e9e5c2de"
ASKER, OWNER, ADMIN = "fb3954a3-f8d4-4d47-8b51-f603fdc12c9e", "a1a1a1a1-0000-0000-0000-000000000001", "a1a1a1a1-0000-0000-0000-000000000002"


@pytest.fixture
def world(monkeypatch):
    sent = []
    state = {"member_of": {ORG}, "access": {"default_role": "none", "members": {ADMIN: "admin"}}}

    async def app_org(app_id):
        return ORG if app_id == APP else None

    async def resolve(caller, db, requested=None):
        caller.organization_id = requested if requested in state["member_of"] else None
        return caller

    async def load(app_id, org, include_archived=False):
        return SimpleNamespace(id=APP, access=state["access"], created_by=OWNER, project_id=None, spec={"name": "CRM"})

    async def actor(caller, project=None):
        return R.policy.Actor(user_id=caller.user_id)

    async def members(org, ids):
        return [i for i in ids if i in {OWNER, ADMIN}]

    async def org_admins(org):
        return ["org-admin"]

    async def send(recipients, **kw):
        sent.append((sorted(recipients), kw))
        return len(recipients)

    monkeypatch.setattr(R, "_app_organization", app_org)
    monkeypatch.setattr(R, "resolve_organization", resolve)
    monkeypatch.setattr(R.S, "load", load)
    monkeypatch.setattr(R, "_actor", actor)
    monkeypatch.setattr(notices, "org_member_ids", members)
    monkeypatch.setattr(notices, "org_admin_ids", org_admins)
    monkeypatch.setattr(notices, "send", send)
    return SimpleNamespace(sent=sent, state=state)


def _token():
    return {"id": ASKER, "email": "sam@example.com"}


@pytest.mark.asyncio
async def test_the_app_admins_hear_who_asks_and_where_to_grant_it(world):
    out = await R.ask_for_access(APP, R.AccessAskIn(note="  for the  Q3 deals "), current_token=_token())
    assert out == {"state": "asked"}
    recipients, notice = world.sent[0]
    assert recipients == sorted([OWNER, ADMIN])
    assert notice["message"] == "sam@example.com asks to open CRM. “for the Q3 deals”"
    assert notice["href"] == f"/apps?app={APP}&settings=access"
    assert notice["key"].startswith(f"app-access:{APP}:{ASKER}:")  # one a day per person


@pytest.mark.asyncio
async def test_someone_who_can_already_open_it_is_told_so(world):
    world.state["access"] = {"default_role": "viewer"}
    assert await R.ask_for_access(APP, None, current_token=_token()) == {"state": "open"}
    assert world.sent == []


@pytest.mark.asyncio
@pytest.mark.parametrize("app_id", [APP, "no-such-app"])
async def test_outside_the_organization_an_app_does_not_exist(world, app_id):
    world.state["member_of"] = {OTHER_ORG}
    with pytest.raises(HTTPException) as err:
        await R.ask_for_access(app_id, None, current_token=_token())
    assert err.value.status_code == 404
    assert world.sent == []
