"""Charts in Telegram: readable on a phone, and saying only what the data says (the title and comparison are the web's
too)."""

from __future__ import annotations

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(
    not is_ee_enabled(), reason="Telegram is enterprise-only"
)

LENDERS = [
    "Rural credit operator",
    "Leasing company",
    "Microfinance institution",
    "Commercial bank",
]
BAD_LOANS = (
    "SELECT CASE l.\"ORG_TYPE\" WHEN 'BNK' THEN 'Commercial bank' ELSE l.\"ORG_TYPE\" END AS lender_type, "
    'SUM(CASE WHEN p."DPD" > 90 THEN p."BAL_AMT" ELSE 0 END) AS bad_balance, SUM(p."BAL_AMT") AS total_balance, '
    '100.0 * SUM(CASE WHEN p."DPD" > 90 THEN p."BAL_AMT" ELSE 0 END) / NULLIF(SUM(p."BAL_AMT"), 0) AS bad_loan_rate_pct '
    'FROM "T05_POS" AS p JOIN "T02_LENDER" AS l ON p."SRC_ORG" = l."SRC_ORG" GROUP BY l."ORG_TYPE"'
)


def _chart(names, values, **series):
    return {
        "title": {"text": "Bad loan rate"},
        "xAxis": {
            "type": "category",
            "data": names,
            "axisLabel": {"rotate": 45, "overflow": "truncate"},
        },
        "yAxis": {"type": "value", "max": 100, "axisLabel": {"formatter": "{value}%"}},
        "series": [{"type": "bar", "name": "Rate", "data": values, **series}],
        "dataZoom": [{"type": "inside"}],
    }


def test_a_single_number_or_nothing_makes_no_picture():
    from src.modules.telegram.charts import for_phone

    assert for_phone({"series": [{"type": "stat", "data": [{"value": 315}]}]}) is None
    assert for_phone({"series": [{"type": "table", "data": [1]}]}) is None
    assert for_phone({"series": [{"type": "bar", "data": []}]}) is None
    assert for_phone({}) is None


def test_long_names_sit_beside_their_bars_in_full():
    from src.modules.telegram.charts import for_phone

    web = _chart(LENDERS, [28.8, 27.6, 15.1, 14.7])
    option, height = for_phone(web)
    assert option["yAxis"]["data"] == LENDERS and option["yAxis"]["inverse"]
    assert (
        "rotate" not in option["yAxis"]["axisLabel"]
        and option["yAxis"]["axisLabel"]["overflow"] == "break"
    )
    assert (
        option["series"][0]["label"]["formatter"] == "short%"
        and "max" not in option["xAxis"]
    )
    assert (
        "dataZoom" not in option and "dataZoom" in web
    )  # the web's chart isn't changed
    assert (
        for_phone(_chart([f"Some lender {n}" for n in range(12)], [1] * 12))[1] > height
    )


def test_time_runs_left_to_right_in_dates_people_read():
    from src.modules.telegram.charts import for_phone

    for names, shown in (
        (["September 2026", "October 2026"], ["September 2026", "October 2026"]),
        (["2026-09-01T00:00:00", "2026-10-01T00:00:00"], ["Sep 2026", "Oct 2026"]),
        (["2026-09-05", "2026-09-06"], ["5 Sep", "6 Sep"]),
        (["2025-01-01", "2026-01-01"], ["2025", "2026"]),
        (
            ["2026-09-01T08:30:00", "2026-09-01T09:30:00"],
            ["2026-09-01T08:30:00", "2026-09-01T09:30:00"],
        ),
    ):
        option, _ = for_phone(_chart(names, [1] * len(names)))
        assert option["xAxis"]["data"] == shown


def test_other_kinds_are_laid_out_too():
    from src.modules.telegram.charts import for_phone

    pie, _ = for_phone(
        {"series": [{"type": "pie", "data": [{"name": "A", "value": 1}]}]}
    )
    assert "{d}%" in pie["series"][0]["label"]["formatter"]
    two = _chart(["A", "B"], [1, 2])
    two["yAxis"] = [two["yAxis"], {"type": "value"}]
    two["series"].append(
        {"type": "line", "name": "Trend", "yAxisIndex": 1, "data": [3, 4]}
    )
    option, _ = for_phone(two)
    assert option["legend"] and option["series"][1]["yAxisIndex"] == 1
    scatter = {
        "xAxis": {"name": "Age"},
        "yAxis": {"name": "Debt"},
        "series": [{"type": "scatter", "data": [[1, 2]]}],
    }
    assert (
        for_phone(scatter)[0]["xAxis"]["name"] == "Age"
    )  # nothing else says what the axes are


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "plan, logo",
    [
        ("free", True),
        ("shop", True),
        ("pro", False),
        ("team", False),
        ("enterprise", False),
    ],
)
async def test_only_free_plans_carry_the_logo(monkeypatch, plan, logo):
    from unittest.mock import AsyncMock

    from src.modules.pricing import feature_gate
    from src.modules.telegram.charts import shows_logo

    monkeypatch.setattr(
        feature_gate,
        "_resolve_org_plan_and_addons",
        AsyncMock(return_value=(plan, {}, {})),
    )
    assert await shows_logo("00000000-0000-4000-8000-000000000002") is logo


@pytest.mark.asyncio
async def test_a_failed_plan_lookup_never_puts_the_logo_on(monkeypatch):
    from unittest.mock import AsyncMock

    from src.modules.pricing import feature_gate
    from src.modules.telegram.charts import shows_logo

    monkeypatch.setattr(
        feature_gate,
        "get_merged_plan_features_for_org",
        AsyncMock(side_effect=RuntimeError),
    )
    assert await shows_logo("00000000-0000-4000-8000-000000000002") is False


def test_without_the_logo_the_picture_is_left_as_drawn():
    import io

    from PIL import Image

    from src.modules.telegram.charts import _apply_watermark

    drawn = io.BytesIO()
    Image.new("RGB", (1260, 945), "white").save(drawn, format="PNG")
    plain = Image.open(_apply_watermark(io.BytesIO(drawn.getvalue()), False)).convert(
        "RGB"
    )
    marked = Image.open(_apply_watermark(io.BytesIO(drawn.getvalue()), True)).convert(
        "RGB"
    )
    assert (
        plain.getcolors() == [(1260 * 945, (255, 255, 255))]
        and len(marked.getcolors(1 << 20)) > 1
    )


@pytest.mark.asyncio
async def test_an_answers_charts_follow_its_organizations_plan(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from src.modules.telegram import asking, charts

    draw, plan = AsyncMock(return_value=b"png"), AsyncMock(return_value=False)
    monkeypatch.setattr(charts, "render_chart_png", draw)
    monkeypatch.setattr(charts, "shows_logo", plan)
    message = SimpleNamespace(reply_text=AsyncMock(), reply_photo=AsyncMock())
    await asking.send(
        message, {"analysis": "x", "echarts_config": _chart(["A", "B"], [1, 2])}, "org"
    )
    plan.assert_awaited_once_with("org")
    assert draw.await_args.kwargs == {"logo": False}


# ── What the chart claims (chart_builder_node, chart_titles) ───────────────────────────────


def _said(names, values):
    from ee.modules.ai.nodes.chart_builder_node import _inject_period_delta
    from src.modules.telegram.charts import _notes

    return _notes(_inject_period_delta(_chart(names, values), []).get("graphic"))


def test_only_periods_are_compared_with_earlier_ones():
    """Lender types were given "-47.3% vs prior period"."""
    assert _said(LENDERS, [28.8, 27.6, 15.1, 14.7]) == []
    assert _said(["2026", "Total", "2025", "2024"], [1, 2, 3, 4]) == []
    assert (
        _said(["2026-04", "2026-03", "2026-02", "2026-01"], [1, 2, 3, 4]) == []
    )  # not in order
    assert _said(["2026-01", "2026-02", "2026-03", "2026-04"], [1, 1, 2, 2]) == [
        "▲ 100.0% last 2 vs previous 2"
    ]
    assert _said(["Nov 2025", "Dec 2025", "Jan 2026", "Feb 2026"], [2, 2, 1, 1]) == [
        "▼ 50.0% last 2 vs previous 2"
    ]


def test_both_sides_of_the_comparison_hold_as_many_periods():
    # Five equal months: three against two said +50%.
    assert _said([f"2026-0{m}" for m in range(1, 6)], [10] * 5) == [
        "▲ 0.0% last 2 vs previous 2"
    ]


def test_the_title_names_the_figure_that_is_drawn():
    from ee.modules.ai.utils.chart_titles import answer_title

    assert (
        answer_title("x", BAD_LOANS, drawn=["Bad Loan Rate Pct"])
        == "Bad loan rate (%) by lender type"
    )
    assert answer_title("x", BAD_LOANS, drawn=["Total Balance"]).startswith(
        "Total balance amount by lender type"
    )


def test_counting_a_subquerys_rows_is_named_for_what_they_are():
    from ee.modules.ai.utils.chart_titles import answer_title

    inner = 'SELECT p."BRW_ID" FROM "T04_PARTY" AS p GROUP BY p."BRW_ID" HAVING COUNT(DISTINCT p."ORG") >= 3'
    sql = f"SELECT COUNT(*) AS borrowers_with_3plus_active_lenders FROM ({inner}) AS t"
    assert answer_title("x", sql) == "Borrowers with 3plus active lenders"
    assert (
        answer_title("x", 'SELECT COUNT(*) AS n FROM "T04_PARTY"')
        == "Number of parties"
    )
