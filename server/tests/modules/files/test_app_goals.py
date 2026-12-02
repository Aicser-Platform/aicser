"""Goals: one general measure over any app's records; real figures only, never estimates."""

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from src.modules.apps import goals as G
from src.modules.apps.records import AppError

SPEC = {"name": "Desk", "entities": [{"name": "tickets", "title_field": "subject", "fields": [
    {"name": "subject", "type": "text", "required": True},
    {"name": "status", "type": "choice", "choices": ["Open", "Solved"]},
    {"name": "opened_on", "type": "date"}, {"name": "solved_on", "type": "date"}, {"name": "cost", "type": "money"}]}]}
APP = SimpleNamespace(id="a1", name="Desk", spec=SPEC, schema_name="app_x", access={}, organization_id=None)


def test_measures_are_checked_against_the_fields():
    assert G.check(APP, "tickets", {"kind": "median_days", "start": "opened_on", "end": "solved_on"}) == {
        "kind": "median_days", "start": "opened_on", "end": "solved_on"}
    assert G.check(APP, "tickets", {"kind": "count"})["date_field"] == "created_at"
    for bad in ({"kind": "sum", "field": "subject"}, {"kind": "median_days", "start": "subject", "end": "solved_on"},
                {"kind": "share"}, {"kind": "guess"}, {"kind": "count", "where": [{"field": "nope", "op": "eq", "value": 1}]}):
        with pytest.raises(AppError):
            G.check(APP, "tickets", bad)


def test_default_names_and_direction():
    m = {"kind": "median_days", "start": "opened_on", "end": "solved_on"}
    assert G.default_name(APP, "tickets", m) == "Days from opened on to solved on"
    assert G.default_better(m) == "down" and G.default_better({"kind": "count"}) == "up"


class _Conn:
    def __init__(self, row):
        self.row, self.sql = row, []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def execute(self, stmt, params):
        self.sql.append((str(stmt), dict(params)))
        return SimpleNamespace(first=lambda: self.row)


@pytest.mark.asyncio
async def test_window_query_and_empty_windows(monkeypatch):
    conn = _Conn((2.5, 4))
    monkeypatch.setattr(G.storage, "engine_of", lambda app: _async(SimpleNamespace(connect=lambda: conn)))
    m = G.check(APP, "tickets", {"kind": "median_days", "start": "opened_on", "end": "solved_on",
                                 "where": [{"field": "status", "op": "eq", "value": "Solved"}]})
    start, end = datetime(2026, 10, 1, tzinfo=timezone.utc), datetime(2026, 11, 1, tzinfo=timezone.utc)
    assert await G.measure_window(APP, "tickets", m, start, end) == {"value": 2.5, "n": 4}
    sql, params = conn.sql[0]
    assert "percentile_cont(0.5)" in sql and '"solved_on" >= :w_from' in sql and '"opened_on" IS NOT NULL' in sql
    assert params["gw0"] == "Solved" and params["w_from"] == start

    conn.row = (None, 0)  # nothing in the window
    assert await G.measure_window(APP, "tickets", m, start, end) == {"value": None, "n": 0}
    count = G.check(APP, "tickets", {"kind": "count"})
    assert await G.measure_window(APP, "tickets", count, start, end) == {"value": 0, "n": 0}  # zero is a fact for a count
    assert await G.baseline_for(APP, "tickets", count, end) is None  # but no history means no baseline


async def _async(v):
    return v
