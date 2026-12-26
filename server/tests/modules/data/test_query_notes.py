"""A failed query names the closest real columns, and the fix that follows is kept for the next query."""

import asyncio

import pytest

from src.modules.data.services import query_notes as Q

SCHEMA = {
    "tables": [
        {"name": "loans", "columns": [{"name": "principal_amount"}, {"name": "amount_due"}, {"name": "branch_id"},
                                      {"name": "borrower_phone"}, {"name": "disbursement_date"}]},
        {"name": "branches", "columns": [{"name": "branch_id"}, {"name": "branch_name"}]},
    ],
    "business_metadata": {"personal_columns": ["loans.borrower_phone"]},
}


@pytest.mark.parametrize("error,expected", [
    ('column "amount" does not exist', ("column", "amount")),
    ('Binder Error: Referenced column "amount" not found in FROM clause!', ("column", "amount")),
    ("Unknown column 'l.amount' in 'field list'", ("column", "amount")),
    ("SQL compilation error: invalid identifier 'AMOUNT'", ("column", "AMOUNT")),
    ("Unrecognized name: amount at [1:8]", ("column", "amount")),
    ("Invalid column name 'amount'.", ("column", "amount")),
    ('relation "loan" does not exist', ("table", "loan")),
    ("Catalog Error: Table with name loan does not exist!", ("table", "loan")),
    ("division by zero", None),
])
def test_engines_say_which_name_is_missing(error, expected):
    assert Q.unknown_name(error) == expected


def test_closest_names_and_personal_columns_are_never_offered():
    assert Q.closest("amount", SCHEMA, "column") == ["amount_due", "principal_amount"]
    assert Q.closest("loan", SCHEMA, "table") == ["loans"]
    assert "borrower_phone" not in Q.closest("phone", SCHEMA, "column")
    assert Q.repair_hint("division by zero", SCHEMA) is None


def test_a_lesson_is_the_suggested_name_the_fix_used():
    near = ["amount_due", "principal_amount"]
    assert Q.lesson("column", "amount", near, "SELECT SUM(principal_amount) FROM loans") == "principal_amount"
    assert Q.lesson("column", "amount", near, "SELECT SUM(amount) FROM loans") is None
    assert Q.lesson("column", "amount", near, "SELECT COUNT(*) FROM loans") is None


def test_notes_are_counted_capped_and_read_into_prompts():
    bm = {}
    for _ in range(3):
        bm = Q.merge_note(bm, "amount", "principal_amount")
    assert bm["query_notes"]["amount"]["seen"] == 3
    from src.modules.data.services.business_metadata import business_context_lines

    assert "Names checked against this data (use the right one): amount → principal_amount" in business_context_lines(bm)
    for i in range(Q.MAX_NOTES + 5):
        bm = Q.merge_note(bm, f"x{i}", f"y{i}")
    assert len(bm["query_notes"]) == Q.MAX_NOTES and "amount" in bm["query_notes"]
    assert Q.notes_line(bm).split(": ", 1)[1].startswith("amount → principal_amount")


@pytest.mark.asyncio
async def test_a_failure_then_a_fix_keeps_one_lesson(monkeypatch):
    kept = []

    async def record(ds, wrong, right):
        kept.append((ds, wrong, right))

    monkeypatch.setattr(Q, "_record", record)
    Q._pending.clear()
    source = {"id": "ds1", "schema": SCHEMA}
    failed = Q.after_query("SELECT SUM(amount) FROM loans", source,
                           {"success": False, "error": 'column "amount" does not exist'}, "u1")
    assert "Closest:" in failed["error"] and "principal_amount" in failed["did_you_mean"]
    Q.after_query("SELECT SUM(principal_amount) FROM loans", source, {"success": True, "data": []}, "u1")
    await asyncio.sleep(0)
    await asyncio.sleep(0)
    assert kept == [("ds1", "amount", "principal_amount")]


def test_no_names_on_a_column_secured_source():
    Q._pending.clear()
    out = Q.after_query("SELECT amount FROM loans", {"id": "ds1", "schema": SCHEMA},
                        {"success": False, "error": 'column "amount" does not exist'}, "u1", hints=False)
    assert "Closest" not in out["error"] and not Q._pending


class _Conn:
    def __init__(self, schema):
        self.schema, self.written = schema, None

    def execute(self, stmt):
        import types

        if stmt.is_select:
            return types.SimpleNamespace(scalar=lambda: self.schema)
        self.written = stmt.compile().params["schema"]
        return None


def test_turning_on_column_security_forgets_learned_names():
    import types

    from src.modules.data.models import _column_security_on

    conn = _Conn({"tables": [], "business_metadata": {"query_notes": {"amount": {"use": "principal_amount"}}, "x": 1}})
    _column_security_on(None, conn, types.SimpleNamespace(is_active=True, is_deleted=False, data_source_id="ds1"))
    assert conn.written == {"tables": [], "business_metadata": {"x": 1}}

    off = _Conn(conn.schema)
    _column_security_on(None, off, types.SimpleNamespace(is_active=False, is_deleted=False, data_source_id="ds1"))
    assert off.written is None
    clean = _Conn({"business_metadata": {"x": 1}})
    _column_security_on(None, clean, types.SimpleNamespace(is_active=True, is_deleted=False, data_source_id="ds1"))
    assert clean.written is None
