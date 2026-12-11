"""Schema index at scale: a table's signature changes only with its shape; ranking combines meaning, words, the
query's area, certification and use."""

from ee.modules.ai.services import schema_index_service as I
from ee.modules.ai.services import schema_retrieval_service as R


def test_signature_follows_the_shape_only():
    t = {"name": "orders", "schema_name": "sales", "columns": [{"name": "id", "type": "int"}]}
    same = {**t, "row_count": 99}
    wider = {**t, "columns": [*t["columns"], {"name": "total", "type": "numeric"}]}
    assert I.table_signature(t) == I.table_signature(same) != I.table_signature(wider)
    assert I.table_signature(t, "Customer orders") != I.table_signature(t)


def test_search_words_split_names():
    assert I.search_words("CustomerOrders", "sales", ["order_total"], "") == "sales customer orders order total"


def test_vectors_only_at_the_index_width():
    assert I._vec_literal([0.1] * 384).startswith("[0.100000,")
    assert I._vec_literal([0.1] * 1536) is None and I._vec_literal(None) is None


def test_ranking_prefers_meaning_then_certified_and_used_tables():
    rows = [
        {"table_name": "orders", "column_names_json": ["id", "total"], "description": None, "semantic": 0.80,
         "domain_tag": "Sales", "certified": False, "popularity": 0},
        {"table_name": "orders_backup", "column_names_json": ["id", "total"], "description": None, "semantic": 0.80,
         "domain_tag": "Sales", "certified": True, "popularity": 500},
        {"table_name": "hr_staff", "column_names_json": ["name"], "description": None, "semantic": 0.20,
         "domain_tag": "HR", "certified": True, "popularity": 0},
    ]
    ranked = R.rank("total orders", rows, "Sales")
    assert [r["table_name"] for r in ranked] == ["orders_backup", "orders", "hr_staff"]


def test_a_preview_reports_the_real_table_count():
    assert R.table_count({"tables": [{"name": "a"}], "table_count": 1_000_000}) == 1_000_000
    assert R.table_count({"tables": [{"name": "a"}, {"name": "b"}]}) == 2
