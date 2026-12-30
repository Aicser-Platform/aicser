"""The dashboard the agent designs in one go: tiles are run first, fitted to their rows and laid out without gaps."""

from __future__ import annotations

from datetime import datetime

import pytest

import src.modules.dashboards.models  # noqa: F401 - the chart models point at Dashboard
from ee.modules.ai.services import agent_dashboard as D
from src.core.tool_registry import ToolCaller, ToolError

CALLER = ToolCaller(user_id="u1", organization_id="o1")


@pytest.mark.parametrize(
    "kind,rows,expected",
    [
        (
            "line",
            [{"m": datetime(2026, 1, 1), "n": 3}, {"m": datetime(2026, 2, 1), "n": 4}],
            "line",
        ),
        ("line", [{"status": "Active", "n": 3}, {"status": "Closed", "n": 4}], "bar"),
        ("pie", [{"p": str(i), "n": i} for i in range(9)], "bar"),
        ("table", [], "table"),
        ("stat", [{"total": 4200}], "stat"),
    ],
)
def test_the_chart_fits_its_rows(kind, rows, expected):
    assert D.fit_type(kind, rows) == (expected, None)


@pytest.mark.parametrize(
    "kind,rows,why",
    [
        ("stat", [{"a": 1}, {"a": 2}], "one number"),
        ("stat", [{"name": "x"}], "number in the first column"),
        ("bar", [], "no rows"),
        ("bar", [{"a": "x", "b": "y"}], "number column"),
        ("bar", [{"a": f"c{i}", "n": i} for i in range(80)], "80 bars"),
    ],
)
def test_rows_that_cannot_draw_it_say_why(kind, rows, why):
    assert why in D.fit_type(kind, rows)[1]


def test_layout_fills_every_row_and_never_overlaps():
    kinds = (
        ["stat"] * 7
        + ["text"]
        + ["bar", "line", "line", "pie", "bar"]
        + ["table", "table"]
    )
    places = D.arrange(kinds)
    assert len(places) == len(kinds)
    cells = [
        (x, y)
        for p in places
        for x in range(p["x"], p["x"] + p["w"])
        for y in range(p["y"], p["y"] + p["h"])
    ]
    assert len(cells) == len(set(cells)) == 12 * max(p["y"] + p["h"] for p in places)
    assert [p["w"] for p in places[:7]] == [3, 3, 3, 3, 4, 4, 4]


@pytest.mark.asyncio
async def test_one_broken_tile_saves_nothing_and_names_it(monkeypatch):
    from ee.modules.ai import governed_tools as G

    async def run_query(caller, args):
        if "bad" in args["sql"]:
            raise ToolError("column bad does not exist")
        return {"rows": [{"n": 5}], "row_count": 1}

    monkeypatch.setattr(G, "run_query", run_query)
    good = {"type": "kpi", "title": "Loans", "sql": "select 5 n"}
    tiles = await D._checked(CALLER, [good], "ds")
    assert tiles[0]["type"] == "stat" and tiles[0]["rows"] == [{"n": 5}]
    with pytest.raises(
        ToolError, match=r'Nothing was saved: 1 of 2.*"Rate": column bad does not exist'
    ):
        await D._checked(
            CALLER, [good, {"type": "stat", "title": "Rate", "sql": "select bad"}], "ds"
        )


def test_insights_are_text_not_markup():
    out = D._insights_html(["Bad loans <b>19%</b>", " "])
    assert out.count("<li>") == 1 and "&lt;b&gt;" in out


def test_a_chart_runs_the_sql_it_carries():
    from src.modules.charts.services.v2.chart_service import own_sql, runs_own_sql

    assert own_sql({"sql": "select 1"}, {}) == "select 1"
    assert own_sql({"sql": "old"}, {"sample_sql": "new"}) == "new"
    assert runs_own_sql("bar", {"sql": "select 1"}, {})
    assert not runs_own_sql("bar", {"sql": "select 1", "tableName": "t", "x": "a"}, {})


@pytest.mark.asyncio
async def test_a_refined_dashboard_is_reported_with_its_link(monkeypatch):
    """The refinement was saved, then building its link failed and the agent took it for a failure."""
    from ee.modules.ai import agent_actions as A

    async def refined(*args, **kwargs):
        return {"success": True, "message": "Moved the cards up."}

    async def project(*args):
        return "p1"

    monkeypatch.setattr(
        "ee.modules.ai.services.analyze_service.run_analyze_sync", refined
    )
    monkeypatch.setattr(A, "_project_for", project)
    out = await A.refine_dashboard(
        CALLER, {"dashboard_id": "d1", "request": "Cards on top"}
    )
    assert "d1" in out["href"] and out["summary"] == "Moved the cards up."
