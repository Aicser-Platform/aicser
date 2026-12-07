"""Related tables are found from the schema, the feature recipe runs in Prepare's engine, and recipe output
aggregates like the SQL pushed to a source."""

import pandas as pd
import pyarrow as pa

from src.modules.prep.engine.compiler import compile_steps
from src.modules.prep.service import _connection_over
from src.modules.segments import recipes as R
from src.modules.segments.service import recipe_aggregates

TABLES = [
    {"name": "customers", "columns": [{"name": "id", "type": "integer"}, {"name": "country", "type": "text"}]},
    {"name": "orders", "columns": [{"name": "order_id", "type": "integer"}, {"name": "customer_id", "type": "integer"},
                                   {"name": "created_at", "type": "timestamp"}, {"name": "total_amount", "type": "numeric"}]},
    {"name": "tickets", "columns": [{"name": "customer_id", "type": "integer"}, {"name": "opened_on", "type": "date"}]},
    {"name": "products", "columns": [{"name": "id", "type": "integer"}, {"name": "price", "type": "numeric"}]},
]


def test_related_tables_follow_the_member_key():
    found = {r["table"]: r for r in R.related_tables(TABLES, "customers", "id")}
    assert set(found) == {"orders", "tickets"}
    assert found["orders"] == {**found["orders"], "column": "customer_id", "date": "created_at", "money": "total_amount"}
    assert found["tickets"]["money"] is None


def test_feature_recipe_runs_in_the_prepare_engine():
    today = pd.Timestamp.now().normalize()
    customers = pa.table({"id": [1, 2, 3], "country": ["KH", "SG", "TH"]})
    orders = pa.table({"order_id": [1, 2, 3, 4], "customer_id": [1, 1, 2, 9],
                       "created_at": [today - pd.Timedelta(days=d) for d in (5, 40, 400, 3)],
                       "total_amount": [10.0, 30.0, 99.0, 1.0]})
    rel = [r for r in R.related_tables(TABLES, "customers", "id") if r["table"] == "orders"]
    steps = [{k: {**v, "asset": "asset_1"} if k == "history" else v} for s in R.feature_steps("id", rel) for k, v in s.items()]
    sql = compile_steps(steps, source_sql="SELECT * FROM src").sql
    out = _connection_over(customers, {"asset_1": orders}).execute(sql).fetchdf().set_index("id")
    assert R.AS_OF not in out.columns and "country" in out.columns
    assert out.loc[1, "orders_events_90d"] == 2 and out.loc[1, "orders_total_amount_sum_90d"] == 40
    assert out.loc[2, "orders_events_90d"] == 0 and out.loc[2, "orders_events_3650d"] == 1
    assert out.loc[3, "orders_events_3650d"] == 0 and pd.isna(out.loc[3, "orders_days_since_last"])
    assert 4 <= out.loc[1, "orders_days_since_last"] <= 6


def test_recipe_output_aggregates_per_member():
    df = pd.DataFrame({"c": ["a", "a", "b", None], "d": ["2026-01-01", "2026-02-01", "2026-01-15", "2026-01-01"],
                       "m": [5, 7, 1, 100]})
    rows = {r["key"]: r for r in recipe_aggregates(df, "c", "d", "m")}
    assert set(rows) == {"a", "b"} and rows["a"]["orders"] == 2 and rows["a"]["money"] == 12
    assert str(rows["a"]["last_at"]).startswith("2026-02-01")
