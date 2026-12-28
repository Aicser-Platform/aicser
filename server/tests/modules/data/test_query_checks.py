"""A model's SQL is checked against the values the data really holds, before and after it runs."""

import pytest

from src.modules.data.services import query_checks as C

CODES = {"A": "Active", "C": "Closed", "W": "Written off"}
SCHEMA = {
    "tables": [
        {"name": "T03_AGRMT", "columns": [{"name": n} for n in ("AGR_ID", "ACCT", "STATUS", "ORIG_AMT", "SRC_ORG", "IS_RESTR")]},
        {"name": "T11_DISPUTE", "columns": [{"name": n} for n in ("DSP_ID", "AGR_ID", "STATUS", "REMARK")]},
        {"name": "T05_POS", "columns": [{"name": n} for n in ("AGR_ID", "MONTH_END", "BAL")]},
    ],
    "understanding": {
        "values": {
            "T03_AGRMT.STATUS": {"values": ["A", "C", "W"], "complete": True, "meanings": CODES},
            "T11_DISPUTE.STATUS": {"values": ["O", "C"], "complete": True, "meanings": {"O": "Open", "C": "Closed"}},
            "T03_AGRMT.SRC_ORG": {"values": ["ABA", "ACL"], "complete": False},
            "T03_AGRMT.IS_RESTR": {"values": [True, False], "complete": True},
        },
        "identifiers": ["T03_AGRMT.AGR_ID", "T03_AGRMT.ACCT", "T11_DISPUTE.DSP_ID", "T05_POS.AGR_ID"],
        "keys": ["T03_AGRMT.AGR_ID", "T03_AGRMT.ACCT"],
        "complete_tables": ["T03_AGRMT", "T11_DISPUTE", "T05_POS"],
    },
}


def check(sql, dialect="postgres"):
    return C.check_sql(sql, SCHEMA, dialect)


def test_a_word_instead_of_the_stored_code_is_caught_with_the_fix():
    issue = check("SELECT COUNT(*) FROM T11_DISPUTE WHERE STATUS = 'open'")
    assert issue["kind"] == "value" and issue["use"] == ["O"]
    assert "never holds 'open'" in issue["message"] and "O = Open" in issue["message"] and "use 'O'" in issue["message"]


@pytest.mark.parametrize("sql", [
    "SELECT SUM(CASE WHEN a.STATUS = 'written off' THEN 1 ELSE 0 END) * 1.0 / COUNT(*) FROM T03_AGRMT a",
    "SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS IN ('A', 'Active')",
    "SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS NOT IN ('closed')",
    "SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS <> 'closed'",
    "SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS LIKE '%written%'",
    "SELECT COUNT(*) FROM T03_AGRMT a JOIN T11_DISPUTE d ON d.AGR_ID = a.AGR_ID WHERE d.STATUS = 'open' AND a.STATUS = 'W'",
    "SELECT COUNT(*) FROM T03_AGRMT WHERE status = 'a'",  # case matters on this engine
])
def test_every_way_of_filtering_is_checked(sql):
    assert check(sql) is not None


def test_the_right_code_for_the_word():
    assert check("SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS = 'written off'")["use"] == ["W"]
    assert check("SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS <> 'closed'")["use"] == ["C"]
    assert "excludes nothing" in check("SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS <> 'closed'")["message"]


@pytest.mark.parametrize("sql,dialect", [
    ("SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS IN ('A', 'W')", "postgres"),
    ("SELECT COUNT(*) FROM T03_AGRMT WHERE UPPER(STATUS) = 'w'", "postgres"),  # the query folds case itself
    ("SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS = 'w'", "mysql"),  # '=' ignores case there
    ("SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS ILIKE 'w'", "postgres"),
    ("SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS LIKE 'W%'", "postgres"),
    ("SELECT COUNT(*) FROM T03_AGRMT WHERE SRC_ORG = 'XYZ'", "postgres"),  # values from a sample: never refused
    ("SELECT COUNT(*) FROM T03_AGRMT WHERE IS_RESTR = TRUE", "postgres"),
    ("SELECT COUNT(*) FROM [T03_AGRMT] WHERE [STATUS] = 'A'", "tsql"),
    ("SELECT COUNT(*) FROM `T03_AGRMT` WHERE `STATUS` = 'A'", "bigquery"),
    ("SELECT COUNT(*) FROM T03_AGRMT a JOIN T11_DISPUTE d ON d.AGR_ID = a.AGR_ID WHERE STATUS = 'open'", "postgres"),
    ("WITH x AS (SELECT AGR_ID, 'open' AS STATUS FROM T03_AGRMT) SELECT COUNT(*) FROM x WHERE STATUS = 'open'", "postgres"),
    ("SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS = (SELECT MAX(STATUS) FROM T03_AGRMT)", "postgres"),
    ("this is not sql at all", "postgres"),
])
def test_what_is_left_alone(sql, dialect):
    assert check(sql, dialect) is None


def test_adding_up_an_identifier_or_a_code():
    issue = check("SELECT SUM(ACCT) AS portfolio FROM T03_AGRMT")
    assert issue["kind"] == "identifier" and "ACCT identifies records" in issue["message"]
    assert issue["use"] == ["ORIG_AMT"] and "ORIG_AMT" in issue["message"]
    assert check("SELECT AVG(CAST(a.STATUS AS INT)) FROM T03_AGRMT a")["kind"] == "identifier"
    assert check("SELECT SUM(ORIG_AMT), COUNT(DISTINCT ACCT) FROM T03_AGRMT") is None


def test_only_a_models_sql_is_stopped_and_only_once():
    source = {"id": "ds1", "type": "postgresql", "schema": SCHEMA}
    sql = "SELECT COUNT(*) FROM T11_DISPUTE WHERE STATUS = 'open'"
    C._flagged.clear()
    assert C.before_query(sql, source, "u1") is None  # people's SQL and saved charts run as written
    with C.ai_written():
        assert C.before_query(sql, source, "u1")["kind"] == "value"
        assert C.before_query(sql, source, "u1") is None  # sent again: the model has seen it, run it
        assert C.before_query(sql, source, "u2")["kind"] == "value"
    stopped = C.stopped({"message": "m", "use": ["O"]})
    assert stopped["success"] is False and stopped["did_you_mean"] == ["O"] and stopped["data"] == []


def test_notes_on_numbers_that_deserve_a_second_look():
    source = {"id": "ds1", "type": "postgresql", "schema": SCHEMA}
    with C.ai_written():
        notes = C.after_checks("SELECT COUNT(*) AS n FROM T11_DISPUTE WHERE REMARK LIKE '%written off%'", source,
                               {"success": True, "data": [{"n": 0}]})
        assert len(notes) == 1 and notes[0].startswith("Every number came back 0 with these filters: REMARK LIKE")
        fan = C.after_checks("SELECT SUM(a.ORIG_AMT) FROM T03_AGRMT a JOIN T05_POS p ON p.AGR_ID = a.AGR_ID", source,
                             {"success": True, "data": [{"s": 5.6e9}]})
        assert fan == ["T05_POS has more than one row per AGR_ID, so joined rows are counted more than once. "
                       "Count distinct keys, or add up T05_POS before joining."]
        assert C.after_checks("SELECT COUNT(*) FROM T03_AGRMT WHERE STATUS = 'W'", source,
                              {"success": True, "data": [{"n": 310}]}) == []
        assert C.after_checks("SELECT COUNT(DISTINCT a.AGR_ID) FROM T03_AGRMT a JOIN T05_POS p ON p.AGR_ID = a.AGR_ID",
                              source, {"success": True, "data": [{"n": 4200}]}) == []
    assert C.after_checks("SELECT COUNT(*) FROM T11_DISPUTE WHERE REMARK LIKE '%x%'", source,
                          {"success": True, "data": [{"n": 0}]}) == []  # not a model's SQL: no notes


@pytest.mark.asyncio
async def test_the_query_service_stops_a_models_query_once(monkeypatch):
    from src.modules.data.services.multi_engine_query_service import MultiEngineQueryService

    svc = MultiEngineQueryService.__new__(MultiEngineQueryService)
    ran = []

    async def run(*a, **k):
        ran.append(a[0])
        return {"success": True, "data": [{"n": 0}], "columns": ["n"]}

    async def secured(_):
        return False

    monkeypatch.setattr(svc, "_execute_query", run)
    monkeypatch.setattr(svc, "_source_has_column_security", secured)
    source = {"id": "ds9", "type": "postgresql", "schema": SCHEMA}
    sql = "SELECT COUNT(*) AS n FROM T11_DISPUTE WHERE STATUS = 'open'"
    C._flagged.clear()
    with C.ai_written():
        first = await svc.execute_query(sql, source)
        assert first["success"] is False and "use 'O'" in first["error"] and not ran
        second = await svc.execute_query(sql, source)
    assert second["success"] is True and ran == [sql] and second["checks"][0].startswith("Every number came back 0")


def test_a_total_over_several_currencies_is_noted():
    schema = {
        "tables": [{"name": "LOANS", "columns": [{"name": n} for n in ("LOAN_ID", "CCY", "ORIG_AMT", "PROV")]},
                   {"name": "FX", "columns": [{"name": n} for n in ("CCY", "RATE")]}],
        "understanding": {"values": {"LOANS.CCY": {"values": ["USD", "KHR"], "complete": True}}},
    }
    source = {"id": "ds2", "type": "postgresql", "schema": schema}
    ok = {"success": True, "data": [{"s": 1.0}]}
    with C.ai_written():
        notes = C.after_checks("SELECT SUM(ORIG_AMT) FROM LOANS", source, ok)
        assert notes == ["LOANS.ORIG_AMT holds amounts in several currencies (CCY: USD, KHR), so this total adds "
                         "different money. Add up per CCY or convert first, and say which currency each figure is in."]
        assert C.after_checks("SELECT CCY, SUM(ORIG_AMT) FROM LOANS GROUP BY CCY", source, ok) == []
        assert C.after_checks("SELECT SUM(ORIG_AMT) FROM LOANS WHERE CCY = 'USD'", source, ok) == []
        assert C.after_checks("SELECT PROV, AVG(ORIG_AMT) FROM LOANS GROUP BY PROV", source, ok) != []
    one = {**schema, "understanding": {"values": {"LOANS.CCY": {"values": ["USD"], "complete": True}}}}
    with C.ai_written():
        assert C.after_checks("SELECT SUM(ORIG_AMT) FROM LOANS", {**source, "schema": one}, ok) == []


def test_a_converted_total_is_left_alone():
    schema = {
        "tables": [{"name": "LOANS", "columns": [{"name": n} for n in ("LOAN_ID", "CCY", "ORIG_AMT")]},
                   {"name": "FX", "columns": [{"name": n} for n in ("CCY", "RATE")]}],
        "understanding": {"values": {"LOANS.CCY": {"values": ["USD", "KHR"], "complete": True}}},
    }
    with C.ai_written():
        assert C.after_checks("SELECT SUM(l.ORIG_AMT * f.RATE) FROM LOANS l JOIN FX f ON f.CCY = l.CCY",
                              {"id": "d", "type": "postgresql", "schema": schema},
                              {"success": True, "data": [{"s": 1.0}]}) == []


def test_a_grouped_result_cut_at_its_limit_is_noted():
    source = {"id": "ds1", "type": "postgresql", "schema": SCHEMA}
    one = {"success": True, "data": [{"STATUS": "W", "n": 24}]}
    with C.ai_written():
        ranked = C.after_checks("SELECT STATUS, COUNT(*) AS n FROM T03_AGRMT GROUP BY STATUS ORDER BY n DESC LIMIT 1",
                                source, one)
        assert ranked and ranked[-1].startswith(C.CUT_NOTE) and "tied" in ranked[-1]
        part = C.after_checks("SELECT STATUS, COUNT(*) AS n FROM T03_AGRMT GROUP BY STATUS LIMIT 1", source, one)
        assert part[-1].startswith(C.CUT_NOTE) and "only part of the data" in part[-1]
        # everything came back, or a plain list of rows: nothing to say
        assert not C.after_checks("SELECT STATUS, COUNT(*) AS n FROM T03_AGRMT GROUP BY STATUS LIMIT 10", source, one)
        assert not C.after_checks("SELECT AGR_ID FROM T03_AGRMT ORDER BY AGR_ID LIMIT 1", source,
                                  {"success": True, "data": [{"AGR_ID": 1}]})


@pytest.mark.parametrize("sql,expected", [
    ('SELECT SUM("AGR_ID") AS "Total AGR_ID" FROM "T03_AGRMT"', 'SELECT COUNT(DISTINCT "AGR_ID") AS "count_AGR_ID" FROM "T03_AGRMT"'),
    ("SELECT a.STATUS, AVG(a.ACCT) FROM T03_AGRMT AS a GROUP BY a.STATUS", "SELECT a.STATUS, COUNT(DISTINCT a.ACCT) FROM T03_AGRMT AS a GROUP BY a.STATUS"),
    ("SELECT SUM(AGR_ID) AS total FROM T03_AGRMT ORDER BY total", "SELECT COUNT(DISTINCT AGR_ID) AS total FROM T03_AGRMT ORDER BY total"),
])
def test_an_identifier_is_counted_not_added_up(sql, expected):
    fixed, columns = C.count_identifiers(sql, SCHEMA, "duckdb")
    assert fixed == expected and len(columns) == 1


@pytest.mark.parametrize("sql", [
    "SELECT SUM(ORIG_AMT) FROM T03_AGRMT",
    "SELECT COUNT(AGR_ID) FROM T03_AGRMT",
    "SELECT SUM(loan_no) FROM (SELECT COUNT(*) AS loan_no FROM T03_AGRMT) AS x",
    "not sql sum(",
])
def test_amounts_and_counts_stay_as_written(sql):
    assert C.count_identifiers(sql, SCHEMA, "duckdb") == (sql, [])
