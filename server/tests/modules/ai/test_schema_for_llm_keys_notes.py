"""format_schema_for_llm (the main NL2SQL schema): foreign keys name their target; a column's own description
(units, meaning) reaches the prompt once — not again when people's business notes already cover it."""

from ee.modules.ai.utils.schema_for_llm import _col_display, format_schema_for_llm


def _schema(**extra):
    return {"tables": [
        {"name": "loans", "row_count": 90, "columns": [
            {"name": "loan_id", "type": "INTEGER", "is_primary_key": True},
            {"name": "borrower_id", "type": "INTEGER", "is_foreign_key": True, "foreign_key": "borrowers.borrower_id"},
            {"name": "principal_khr", "type": "DOUBLE", "description": "loan amount in riel (KHR)"},
            {"name": "status", "type": "VARCHAR", "comment": "active, closed or overdue"},
        ]},
        {"name": "borrowers", "columns": [{"name": "borrower_id", "type": "INTEGER", "is_primary_key": True}]},
    ], **extra}


def test_foreign_keys_name_their_target():
    assert _col_display({"name": "a", "type": "INT", "foreign_key": "orders.id"}) == ("a", "INT (FK → orders.id)")
    assert _col_display({"name": "a", "type": "INT", "foreign_key": {"table": "orders", "column": "id"}})[1] == \
        "INT (FK → orders.id)"
    assert _col_display({"name": "a", "type": "INT", "foreign_key": {"references": "orders"}})[1] == "INT (FK → orders)"
    assert _col_display({"name": "a", "type": "INT", "is_foreign_key": True})[1] == "INT (FK)"
    assert _col_display({"name": "a", "type": "INT", "is_primary_key": True, "foreign_key": "x.y"})[1] == "INT (PK)"


def test_column_descriptions_reach_the_prompt():
    text = format_schema_for_llm(_schema(), query="total principal", max_columns_per_table=None)
    assert "borrower_id (INTEGER (FK → borrowers.borrower_id))" in text
    assert "principal_khr (DOUBLE) — loan amount in riel (KHR)" in text
    assert "status (VARCHAR) — active, closed or overdue" in text
    compact = format_schema_for_llm(_schema(), query="total principal", max_columns_per_table=None, compact=True)
    assert "principal_khr(DOUBLE; loan amount in riel (KHR))" in compact


def test_business_notes_are_not_repeated():
    schema = _schema(business_metadata={"column_descriptions": {"loans.principal_khr": "Amount lent, in riel"}})
    text = format_schema_for_llm(schema, query="total principal", max_columns_per_table=None)
    assert "loan amount in riel" not in text  # the business note covers it (and appears on its own line)
    assert "status (VARCHAR) — active, closed or overdue" in text


def test_long_descriptions_are_shortened():
    schema = {"tables": [{"name": "t", "columns": [{"name": "c", "type": "TEXT", "description": "word " * 60}]}]}
    line = next(x for x in format_schema_for_llm(schema, max_columns_per_table=None).splitlines() if "- c (" in x)
    assert line.endswith("…") and len(line) < 120


def test_stable_order_for_the_prompt_cache(monkeypatch):
    many = {"tables": [{"name": n, "row_count": 10, "columns": [{"name": f"{n}_id", "type": "INTEGER"},
                                                              {"name": "amount", "type": "DOUBLE"}]}
                       for n in ("zebra", "orders", "customers")]}
    pins = {"time_column": "orders.created_at"}
    monkeypatch.setenv("AISER_STABLE_SCHEMA_ORDER", "1")
    a = format_schema_for_llm(many, query="orders by customer", max_columns_per_table=None, delegation_context=pins)
    b = format_schema_for_llm(many, query="zebra amounts", max_columns_per_table=None, delegation_context=pins)
    assert a == b
    assert a.index("TABLE customers") < a.index("TABLE orders") < a.index("TABLE zebra")
    assert a.rstrip().endswith("created_at")  # per-question pins after the schema, not before it
    monkeypatch.setenv("AISER_STABLE_SCHEMA_ORDER", "0")
    c = format_schema_for_llm(many, query="zebra amounts", max_columns_per_table=None)
    assert c.index("TABLE zebra") < c.index("TABLE customers")  # elsewhere: most relevant first, as before


def test_stable_order_is_on_with_an_own_model_server(monkeypatch):
    from ee.modules.ai.aicser_ai import runtime as R

    monkeypatch.delenv("AISER_STABLE_SCHEMA_ORDER", raising=False)
    monkeypatch.delenv("AISER_MODEL_RUNTIME_URL", raising=False)
    assert R.stable_prompt_order() is False
    monkeypatch.setenv("AISER_MODEL_RUNTIME_URL", "http://llm-cpu:8080/v1")
    assert R.stable_prompt_order() is True
    monkeypatch.setenv("AISER_STABLE_SCHEMA_ORDER", "0")
    assert R.stable_prompt_order() is False
