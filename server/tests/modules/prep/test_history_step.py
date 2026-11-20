"""History features at a point in time: each row sees only events strictly before its own date."""

import duckdb
import pandas as pd
import pytest

from src.modules.prep.engine.steps import CompileContext, parse_step


@pytest.fixture
def db():
    con = duckdb.connect()
    con.register("src", pd.DataFrame({
        "customer_id": [1, 1, 2, 3],
        "snapshot": pd.to_datetime(["2026-03-01", "2026-06-01", "2026-03-01", "2026-03-01"]),
    }))
    con.register("orders", pd.DataFrame({
        "cust": [1, 1, 1, 1, 2],
        "ordered_at": pd.to_datetime(["2026-01-15", "2026-02-20", "2026-03-01", "2026-05-20", "2025-01-01"]),
        "amount": [100.0, 50.0, 999.0, 20.0, 70.0],
    }))
    return con


def _run(con, step):
    sql = parse_step({"history": step}).to_cte("src", CompileContext(index=1))
    return con.execute(sql).df().sort_values(["customer_id", "snapshot"]).reset_index(drop=True)


def test_only_earlier_events_count_in_each_window(db):
    out = _run(db, {"asset": "orders", "on": {"customer_id": "cust"}, "as_of": {"snapshot": "ordered_at"},
                    "windows": [30, 90], "measures": {"amount": ["sum", "max"]}})
    first = out.iloc[0]  # customer 1 on 1 March: the 1 March order (999) is not before it
    assert first["orders_events_30d"] == 1 and first["orders_amount_sum_30d"] == 50.0
    assert first["orders_events_90d"] == 2 and first["orders_amount_sum_90d"] == 150.0
    assert first["orders_amount_max_90d"] == 100.0 and first["orders_days_since_last"] == 9
    later = out.iloc[1]  # customer 1 on 1 June: 20 May is 12 days back; 1 March is 92 days back
    assert later["orders_events_30d"] == 1 and later["orders_amount_sum_90d"] == 20.0
    assert later["orders_days_since_last"] == 12


def test_no_recent_events_means_zero_counts_and_unknown_recency(db):
    out = _run(db, {"asset": "orders", "on": {"customer_id": "cust"}, "as_of": {"snapshot": "ordered_at"},
                    "windows": [30, 365], "measures": {"amount": ["sum", "mean"]}})
    two = out[out.customer_id == 2].iloc[0]   # only an order 14 months back: outside every window
    three = out[out.customer_id == 3].iloc[0]  # never ordered
    for row in (two, three):
        assert row["orders_events_365d"] == 0 and row["orders_amount_sum_365d"] == 0
        assert pd.isna(row["orders_amount_mean_365d"]) and pd.isna(row["orders_days_since_last"])
    assert len(out) == 4  # every row kept, none duplicated


@pytest.mark.parametrize("bad, message", [
    ({"windows": [0]}, "between 1 and 3660"),
    ({"measures": {"amount": ["median"]}}, "unsupported"),
    ({"as_of": {"a": "b", "c": "d"}}, "exactly one date column"),
])
def test_history_refuses_what_it_cannot_do(bad, message):
    step = {"asset": "orders", "on": {"customer_id": "cust"}, "as_of": {"snapshot": "ordered_at"}}
    with pytest.raises(Exception, match=message):
        parse_step({"history": {**step, **bad}})
