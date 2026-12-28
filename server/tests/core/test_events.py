"""The platform's event stream (src/core/events.py), triggers (modules/events) and durable agent waits."""

from datetime import datetime, timedelta, timezone

import pytest

from src.core import events as E
from src.modules.events import triggers as T


def test_conditions_and_words():
    p = {"total": 60000, "customer": "Dara", "lines": 2, "order": {"fulfilment": "Delivery"}}
    assert E.matches([{"field": "total", "op": "gt", "value": 50000}, {"field": "order.fulfilment", "op": "eq", "value": "Delivery"}], p)
    assert not E.matches([{"field": "total", "op": "lte", "value": "50000"}], p)
    assert E.matches([{"field": "customer", "op": "contains", "value": "dar"}, {"field": "missing", "op": "empty"}], p)
    assert E.matches([{"field": "customer", "op": "in", "value": ["Dara", "Sok"]}], p)
    assert E.render("New order {number} for {total} from {customer}", {"type": "t", "payload": {"number": "7", "total": 60000,
                                                                                               "customer": "Dara"}}) == \
        "New order 7 for 60000 from Dara"


def test_triggers_are_checked():
    ok = T.clean({"event_type": "shop.order.placed", "conditions": [{"field": "total", "op": "gt", "value": 50000}],
                  "action": {"kind": "notify", "text": "Big order {number}"}})
    assert ok["action"] == {"kind": "notify", "text": "Big order {number}", "channels": [], "telegram_me": True}
    assert ok["name"] == "A customer placed an order"
    for bad in ({"event_type": "nope", "action": {"kind": "notify", "text": "x"}},
                {"event_type": "alert.fired", "action": {"kind": "agent", "goal": "x"}},
                {"event_type": "alert.fired", "action": {"kind": "email"}},
                {"event_type": "alert.fired", "conditions": [{"op": "eq"}], "action": {"kind": "notify", "text": "x"}}):
        with pytest.raises(T.TriggerError):
            T.clean(bad)


def test_a_trigger_can_hand_the_task_to_an_assistant():
    t = T.clean({"event_type": "alert.fired", "action": {"kind": "agent", "goal": "Look into it", "agent_id": "a1"}})
    assert t["action"]["agent_id"] == "a1"
    assert "agent_id" not in T.clean({"event_type": "alert.fired", "action": {"kind": "agent", "goal": "Look into it"}})["action"]


@pytest.mark.asyncio
async def test_an_assistant_that_only_answers_or_isnt_theirs_doesnt_take_the_task(monkeypatch):
    from fastapi import HTTPException

    from src.core.ee_import_alias import install

    install()  # as at start-up: src.enterprise.* reaches the same modules as ee.*
    from src.enterprise.modules.embed import agents as A

    class _DB:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

    monkeypatch.setattr(T, "async_session", lambda: _DB())
    scopes = {"answers": {"id": "a1", "name": "Help", "abilities": {"actions": False}},
              "acts": {"id": "a2", "name": "Ops", "abilities": {"actions": True}, "project_id": "p1"}}

    async def run_scope(db, agent_id, user_id, org):
        if agent_id not in scopes:
            raise HTTPException(status_code=404, detail="no")
        return scopes[agent_id]

    monkeypatch.setattr(A, "run_scope", run_scope)
    assert await T._assistant_context("missing", "u", "o") is None
    assert await T._assistant_context("answers", "u", "o") is None
    ctx = await T._assistant_context("acts", "u", "o")
    assert ctx["agent_id"] == "a2" and ctx["_project_id"] == "p1" and ctx["max_tier"] == A.ACTIONS_MAX_TIER


@pytest.mark.asyncio
async def test_a_trigger_fires_once_per_event_and_never_loops(monkeypatch):
    trig = {"id": "00000000-0000-0000-0000-000000000001", "name": "Follow up", "event_type": "agent.run.finished",
            "conditions": [], "action": {"kind": "agent", "goal": "Follow up"}, "enabled": True, "created_by": "u",
            "created_at": None, "last_fired_at": None, "fires": 0}
    fired, claimed = [], set()

    class _Rows:
        def mappings(self):
            return self

        def all(self):
            return [trig]

    class _DB:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def execute(self, *a, **k):
            return _Rows()

    monkeypatch.setattr(T, "async_session", lambda: _DB())
    monkeypatch.setattr(T, "_row", lambda r: dict(r))

    async def claim(tid, eid):
        if (tid, eid) in claimed:
            return False
        claimed.add((tid, eid))
        return True

    async def act(t, e):
        fired.append(e["id"])
        return "started", "run"

    async def record(*a):
        return None

    monkeypatch.setattr(T, "_claim", claim)
    monkeypatch.setattr(T, "_act", act)
    monkeypatch.setattr(T, "_record", record)
    event = {"id": 1, "organization_id": "o", "type": "agent.run.finished", "payload": {"from_event": False}}
    await T.on_event(event)
    await T.on_event(event)  # delivered again after a crash: not fired again
    await T.on_event({**event, "id": 2, "payload": {"from_event": True}})  # a trigger-started task: no loop
    assert fired == [1]


def test_waits():
    from src.modules.agent import waits as W

    now = datetime(2026, 11, 21, 12, tzinfo=timezone.utc)
    p = W.pending_for({"reason": "the supplier's reply", "event_type": "app.record.created",
                       "conditions": [{"field": "entity", "op": "eq", "value": "messages"}], "hours": 48}, now)
    assert p["type"] == "wait" and p["until"] == (now + timedelta(hours=48)).isoformat()
    friday = W.pending_for({"reason": "Friday", "until": "2026-11-27T09:00:00+07:00"}, now)
    assert friday["event_type"] is None and friday["until"].startswith("2026-11-27T09:00")
    assert W.pending_for({"reason": "x", "event_type": "alert.fired"}, now)["until"] == (now + W.MAX_WAIT).isoformat()
    for bad in ({"reason": "x"}, {"reason": "x", "event_type": "nope"}, {"reason": "x", "until": "2020-01-01T00:00:00Z"}):
        with pytest.raises(ValueError):
            W.pending_for(bad, now)
