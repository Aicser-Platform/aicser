"""An assistant's action beyond the asker's authority: requests to the deciders, pause, resume on every yes."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from src.core import authority
from src.modules.agent import authority_gate as G
from src.modules.agent import service as S
from src.modules.notifications import approval_requests as AR


class Store:
    def __init__(self):
        self.rows = {}

    async def create(self, kind, *, decider_id, payload, **kw):
        rid = f"r{len(self.rows)}"
        self.rows[rid] = {"id": rid, "kind": kind, "decider_id": decider_id, "status": "pending", "payload": payload}
        return self.rows[rid]

    async def siblings(self, key):
        return [r for r in self.rows.values() if r["payload"]["group_key"] == key]

    async def withdraw(self, ids):
        for i in ids:
            if self.rows[i]["status"] == "pending":
                self.rows[i]["status"] = "withdrawn"


@pytest.fixture
def world(monkeypatch):
    store = Store()
    monkeypatch.setattr(AR, "create", store.create)
    monkeypatch.setattr(AR, "siblings", store.siblings)
    monkeypatch.setattr(AR, "withdraw", store.withdraw)

    async def fake_names(ids):
        return {i: i.title() for i in ids}

    monkeypatch.setattr(authority, "names", fake_names)
    run = SimpleNamespace(id="run-1", goal="Pay the supplier", status="waiting_approval", pending={})
    enqueued = []

    async def get_run(_id):
        return run

    async def update_run(_id, **fields):
        for k, v in fields.items():
            setattr(run, k, v)

    async def enqueue(run_id, decided, job_suffix=""):
        enqueued.append(decided)

    from src.modules.agent import workspace as W

    monkeypatch.setattr(W, "get_run", get_run)
    monkeypatch.setattr(W, "update_run", update_run)
    monkeypatch.setattr(S, "_enqueue", enqueue)
    return SimpleNamespace(store=store, run=run, enqueued=enqueued)


def _decision(monkeypatch, groups):
    async def decide(org, requester, area, amount):
        return authority.Decision(area=area, amount=amount, rule={"area": area}, groups=groups)

    monkeypatch.setattr(authority, "decide", decide)


SPEC = SimpleNamespace(name="payments_refund", description="Refund a customer payment. Money leaves the account.")
CALLER = SimpleNamespace(user_id="staff", organization_id="org-1")
CALL = {"name": "payments_refund", "arguments": {"amount": 25000}}


async def _pause(world, monkeypatch, groups):
    _decision(monkeypatch, groups)
    monkeypatch.setattr("src.core.autonomy.area_of", lambda name: "payments")
    needed = await G.check(world.run, CALLER, SPEC, CALL, "call-1")
    world.run.pending = {"type": "approval", "call_id": "call-1", "authority": needed}
    return needed


@pytest.mark.asyncio
async def test_within_authority_doesnt_pause(world, monkeypatch):
    _decision(monkeypatch, [])
    monkeypatch.setattr("src.core.autonomy.area_of", lambda name: "payments")
    assert await G.check(world.run, CALLER, SPEC, CALL, "call-1") is None
    assert not world.store.rows


@pytest.mark.asyncio
async def test_request_per_decider_with_names(world, monkeypatch):
    needed = await _pause(world, monkeypatch, [["lead"], ["cfo", "owner"]])
    assert len(needed["requests"]) == 3
    assert needed["deciders"][1][0] == {"id": "cfo", "name": "Cfo"}
    assert {r["decider_id"] for r in world.store.rows.values()} == {"lead", "cfo", "owner"}
    assert all(r["payload"]["amount"] == 25000 for r in world.store.rows.values())


@pytest.mark.asyncio
async def test_resumes_only_when_every_group_said_yes(world, monkeypatch):
    await _pause(world, monkeypatch, [["lead"], ["cfo", "owner"]])
    rows = world.store.rows
    rows["r0"]["status"] = "approved"
    await G.follow(rows["r0"])
    assert world.enqueued == []
    rows["r1"]["status"] = "approved"
    await G.follow(rows["r1"])
    assert rows["r2"]["status"] == "withdrawn"  # the other person in that group no longer needs to decide
    assert world.enqueued == [{"type": "approval", "call_id": "call-1", "decision": "allow", "by": "cfo"}]


@pytest.mark.asyncio
async def test_one_no_declines_and_closes_the_rest(world, monkeypatch):
    await _pause(world, monkeypatch, [["lead"], ["cfo"]])
    rows = world.store.rows
    rows["r1"]["status"] = "declined"
    await G.follow(rows["r1"])
    assert rows["r0"]["status"] == "withdrawn"
    assert world.enqueued[0]["decision"] == "deny"


@pytest.mark.asyncio
async def test_stale_request_doesnt_touch_a_moved_on_task(world, monkeypatch):
    await _pause(world, monkeypatch, [["lead"]])
    world.run.pending = {"type": "approval", "call_id": "call-2"}
    world.store.rows["r0"]["status"] = "approved"
    await G.follow(world.store.rows["r0"])
    assert world.enqueued == []


@pytest.mark.asyncio
async def test_asker_cannot_approve_but_can_withdraw(world, monkeypatch):
    await _pause(world, monkeypatch, [["lead"]])
    with pytest.raises(S.AgentError):
        await S.approve(world.run, allow=True, remember=False, by="staff")
    assert world.enqueued == []
    monkeypatch.setattr(S, "run_to_dict", lambda run: {"status": run.status})
    await S.approve(world.run, allow=False, remember=False, by="staff")
    assert world.store.rows["r0"]["status"] == "withdrawn"
    assert world.enqueued[-1]["decision"] == "deny"


def test_handler_registered():
    assert AR.handles(G.KIND)


def _steps(monkeypatch, steps):
    from src.modules.agent import workspace as W

    async def list_steps(_run_id):
        return [SimpleNamespace(tool_name=t, kind=k, status=st, args=a) for t, k, st, a in steps]

    async def amount_for(_name, args, _org):
        return args.get("amount")

    monkeypatch.setattr(W, "list_steps", list_steps)
    monkeypatch.setattr("src.core.autonomy.amount_for", amount_for)
    monkeypatch.setattr("src.core.autonomy.area_of", lambda name: "payments" if name.startswith("payments") else None)


@pytest.mark.asyncio
async def test_a_payment_split_into_pieces_is_decided_as_the_whole(world, monkeypatch):
    asked = []

    async def decide(org, requester, area, amount):
        asked.append(amount)
        return authority.Decision(area=area, amount=amount, rule={"area": area}, groups=[] if amount <= 30000 else [["cfo"]])

    monkeypatch.setattr(authority, "decide", decide)
    # Two refunds of 20,000 already went out in this task; the third piece takes the task to 60,000.
    _steps(monkeypatch, [("payments_refund", "tool", "ok", {"amount": 20000}), ("payments_refund", "tool", "ok", {"amount": 20000}),
                         ("search_docs", "tool", "ok", {"amount": 99999})])
    needed = await G.check(world.run, CALLER, SPEC, {"name": "payments_refund", "arguments": {"amount": 20000}}, "call-3")
    assert asked == [60000] and needed and needed["requests"]


@pytest.mark.asyncio
async def test_after_a_no_every_further_action_in_that_area_asks(world, monkeypatch):
    _decision(monkeypatch, [])
    _steps(monkeypatch, [("payments_refund", "approval", "denied", {"amount": 25000})])
    assert await G.check(world.run, CALLER, SPEC, {"name": "payments_transfer", "arguments": {"amount": 10}}, "call-2") == {"own": True}
