"""_format_schema_compact (the NL2SQL decomposition prompt's schema): every column of a table the question touches,
keys labelled for what they are, identifiers recognised by name — not by the letters "id" anywhere in it."""

from ee.modules.ai.nodes.nl2sql_node import _format_schema_compact, _looks_like_id


def _loans_schema():
    cols = [
        {"name": "loan_id", "type": "INTEGER", "is_primary_key": True},
        {"name": "borrower_id", "type": "INTEGER", "is_foreign_key": True, "foreign_key": "borrowers.borrower_id"},
        {"name": "principal_khr", "type": "DOUBLE", "description": "loan amount in riel (KHR)"},
        {"name": "interest_rate", "type": "DOUBLE"},
        {"name": "disbursed_on", "type": "DATE"},
        {"name": "term_months", "type": "INTEGER"},
        {"name": "status", "type": "VARCHAR"},
    ]
    sample = [{"loan_id": 1, "borrower_id": 20, "principal_khr": 6e6, "interest_rate": 1.5, "disbursed_on": "2026-05-02",
               "term_months": 24, "status": "overdue"}]
    borrowers = [{"name": "borrower_id", "type": "INTEGER", "is_primary_key": True},
                 {"name": "province", "type": "VARCHAR"}, {"name": "full_name", "type": "VARCHAR"}]
    repayments = [{"name": "repayment_id", "type": "INTEGER", "is_primary_key": True},
                  {"name": "loan_id", "type": "INTEGER", "foreign_key": {"table": "loans", "column": "loan_id"}},
                  {"name": "paid_on", "type": "DATE"}, {"name": "amount_khr", "type": "DOUBLE"}]
    return {"tables": [{"name": "loans", "row_count": 90, "columns": cols, "sample_data": sample},
                       {"name": "borrowers", "row_count": 60, "columns": borrowers},
                       {"name": "repayments", "row_count": 500, "columns": repayments}]}


def _line(text: str, table: str) -> str:
    return next(line for line in text.splitlines() if line.startswith(f"TABLE {table} "))


def test_every_column_of_a_small_schema_is_shown():
    loans = _line(_format_schema_compact(_loans_schema(), "Which province has the most overdue loans?"), "loans")
    for col in ("term_months", "status", "interest_rate", "disbursed_on"):
        assert f"{col}:" in loans  # status used to be dropped: only the first five columns were shown
    assert "more columns" not in loans


def test_keys_are_labelled_for_what_they_are():
    text = _format_schema_compact(_loans_schema(), "total repaid per province")
    loans, repayments = _line(text, "loans"), _line(text, "repayments")
    assert "loan_id:INTEGER (PK)" in loans
    assert "borrower_id:INTEGER (FK → borrowers.borrower_id)" in loans  # was "borrower_id:key (PK)"
    assert "loan_id:INTEGER (FK → loans.loan_id)" in repayments
    assert "paid_on:DATE" in repayments  # was "paid_on:key": "id" inside "paid"
    assert ":key" not in text


def test_a_value_in_the_question_brings_its_column_first():
    loans = _line(_format_schema_compact(_loans_schema(), "How many overdue?"), "loans")
    columns = loans.split(": ", 1)[1]
    assert columns.index("status:") < columns.index("principal_khr:")


def test_unrelated_tables_in_a_large_schema_stay_short():
    wide = [{"name": f"c{i}", "type": "VARCHAR"} for i in range(30)]
    schema = {"tables": [{"name": "orders", "columns": [{"name": "order_id", "type": "INTEGER"},
                                                        {"name": "amount", "type": "DOUBLE"}] + wide}]
              + [{"name": f"misc{i}", "columns": [{"name": "misc_id", "type": "INTEGER"}] + wide} for i in range(6)]}
    text = _format_schema_compact(schema, "total orders amount")
    orders, misc = _line(text, "orders"), _line(text, "misc0")
    assert "c29:" in orders and "more columns" not in orders  # the table the question names: all 32
    assert "c5:" not in misc and "(+" in misc and "more columns)" in misc  # unrelated: short, and says so


def test_identifier_names():
    for name in ("id", "customer_id", "id_customer", "order_key", "customerId", "CUSTOMER_ID"):
        assert _looks_like_id(name), name
    for name in ("paid_on", "provider", "width", "valid_from", "paid", "video_url", "idle_minutes"):
        assert not _looks_like_id(name), name


def test_stable_order_keeps_the_schema_text_the_same(monkeypatch):
    monkeypatch.setenv("AISER_STABLE_SCHEMA_ORDER", "1")
    a = _format_schema_compact(_loans_schema(), "Which province has the most overdue loans?")
    b = _format_schema_compact(_loans_schema(), "total repaid per month")
    assert a == b  # the prompt cache reuses it: same text whatever the question
    assert [line.split()[1] for line in a.splitlines()] == ["borrowers", "loans", "repayments"]
    loans = _line(a, "loans")
    assert loans.index("principal_khr:") < loans.index("status:")  # the table's own order
    monkeypatch.setenv("AISER_STABLE_SCHEMA_ORDER", "0")
    assert _format_schema_compact(_loans_schema(), "total repaid per month") != a
