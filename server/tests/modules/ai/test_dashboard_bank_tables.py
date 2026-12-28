"""A dashboard on bank tables: account numbers are never added up, a count stays a count, currencies stay apart."""

from ee.modules.ai.schemas.dashboard_plan import DashboardWidgetPlan
from ee.modules.ai.services.dashboard_generation_service import (
    _classify_columns,
    _heal_chart_query,
    _split_currencies,
    plan_dashboard_widgets,
)
from ee.modules.ai.services.dashboard_llm_planner import _widget_plan_to_internal
from ee.modules.ai.services.dashboard_widget_validator import validate_widgets

SCHEMA = {
    "tables": [
        {
            "name": "T03_AGRMT",
            "columns": [
                {"name": n, "type": t}
                for n, t in (
                    ("AGR_ID", "BIGINT"),
                    ("ACCT", "BIGINT"),
                    ("LNDR_CUST_NO", "VARCHAR"),
                    ("SRC_ORG", "BIGINT"),
                    ("STATUS", "VARCHAR"),
                    ("CCY", "VARCHAR"),
                    ("ORIG_AMT", "BIGINT"),
                    ("OPEN_DT", "DATE"),
                )
            ],
        }
    ],
    "understanding": {
        "identifiers": ["T03_AGRMT.AGR_ID", "T03_AGRMT.ACCT", "T03_AGRMT.LNDR_CUST_NO"],
        "joins": [{"from": "T03_AGRMT.SRC_ORG", "to": "T02_LENDER.SRC_ORG"}],
        "values": {"T03_AGRMT.CCY": {"values": ["USD", "KHR"], "complete": True}},
    },
}


def _plan(**kw):
    widget = DashboardWidgetPlan(
        table="T03_AGRMT", layout={"x": 0, "y": 0, "w": 6, "h": 4}, **kw
    )
    return _widget_plan_to_internal(
        widget, page_role="overview", detail_page_id=None, schema=SCHEMA
    )


def test_numbers_that_identify_a_row_are_neither_measures_nor_categories():
    cols = _classify_columns(SCHEMA, "T03_AGRMT")
    assert cols["numeric"] == ["ORIG_AMT"]
    assert cols["categorical"] == [
        "STATUS",
        "CCY",
        "SRC_ORG",
    ]  # the joining code only as a last resort
    assert "ACCT" not in str(
        plan_dashboard_widgets("loan dashboard", SCHEMA, "T03_AGRMT")
    )


def test_a_count_by_status_stays_a_count():
    spec = _heal_chart_query(
        _plan(
            title="Loans by status", chart_type="donut", x="STATUS", aggregation="count"
        ),
        SCHEMA,
        "T03_AGRMT",
    )
    assert spec["chart_query"]["aggregate"] == "count" and not spec["chart_query"].get(
        "yMetrics"
    )
    spec = {
        "name": "Loans by Status",
        "chart_type": "bar",
        "chart_query": {"aggregate": "count"},
    }
    assert _heal_chart_query(spec, SCHEMA, "T03_AGRMT")["chart_query"]["x"] == "STATUS"


def test_a_measure_from_another_table_is_not_replaced_by_one_of_this_table():
    assert (
        _plan(
            title="Balance by status",
            chart_type="bar",
            x="STATUS",
            y_metric="OS_BAL",
            aggregation="sum",
        )
        is None
    )


def test_adding_up_an_account_number_is_dropped_and_counting_ids_is_kept():
    def widget(field, agg):
        query = {
            "tableName": "T03_AGRMT",
            "x": "STATUS",
            "yMetrics": [{"field": field, "aggregation": agg}],
        }
        return {"name": f"{agg} {field}", "chart_type": "bar", "chart_query": query}

    kept, dropped = validate_widgets(
        [widget("ACCT", "sum"), widget("AGR_ID", "count")], SCHEMA
    )
    assert [w["chart_query"]["yMetrics"][0]["field"] for w in kept] == ["AGR_ID"]
    assert len(dropped) == 1


def test_words_are_counted_not_added_up():
    """ "Statuses tracked" came out as SUM(STATUS), which only showed an error."""

    def card(field, agg):
        query = {
            "tableName": "T03_AGRMT",
            "yMetrics": [{"field": field, "aggregation": agg}],
        }
        return {"name": field, "chart_type": "stat", "chart_query": query}

    kept, _ = validate_widgets([card("STATUS", "sum"), card("ORIG_AMT", "sum")], SCHEMA)
    assert [w["chart_query"]["yMetrics"][0]["aggregation"] for w in kept] == [
        "count_distinct",
        "sum",
    ]


def test_each_currency_gets_its_own_total():
    query = {
        "tableName": "T03_AGRMT",
        "filters": [],
        "yMetrics": [{"field": "ORIG_AMT", "aggregation": "sum"}],
    }
    amount = {"name": "Total amount", "chart_type": "stat", "chart_query": query}
    count = {
        "name": "Loans",
        "chart_type": "stat",
        "chart_query": {"tableName": "T03_AGRMT", "aggregate": "count"},
    }
    out = _split_currencies([amount, count], SCHEMA)
    assert [s["name"] for s in out] == [
        "Total amount (USD)",
        "Total amount (KHR)",
        "Loans",
    ]
    assert [s["chart_query"]["filters"][0]["value"] for s in out[:2]] == ["USD", "KHR"]
    assert [s["chart_options"]["currencySymbol"] for s in out[:2]] == ["$", "៛"]
    assert query["filters"] == []
    split = {**amount, "chart_query": {**query, "x": "CCY"}}
    assert _split_currencies([split], SCHEMA) == [split]
