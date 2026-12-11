"""Many tables: Community shows the question's tables (not the first ones stored); the index re-embeds only changed
tables; ranking uses meaning, words, certification and use."""

from src.modules.ai.services import text_to_sql_service as T


def _tables(n):
    return [{"name": f"misc_table_{i}", "columns": [{"name": "id"}]} for i in range(n)]


def test_community_sees_the_tables_the_question_is_about():
    tables = _tables(300) + [{"name": "customer_orders", "columns": [{"name": "order_total"}, {"name": "customer_id"}]}]
    rendered = T.render_schema({"tables": tables}, question="Total orders per customer last month")
    assert "customer_orders(" in rendered
    assert "customer_orders(" not in T.render_schema({"tables": tables})  # without a question: the stored order


def test_words_split_names_and_plurals():
    assert T._words("CustomerOrders_by_region") >= {"customer", "order", "region"}
    assert T.rank_tables([{"name": "a"}, {"name": "sales_orders"}], "orders")[0]["name"] == "sales_orders"
