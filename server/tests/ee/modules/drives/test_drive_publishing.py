"""Drive download links follow Settings › Publishing: off stops them, approval sends a request to My work once,
approvers decide (not their own when a second approver is required), and Take everything down stops them too."""

from __future__ import annotations

import types
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from src.modules.drives import publishing as P
from src.modules.drives.service import DriveFailure

ORG, OWNER, ADMIN, ADMIN2 = (str(uuid.uuid4()) for _ in range(4))


class FakeDB:
    def __init__(self, row):
        self.row, self.commits = row, 0

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def get(self, model, key):
        return self.row if str(key) == str(self.row.id) else None

    async def commit(self):
        self.commits += 1


@pytest.fixture
def world(monkeypatch):
    row = types.SimpleNamespace(id=uuid.uuid4(), organization_id=ORG, owner_id=OWNER, kind="export", name="Sales",
                                state={}, deleted_at=None)
    db = FakeDB(row)
    rules = {"public": "approval", "expiry_days": None, "second_approver": False}
    sent, audits = [], []
    monkeypatch.setattr(P, "async_session", lambda: db)

    async def get_policy(_db, _org):
        return dict(rules)

    async def approvers(_db, _org):
        return [ADMIN, ADMIN2]

    async def notify(_db, ids, *, actor_id, metadata):
        sent.append((list(ids), metadata))

    async def audit(event, **kw):
        audits.append(event)

    async def nothing(*a, **k):
        return None

    async def names(_db, ids, leave_out=None):
        return [str(i)[:4] for i in ids if str(i) != str(leave_out)]

    monkeypatch.setattr(P.policy, "get_policy", get_policy)
    monkeypatch.setattr(P.policy, "approvers", approvers)
    monkeypatch.setattr(P.policy, "notify_people", notify)
    monkeypatch.setattr(P.policy, "audit", audit)
    monkeypatch.setattr(P.policy, "email_approvers", nothing)
    monkeypatch.setattr(P.policy, "approver_names", names)
    return types.SimpleNamespace(row=row, db=db, rules=rules, sent=sent, audits=audits)


@pytest.mark.asyncio
async def test_a_member_asks_once_and_the_request_reaches_the_approvers(world):
    with pytest.raises(P.NeedsApproval) as first:
        await P.ask(world.row, OWNER)
    assert world.row.state["public"]["status"] == "pending" and len(first.value.approvers) == 2
    (ids, meta), = world.sent
    assert set(ids) == {ADMIN, ADMIN2} and meta["kind"] == "drive_link" and meta["state"] == "waiting"
    assert meta["href"] == "/settings?tab=publishing" and meta["link_id"] == str(world.row.id)
    with pytest.raises(P.NeedsApproval):  # asking again doesn't send a second request
        await P.ask(world.row, OWNER)
    assert len(world.sent) == 1
    with pytest.raises(DriveFailure):  # no download until approved
        await P.require_open(world.row)


@pytest.mark.asyncio
async def test_approved_links_open_until_the_publishing_expiry(world):
    with pytest.raises(P.NeedsApproval):
        await P.ask(world.row, OWNER)
    out = await P.decide(world.row.id, ADMIN, ORG, "approve")
    assert out["status"] == "active" and world.sent[-1][1]["state"] == "approved" and world.sent[-1][0] == [OWNER]
    assert await P.ask(world.row, OWNER) == "active"
    await P.require_open(world.row)
    world.rules["expiry_days"] = 7
    world.row.state["public"]["approved_at"] = (datetime.now(timezone.utc) - timedelta(days=8)).isoformat()
    with pytest.raises(DriveFailure):
        await P.require_open(world.row)


@pytest.mark.asyncio
async def test_an_approver_publishes_directly_and_members_mode_needs_nobody(world):
    assert await P.ask(world.row, ADMIN) == "active" and not world.sent
    world.row.state = {}
    world.rules["public"] = "members"
    assert await P.ask(world.row, OWNER) == "active"


@pytest.mark.asyncio
async def test_outside_sharing_off_refuses_new_links_and_stops_old_ones(world):
    assert await P.ask(world.row, ADMIN) == "active"
    world.rules["public"] = "off"
    with pytest.raises(HTTPException) as refused:
        await P.ask(world.row, ADMIN)
    assert refused.value.status_code == 403
    with pytest.raises(DriveFailure):
        await P.require_open(world.row)


@pytest.mark.asyncio
async def test_with_a_second_approver_nobody_approves_their_own_request(world):
    world.rules["second_approver"] = True
    with pytest.raises(P.NeedsApproval):
        await P.ask(world.row, ADMIN)  # an approver's own link waits for the other one
    with pytest.raises(HTTPException) as own:
        await P.decide(world.row.id, ADMIN, ORG, "approve")
    assert own.value.status_code == 403
    assert (await P.decide(world.row.id, ADMIN2, ORG, "approve"))["status"] == "active"


@pytest.mark.asyncio
async def test_members_cannot_decide_and_admins_can_turn_links_off(world):
    with pytest.raises(P.NeedsApproval):
        await P.ask(world.row, OWNER)
    with pytest.raises(HTTPException):
        await P.decide(world.row.id, OWNER, ORG, "approve")
    assert (await P.decide(world.row.id, ADMIN, ORG, "decline"))["status"] == "declined"
    with pytest.raises(HTTPException) as gone:  # a decided request can't be decided again
        await P.decide(world.row.id, ADMIN, ORG, "approve")
    assert gone.value.status_code == 409
    assert (await P.decide(world.row.id, ADMIN, ORG, "off"))["status"] == "off"


@pytest.mark.asyncio
async def test_without_an_organization_links_need_no_approval(world):
    world.row.organization_id = None
    assert await P.ask(world.row, OWNER) == "active"
    await P.require_open(world.row)


def test_take_everything_down_includes_drive_links():
    from src.modules.feed import publish_policy

    assert "drive_links" in publish_policy.TAKE_DOWN


def test_my_work_wording_for_drive_link_requests():
    from src.modules.notifications.inbox_service import _feed_approval_copy

    title, message = _feed_approval_copy("Dara", {"kind": "drive_link", "state": "waiting", "title": "Sales"})
    assert title == "Drive · Approval needed" and "Sales" in message and "Dara" in message
    assert _feed_approval_copy("Dara", {"kind": "drive_link", "state": "approved", "title": "Sales"})[0].endswith("approved")
