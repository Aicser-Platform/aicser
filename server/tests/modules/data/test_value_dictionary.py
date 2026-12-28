"""The stored codes of a connection's columns, what they mean, and which columns identify rows."""

import time

import pytest

from src.modules.data.services import value_dictionary as V
from src.modules.data.understanding.facts import guess_role, is_identifier_name


def _t(name, *cols, rows=None):
    t = {"name": name, "columns": [{"name": c, "type": ty} for c, ty in cols]}
    if rows is not None:
        t["row_count"] = rows
    return t


@pytest.mark.parametrize("table,expected", [
    (_t("T10_CODES", ("CODE_TYPE", "varchar"), ("CODE", "varchar"), ("CODE_DESC", "varchar")),
     {"type": "CODE_TYPE", "code": "CODE", "label": "CODE_DESC"}),
    (_t("ref_lookup", ("lookup_type", "text"), ("value", "text"), ("label_km", "text"), ("label_en", "text")),
     {"type": "lookup_type", "code": "value", "label": "label_en"}),
    (_t("LOAN_STATUS", ("STATUS_CD", "char(1)"), ("STATUS_NAME", "varchar")), {"code": "STATUS_CD", "label": "STATUS_NAME"}),
    (_t("customers", ("cust_id", "int"), ("cust_name", "text")), None),  # about people: never a code list
    (_t("T03_AGRMT", *[(f"C{i}", "int") for i in range(20)]), None),
    (_t("big_codes", ("code", "text"), ("name", "text"), rows=90_000), None),
])
def test_code_tables_are_found_by_shape(table, expected):
    assert V.code_table_shape(table) == expected


def test_code_lists_drop_blanks_and_trim():
    shape = {"type": "CODE_TYPE", "code": "CODE", "label": "CODE_DESC"}
    rows = [{"CODE_TYPE": "AGR_STATUS", "CODE": "A ", "CODE_DESC": "Active"},
            {"CODE_TYPE": "AGR_STATUS", "CODE": "W", "CODE_DESC": "Written off"},
            {"CODE_TYPE": "AGR_STATUS", "CODE": "", "CODE_DESC": "Blank"},
            {"CODE_TYPE": "CUST_TYPE", "CODE": "P", "CODE_DESC": None}]
    assert V.code_lists(shape, rows) == {"AGR_STATUS": {"A": "Active", "W": "Written off"}}


LISTS = {"T10_CODES": {
    "AGR_STATUS": {"A": "Active", "C": "Closed", "W": "Written off"},
    "DISPUTE_STATUS": {"O": "Open", "C": "Closed"},
    "CUST_ROLE": {"P": "Primary borrower", "J": "Joint borrower", "G": "Guarantor"},
    "YES_NO": {"Y": "Yes", "N": "No"},
    "RISK_GRADE": {"1": "Low", "2": "Medium", "3": "High"},
}, "LOAN_TYPE": {"": {"MG": "Mortgage", "PL": "Personal loan"}}}


@pytest.mark.parametrize("table,column,values,source", [
    ("T03_AGRMT", "STATUS", ["A", "C", "W"], "T10_CODES:AGR_STATUS"),  # only one list holds W
    ("T11_DISPUTE", "DSP_STS", ["O", "C"], "T10_CODES:DISPUTE_STATUS"),  # abbreviations still match
    ("T02_CUST_ROLE", "ROLE", ["P", "J", "G"], "T10_CODES:CUST_ROLE"),
    ("T03_AGRMT", "RISK_GRADE", [1, 2, 3], "T10_CODES:RISK_GRADE"),  # numbers stored, text codes
    ("T03_AGRMT", "LOAN_TYPE_CD", ["MG ", "PL"], "LOAN_TYPE"),  # padded char codes, one-list table
])
def test_a_column_takes_the_one_list_its_values_come_from(table, column, values, source):
    hit = V.match_codes(table, column, values, LISTS)
    assert hit is not None and hit[0] == source


def test_no_guess_between_lists():
    # "C" is in two lists and the name says nothing: no meaning rather than a wrong one.
    assert V.match_codes("T09_MISC", "FLAG", ["C"], LISTS) is None
    # A value no list holds: no meaning.
    assert V.match_codes("T03_AGRMT", "STATUS", ["A", "Z"], LISTS) is None


@pytest.mark.parametrize("name,expected", [
    ("ACCT", True), ("AGR_ID", True), ("LNDR_CUST_NO", True), ("CARD_NUMBER", True), ("STATUS_CD", True),
    ("ACCT_BAL", False), ("ORIG_AMT", False), ("num_loans", False), ("days_past_due", False), ("account_amount", False),
])
def test_identifier_names(name, expected):
    assert is_identifier_name(name) is expected


def test_codes_are_categories_not_ids():
    assert guess_role("LOAN_NO") == "id"
    assert guess_role("STATUS_CD", "varchar") != "id"


def test_judging_columns_from_their_counts():
    assert V.judge_column("ACCT", 4200, 4200, True) == {"listed": False, "identifier": True, "key": True}
    assert V.judge_column("STATUS", 4200, 3, True) == {"listed": True, "identifier": False, "key": False}
    assert V.judge_column("ORIG_AMT", 4200, 4100, True)["identifier"] is False
    # A sample can't prove values never repeat.
    assert V.judge_column("AGR_ID", 200_000, 200_000, False)["key"] is False


def test_what_the_model_reads():
    entry = {"values": ["A", "C", "W"], "complete": True, "meanings": {"A": "Active", "C": "Closed", "W": "Written off"}}
    assert V.values_note(entry) == "values A = Active, C = Closed, W = Written off"
    assert V.values_note({"values": ["O", "C"], "complete": False}) == "values seen O, C"
    many = {"values": [f"V{i}" for i in range(40)], "complete": True}
    assert V.values_note(many, items=5).endswith("+35 more")


def test_peoples_meanings_win_and_lookup_ignores_case_and_schema():
    schema = {"understanding": {"values": {"T03_AGRMT.STATUS": {"values": ["A"], "complete": True,
                                                                 "meanings": {"A": "Active"}}}},
              "business_metadata": {"value_meanings": {"T03_AGRMT.STATUS": {"A": "Performing"},
                                                       "T11.DSP": {"O": "Open"}}}}
    assert V.lookup(schema, "core.t03_agrmt", "status")["meanings"]["A"] == "Performing"
    assert V.lookup(schema, "T11", "DSP")["by_people"] is True


def test_personal_secured_long_and_fractional_columns_are_never_read():
    t = _t("T02_CUST", ("CUST_TYPE", "char(1)"), ("FULL_NAME", "varchar"), ("REMARKS", "text"),
           ("BAL", "decimal(18,2)"), ("OPEN_DATE", "date"), ("BRANCH", "varchar"))
    got = [c for c, _ in V.candidate_columns(t, {"full_name", "t02_cust.branch"})]
    assert got == ["CUST_TYPE"]


@pytest.mark.asyncio
async def test_profiling_a_source_end_to_end(monkeypatch):
    from src.modules.data.services import governed_sql

    data = {
        "T10_CODES": [{"CODE_TYPE": "AGR_STATUS", "CODE": c, "CODE_DESC": d}
                      for c, d in (("A", "Active"), ("C", "Closed"), ("W", "Written off"))],
    }
    sent = []

    async def run_sql(caller, source, sql, max_rows=None):
        sent.append(sql)
        if sql.startswith('SELECT "CODE_TYPE"'):
            return {"columns": ["CODE_TYPE", "CODE", "CODE_DESC"], "rows": data["T10_CODES"]}
        if "COUNT(DISTINCT" in sql and "T03_AGRMT" in sql:
            return {"columns": ["n", "d0", "d1", "d2"], "rows": [{"n": 4200, "d0": 4200, "d1": 3, "d2": 4200}]}
        if "COUNT(DISTINCT" in sql:
            return {"columns": ["n"], "rows": [{"n": 3, **{f"d{i}": 3 for i in range(3)}}]}
        if '"STATUS" AS v' in sql:
            return {"columns": ["v", "k"], "rows": [{"v": "A", "k": 3000}, {"v": "C", "k": 900}, {"v": "W ", "k": 300}]}
        return {"columns": ["v", "k"], "rows": [{"v": "x", "k": 1}]}

    monkeypatch.setattr(governed_sql, "run_sql", run_sql)
    tables = [_t("T03_AGRMT", ("AGR_ID", "varchar"), ("STATUS", "char(1)"), ("ACCT", "bigint"),
                 ("ORIG_AMT", "decimal(18,2)")),
              _t("T10_CODES", ("CODE_TYPE", "varchar"), ("CODE", "varchar"), ("CODE_DESC", "varchar"))]
    out = await V.profile_values(None, {}, tables, set(), time.monotonic() + 30)
    assert out["values"]["T03_AGRMT.STATUS"] == {"values": ["A", "C", "W"], "counts": [3000, 900, 300], "complete": True,
                                                "codes_from": "T10_CODES:AGR_STATUS",
                                                "meanings": {"A": "Active", "C": "Closed", "W": "Written off"}}
    assert set(out["identifiers"]) >= {"T03_AGRMT.AGR_ID", "T03_AGRMT.ACCT"}
    assert "T03_AGRMT.ACCT" in out["keys"] and out["code_tables"] == ["T10_CODES"]
    assert not any("ORIG_AMT" in s and "COUNT(DISTINCT" in s for s in sent)  # amounts aren't profiled


@pytest.mark.asyncio
async def test_a_deadline_keeps_what_finished(monkeypatch):
    out = await V.profile_values(None, {}, [_t("T", ("STATUS", "text"))], set(), time.monotonic() - 1)
    assert out["values"] == {}
