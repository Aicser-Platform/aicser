"""Trust follows the record: a clean one is offered, a poor one is taken back, and some things are never offered."""

from datetime import datetime, timedelta, timezone

import pytest

from src.modules.agent import habits as H
from src.modules.agent import trust as T


def rec(**k):
    return {"approved": 0, "declined": 0, "worked": 0, "failed": 0, "made": 0, "undone": 0, "not_helpful": 0, **k}


@pytest.mark.parametrize("tier,mode,record,recent,want", [
    (2, "ask", rec(approved=10), None, "run"),
    (2, "ask", rec(approved=9), None, None),
    (2, "ask", rec(approved=50, declined=1), None, None),
    (2, "ask", rec(approved=50, undone=1, made=9), None, None),
    (2, "ask", rec(approved=50, not_helpful=1), None, None),
    (3, "ask", rec(approved=19), None, None),
    (3, "ask", rec(approved=20), None, "run"),
    (4, "ask", rec(approved=500), None, None),
    (0, "auto", rec(failed=50), None, None),
    (2, "auto", rec(made=10, undone=2), rec(made=10, undone=2), "ask"),
    (2, "auto", rec(made=100, undone=2), rec(made=100, undone=2), None),
    (2, "auto", rec(), rec(worked=6, failed=4), "ask"),
    (2, "auto", rec(failed=90), rec(worked=9, failed=0), None),  # what it did lately counts
])
def test_judgement(tier, mode, record, recent, want):
    assert T.judge(tier, mode, record, recent) == want


def test_how_an_action_is_set_now():
    assert T.mode_of("save_chart", {"pre_approvals": {}}, True) == "auto"
    assert T.mode_of("save_chart", {"pre_approvals": {"!ask": ["save_chart"]}}, True) == "ask"
    assert T.mode_of("send_email", {"pre_approvals": {"*": ["send_email"]}}, False) == "auto"
    assert T.mode_of("send_email", {"pre_approvals": {}}, False) == "ask"


@pytest.fixture
def rules(monkeypatch):
    from src.modules.agent import policy as P

    kept = {"pre_approvals": {"analyst": ["send_email"], "*": ["update_chart"]}, "trust": {}}

    async def get(org):
        return {**kept}

    async def save(org, policy, by):
        kept["pre_approvals"] = policy["pre_approvals"]
        return kept

    async def save_trust(org, trust, by):
        kept["trust"] = trust
        return kept

    monkeypatch.setattr(P, "get_policy", get)
    monkeypatch.setattr(P, "save_policy", save)
    monkeypatch.setattr(P, "save_trust", save_trust)
    return kept


@pytest.mark.asyncio
async def test_changes_are_kept_with_their_evidence(rules):
    await T.apply("o", "create_alert", "run", by="admin", record=rec(approved=12))
    assert rules["pre_approvals"]["*"] == ["create_alert", "update_chart"]
    await T.apply("o", "send_email", "ask", by="admin")
    assert rules["pre_approvals"].get("analyst") in (None, [])
    await T.apply("o", "save_chart", "ask", by=None)
    assert rules["pre_approvals"]["!ask"] == ["save_chart"]
    await T.apply("o", "save_chart", "run", by="admin")
    assert "!ask" not in rules["pre_approvals"]
    assert [(e["tool"], e["change"], e["by"]) for e in rules["trust"]["log"]][:2] == [("save_chart", "run", "admin"), ("save_chart", "ask", "record")]
    with pytest.raises(ValueError):
        await T.apply("o", "run_query", "run", by="admin")


@pytest.mark.asyncio
async def test_the_daily_review_never_widens_what_reaches_outside(rules, monkeypatch):
    done = []

    async def advice(org):
        return [{"tool": "create_alert", "tier": 2, "change": "run", "record": rec()}, {"tool": "send_email", "tier": 3, "change": "run", "record": rec()},
                {"tool": "send_email", "tier": 3, "change": "ask", "record": rec()}]

    async def apply(org, tool, change, by, record):
        done.append((tool, change, by))

    class DB:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def execute(self, *a):
            class R:
                def scalars(self):
                    return self

                def all(self):
                    return ["o"]
            return R()

    monkeypatch.setattr(T, "advice", advice)
    monkeypatch.setattr(T, "apply", apply)
    monkeypatch.setattr(T, "async_session", lambda: DB())
    await T.daily()
    assert done == [("create_alert", "run", None), ("send_email", "ask", None)]


def test_new_work_of_ones_own_runs_unless_the_organization_asks():
    from src.core.tool_registry import ALLOW, ASK_ONCE, approval_for, load_registered_tools

    chart = load_registered_tools().get("save_chart")
    assert chart.makes_new
    assert approval_for(chart, pre_approved=["save_chart"]) == ALLOW
    assert approval_for(chart, pre_approved=[]) == ASK_ONCE
    assert not load_registered_tools().get("send_email").makes_new


def at(day, hour=9):
    return datetime(2026, 11, 2, hour, tzinfo=timezone.utc) + timedelta(days=day)


def test_a_rhythm_is_found_or_not():
    assert H.rhythm([at(0), at(7), at(14)]) == {"frequency": "weekly", "hour": 9, "minute": 0, "weekday": 0}
    assert H.rhythm([at(0), at(1), at(2), at(3)])["frequency"] == "weekdays"
    assert H.rhythm([at(4), at(5), at(6)])["frequency"] == "daily"
    assert H.rhythm([at(0), at(0, 10), at(0, 11)]) is None  # three times in one day is one day's work
    assert H.rhythm([at(0), at(30), at(60)]) is None


def test_requests_are_grouped_by_meaning_and_scheduled_ones_left_out():
    items = [{"vector": [1, 0]}, {"vector": [0.99, 0.05]}, {"vector": [1, 0.01]}, {"vector": [0, 1]}]
    assert [len(g) for g in H.group(items, [])] == [3]
    assert H.group(items, [[1, 0]]) == []
