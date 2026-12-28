"""The understanding pass's pure parts, the schema keys a refresh must keep, and personal data marked by people."""

from src.modules.data.models import DataSource, keep_schema_metadata
from src.modules.data.services.pii_policy import columns_from_pii_policy
from src.modules.data.understanding import facts
from src.modules.data.understanding.service import needs_pass


def test_a_file_reads_as_one_table_named_after_the_source():
    tables = facts.tables_of({"columns": [{"name": "amount", "type": "DOUBLE"}]}, "Sales")
    assert tables == [{"name": "Sales", "columns": [{"name": "amount", "type": "DOUBLE"}]}]


def test_roles_come_only_from_a_clear_signal():
    assert facts.guess_role("order_date", "VARCHAR") == "date"
    assert facts.guess_role("created_at", "TIMESTAMP") == "date"
    assert facts.guess_role("customer_id", "INTEGER") == "id"
    assert facts.guess_role("total_amount", "DOUBLE") == "amount"
    assert facts.guess_role("quantity", "INTEGER") == "count"
    assert facts.guess_role("order_status", "VARCHAR") == "category"
    assert facts.guess_role("notes", "TEXT") == "text"
    assert facts.guess_role("foo", "VARCHAR") is None
    assert facts.guess_role("amount", "VARCHAR") is None  # a number stored as text: no guess


def test_roles_never_replace_what_someone_set():
    tables = [{"name": "orders", "columns": [{"name": "status", "type": "VARCHAR"}, {"name": "amount", "type": "DOUBLE"}]},
              {"name": "items", "columns": [{"name": "qty", "type": "INTEGER"}]}]
    guessed = facts.guess_roles(tables, {"orders.status": "text"})
    assert guessed == {"orders.amount": "amount", "items.qty": "count"}
    single = facts.guess_roles(tables[:1], {})
    assert single == {"status": "category", "amount": "amount"}


def test_changes_name_metrics_that_use_a_removed_column():
    before = {"orders": ["amount", "discount", "id"], "old": ["x"]}
    after = {"orders": ["amount", "id", "region"], "new": ["y"]}
    ch = facts.schema_changes(before, after, [("Revenue", "SUM(amount)"), ("Discounts", "SUM(discount)")])
    assert ch["tables_added"] == ["new"] and ch["tables_removed"] == ["old"]
    assert ch["columns_added"] == ["orders.region"] and ch["columns_removed"] == ["orders.discount"]
    assert ch["metrics_affected"] == ["Discounts"]
    assert facts.schema_changes(None, after) is None
    assert facts.schema_changes(after, after) is None


def test_a_rename_keeps_the_personal_mark_and_one_source_keeps_its_meaning():
    parent = {"column_descriptions": {"customers.email": "Contact email"}, "column_roles": {"customers.spend": "amount"}}
    sources = {"contact": ["customers.email"], "spend": ["customers.spend"], "score": ["customers.spend", "customers.visits"]}
    meaning = facts.inherited_meaning(parent, ["email"], sources, {})
    assert meaning["contact"] == {"personal": True, "description": "Contact email"}
    assert meaning["spend"] == {"role": "amount"}
    assert "score" not in meaning  # from two columns: no single meaning to take


def test_inheritance_fills_only_gaps():
    parent = {"column_descriptions": {"email": "Contact email"}}
    own = {"column_descriptions": {"email": "Work email"}, "personal_columns": ["email"]}
    assert facts.inherited_meaning(parent, ["email"], {"email": ["email"]}, own) == {}


def test_qualified_keys_match_their_own_table_first():
    mapping = {"a.id": "Order id", "b.id": "Customer id", "name": "Name"}
    assert facts._entry(mapping, "b.id") == "Customer id"
    assert facts._entry(mapping, "c.name") == "Name"
    assert facts._entry(mapping, "c.id") is None


def test_a_refreshed_schema_keeps_what_people_said():
    old = {"tables": [], "business_metadata": {"column_descriptions": {"a": "b"}}, "understanding": {"status": "ready"}}
    assert keep_schema_metadata({"tables": [1]}, old)["business_metadata"] == old["business_metadata"]
    assert keep_schema_metadata({"tables": [1], "business_metadata": {}}, old)["business_metadata"] == {}
    from sqlalchemy import event

    from src.modules.data.models import _keep_schema_metadata

    assert event.contains(DataSource.schema, "set", _keep_schema_metadata)


def test_columns_people_mark_as_personal_are_masked():
    schema = {"pii_policy": {"columns": ["email"]}, "business_metadata": {"personal_columns": ["customers.Phone", "EMAIL"]}}
    assert columns_from_pii_policy(schema) == ["email", "Phone"]
    assert columns_from_pii_policy({"business_metadata": {"personal_columns": ["ssn"]}}) == ["ssn"]


def test_a_pass_is_needed_only_when_the_tables_change():
    schema = {"tables": [{"name": "t", "columns": [{"name": "a"}]}]}
    assert needs_pass(schema)
    schema["understanding"] = {"finished_at": "x", "seen": facts.inventory(facts.tables_of(schema))}
    assert not needs_pass(schema)
    schema["tables"][0]["columns"].append({"name": "b"})
    assert needs_pass(schema)
