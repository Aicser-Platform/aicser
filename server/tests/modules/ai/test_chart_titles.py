"""Chart titles say what the chart computes, with its currency only when it is certain."""

import pytest

from ee.modules.ai.utils import chart_titles as T

SCHEMA = {
    "tables": [{"name": "T03_AGRMT", "columns": [{"name": n} for n in
                                                  ("AGR_ID", "ORIG_AMT", "CCY", "STS", "PROV", "OPEN_DT", "NPL_AMT")]},
               {"name": "LEDGER", "columns": [{"name": n} for n in ("ENTRY_ID", "AMT", "CUR")]},
               {"name": "SALES", "columns": [{"name": n} for n in ("ORDER_ID", "REVENUE", "REGION")]}],
    "understanding": {"values": {
        "T03_AGRMT.CCY": {"values": ["USD"], "complete": True},
        "T03_AGRMT.STS": {"values": ["O", "W"], "complete": True, "meanings": {"O": "Open", "W": "Written off"}},
        "LEDGER.CUR": {"values": ["USD", "KHR"], "complete": True},
    }},
}


@pytest.mark.parametrize("name,want", [("ORIG_AMT", "original amount"), ("T03_AGRMT", "agreement"),
                                       ("lndr_cust_no", "lender customer number"), ("NPL_AMT", "NPL amount")])
def test_names_read_as_words(name, want):
    assert T.words(name) == want


@pytest.mark.parametrize("sql,want", [
    ("SELECT PROV, SUM(ORIG_AMT) FROM T03_AGRMT GROUP BY 1", "Total original amount (USD) by province"),
    ("SELECT DATE_TRUNC('month', OPEN_DT), COUNT(*) FROM T03_AGRMT WHERE STS = 'W' GROUP BY 1",
     "Number of agreements per month · Written off"),
    ("SELECT COUNT(DISTINCT a.AGR_ID) FROM T03_AGRMT a", "Number of agreements"),
    ("SELECT SUM(AMT) FROM LEDGER", "Total amount"),  # several currencies: none named
    ("SELECT REGION, SUM(REVENUE) FROM SALES GROUP BY REGION", "Total revenue (KHR) by region"),  # org currency
])
def test_titles_from_sql(sql, want):
    assert T.title_from_sql(sql, SCHEMA, org_currency="KHR") == want


def test_title_from_a_chart_query_and_unknown_currency():
    cq = {"tableName": "SALES", "x": "REGION", "yMetrics": [{"field": "REVENUE", "aggregation": "avg"}]}
    assert T.title_from_chart_query(cq, SCHEMA) == "Average revenue by region"
    assert T.title_from_chart_query({"tableName": "SALES"}, SCHEMA) == ""


@pytest.mark.parametrize("current,want", [
    ("Distribution", "Total original amount (USD) by province"),
    ("Orig Amt by Prov", "Total original amount (USD) by province"),
    ("Portfolio by province", "Portfolio by province (USD)"),
    ("Total original amount (USD) by province", "Total original amount (USD) by province"),
])
def test_planner_titles_kept_only_when_they_name_a_measure(current, want):
    assert T.resolve(current, "Total original amount (USD) by province", ["ORIG_AMT", "PROV"], "USD") == want


def test_an_answer_is_named_for_its_query():
    sql = "SELECT PROV, SUM(ORIG_AMT) FROM T03_AGRMT GROUP BY 1 ORDER BY 2 DESC LIMIT 5"
    assert T.answer_title("Top 5 — Show Me Loans", sql, SCHEMA) == "Top 5 — total original amount (USD) by province"
    assert T.answer_title("Loans", "SELECT 1", SCHEMA) == "Loans"
