"""Outcomes: counted, compared with the period before, and time saved only from the admin's own minutes."""

import pytest

from src.modules.platform import outcomes as O


def test_window_marks_each_period_column():
    sql = O._window("SELECT 1 WHERE {w:a.created_at} AND x AND {w:b.at}")
    assert "a.created_at > now() - make_interval(days => :d1) AND a.created_at <= now() - make_interval(days => :d0)" in sql
    assert "b.at > now()" in sql and "{w:" not in sql


def test_minutes_keep_known_sensible_values():
    assert O.clean_minutes({"documents_read": "4", "questions_answered": 0, "minutes_to_resolve": 9, "nope": 3,
                            "approvals_decided": "x", "dashboard_views": 5000}) == {"documents_read": 4.0}


@pytest.mark.asyncio
async def test_time_saved_only_with_minutes(monkeypatch):
    values = {"questions_answered": (40, 20), "documents_read": (12, 0)}

    async def number(session, sql, params):
        for key, (now, before) in values.items():
            if sql == next(m.sql for m in O.MEASURES if m.key == key):
                return float(now if params["d0"] == 0 else before)
        return None  # every other measure: its tables aren't here

    async def spend(session, org, d1, d0):
        return 6.0 if d0 == 0 else 2.0

    async def no_apps(*args):
        return None

    monkeypatch.setattr(O, "_number", number)
    monkeypatch.setattr(O, "_ai_spend", spend)
    monkeypatch.setattr(O, "_app_automation_runs", no_apps)
    out = await O.measure(None, "org", 30)
    assert [i["key"] for i in out["items"]] == ["questions_answered", "documents_read"]
    assert out["items"][0]["before"] == 20 and out["hours_saved"] is None  # no estimate given: none shown
    assert out["ai_cost_usd"] == 6.0 and out["cost_per_item_usd"] == round(6 / 52, 3)

    out = await O.measure(None, "org", 30, {"documents_read": 10, "minutes_to_resolve": 99})
    assert out["minutes"] == {"documents_read": 10.0}
    assert out["hours_saved"] == 2.0 and out["hours_saved_before"] == 0.0


@pytest.mark.asyncio
async def test_median_without_incidents_is_no_data(monkeypatch):
    async def number(session, sql, params):
        if sql == next(m.sql for m in O.MEASURES if m.key == "incidents_resolved"):
            return 3.0 if params["d0"] == 0 else 0.0
        if sql == next(m.sql for m in O.MEASURES if m.key == "minutes_to_resolve"):
            return 42.0 if params["d0"] == 0 else 0.0
        return None

    async def no_apps(*args):
        return None

    monkeypatch.setattr(O, "_number", number)
    monkeypatch.setattr(O, "_ai_spend", lambda *a: _none())
    monkeypatch.setattr(O, "_app_automation_runs", no_apps)
    out = await O.measure(None, "org", 30)
    median = next(i for i in out["items"] if i["key"] == "minutes_to_resolve")
    assert median["value"] == 42.0 and median["before"] is None


async def _none():
    return None
