"""Codes shown by meaning, and shortcuts that must not answer a question they only half read."""

import pytest

from ee.modules.ai.nodes.nl2sql_node import (
    _build_file_truncation_fallback_sql,
    _repair_count_breakdown_sql_for_file_source,
)
from ee.modules.ai.utils.code_labels import label_codes
from ee.modules.ai.utils.mode_sql_builders import build_simple_fact_sql
from ee.modules.ai.utils.schema_normalization import normalize_file_schema_for_nl2sql


def _t(name, *cols):
    return {"name": name, "columns": [{"name": c, "type": "text"} for c in cols]}


BANK = {
    "tables": [
        _t("T01_BORROWER", "BRW_ID", "BRW_TYPE", "PROVINCE"),
        _t("T03_AGRMT", "AGR_ID", "SRC_ORG", "STATUS", "CCY", "ORIG_AMT"),
        _t("T06_DISPUTE", "DSP_ID", "AGR_ID", "STATUS"),
    ],
    "understanding": {
        "values": {
            "T03_AGRMT.STATUS": {
                "values": ["A", "C", "W"],
                "meanings": {"A": "Active", "C": "Closed", "W": "Written off"},
            },
            "T06_DISPUTE.STATUS": {
                "values": ["O", "C"],
                "meanings": {"O": "Open", "C": "Closed"},
            },
            "T03_AGRMT.CCY": {"values": ["USD", "KHR"]},
            "T05_POS.STAGE": {
                "values": [1, 2],
                "meanings": {"1": "Performing", "2": "Watch"},
            },
        }
    },
}


@pytest.mark.parametrize(
    "sql,expected",
    [
        (
            'SELECT "STATUS", COUNT(*) AS n FROM "T03_AGRMT" GROUP BY "STATUS"',
            [("Active", 2), ("Written off", 1)],
        ),
        (
            'SELECT a."STATUS" AS s, COUNT(*) AS n FROM "T03_AGRMT" a GROUP BY 1',
            [("Active", 2), ("Written off", 1)],
        ),
        (
            'WITH x AS (SELECT a."STATUS" AS s FROM "T03_AGRMT" a) SELECT s, COUNT(*) AS n FROM x GROUP BY s',
            [("Active", 2), ("Written off", 1)],
        ),
        (
            'SELECT COALESCE("STATUS", \'?\') AS s, COUNT(*) AS n FROM "T03_AGRMT" GROUP BY COALESCE("STATUS", \'?\')',
            [("Active", 2), ("Written off", 1)],
        ),
        (
            'SELECT "STAGE", COUNT(*) AS n FROM "T05_POS" GROUP BY "STAGE"',
            [("Performing", 1), ("Watch", 1)],
        ),
        (
            'SELECT "STATUS", COUNT(*) AS n FROM "T03_AGRMT" WHERE "STATUS" = \'W\' GROUP BY "STATUS"',
            [("Written off", 1)],
        ),
    ],
)
def test_results_show_what_a_code_means(sql, expected):
    import duckdb

    con = duckdb.connect()
    con.execute(
        "CREATE TABLE \"T03_AGRMT\" AS SELECT * FROM (VALUES (1,'A'),(2,'A'),(3,'W')) t(\"AGR_ID\",\"STATUS\")"
    )
    con.execute(
        'CREATE TABLE "T05_POS" AS SELECT * FROM (VALUES (1,1),(2,2)) t("AGR_ID","STAGE")'
    )
    assert sorted(con.execute(label_codes(sql, BANK, "duckdb")).fetchall()) == expected


@pytest.mark.parametrize(
    "sql",
    [
        'SELECT COUNT(*) FROM "T03_AGRMT" WHERE "STATUS" = \'W\'',
        'SELECT "CCY", COUNT(*) FROM "T03_AGRMT" GROUP BY "CCY"',
        'SELECT DISTINCT "STATUS" FROM "T03_AGRMT" ORDER BY "STATUS"',
        'WITH "T03_AGRMT" AS (SELECT 1 AS "STATUS") SELECT "STATUS" FROM "T03_AGRMT"',
        "not sql at all (",
    ],
)
def test_nothing_else_is_rewritten(sql):
    assert label_codes(sql, BANK, "duckdb") == sql


@pytest.mark.parametrize(
    "question",
    [
        "How many borrowers have active loans from 3 or more different lenders?",
        "How many active borrowers",
        "what is the total orig_amt",  # rows in dollars and in riel
    ],
)
def test_a_shortcut_declines_what_it_does_not_fully_read(question):
    assert (
        build_simple_fact_sql(question, BANK, db_type="duckdb", data_source_type="file")
        is None
    )


@pytest.mark.parametrize(
    "question",
    ["How many borrowers", "how many borrowers do we have?", "number of borrowers"],
)
def test_a_plain_count_still_skips_the_model(question):
    assert '"T01_BORROWER"' in build_simple_fact_sql(
        question, BANK, db_type="duckdb", data_source_type="file"
    )


def test_the_first_table_never_stands_in_for_the_one_asked_about():
    good = 'SELECT COUNT(*) FROM "T06_DISPUTE" d JOIN "T03_AGRMT" a USING ("AGR_ID") WHERE a."STATUS" = \'W\''
    assert (
        _repair_count_breakdown_sql_for_file_source(
            "How many open disputes are on written-off loans?", good, BANK
        )
        == good
    )
    one = {"tables": BANK["tables"][:1]}
    count = 'SELECT COUNT(*) FROM "T01_BORROWER" WHERE "BRW_TYPE" = \'B\''
    assert (
        _repair_count_breakdown_sql_for_file_source(
            "How many business borrowers?", count, one
        )
        == count
    )
    assert _build_file_truncation_fallback_sql("How many disputes?", BANK) is None
    assert _build_file_truncation_fallback_sql("How many borrowers?", one)


def test_a_stored_duckdb_file_shows_all_its_tables():
    out = normalize_file_schema_for_nl2sql(
        {"tables": BANK["tables"], "storage": {"format": "duckdb"}}
    )
    assert [t["name"] for t in out["tables"]] == [
        "T01_BORROWER",
        "T03_AGRMT",
        "T06_DISPUTE",
    ]
