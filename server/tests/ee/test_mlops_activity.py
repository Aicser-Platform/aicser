"""Customer outcomes from activity: the recipe SQL runs in Prepare's engine, labels what happened after the
cutoff, scores everyone active as of today, and leaves long-gone customers out."""

import pandas as pd
import pyarrow as pa

from src.modules.mlops import activity
from src.modules.prep.engine.compiler import compile_steps
from src.modules.prep.service import _connection_over


def _orders():
    end = pd.Timestamp("2026-11-30")
    rows = []
    # a: buys every 10 days up to the end; b: bought regularly, stopped 60 days before the end;
    # c: one order long ago (gone before any cutoff).
    for i in range(30):
        rows.append(("a", end - pd.Timedelta(days=10 * i), 20.0))
    for i in range(10):
        rows.append(("b", end - pd.Timedelta(days=60 + 10 * i), 50.0))
    rows.append(("c", end - pd.Timedelta(days=2000), 5.0))
    return pa.Table.from_pandas(pd.DataFrame(rows, columns=["customer", "ordered_at", "total"]), preserve_index=False)


def _run(training, outcome="stop", horizon=None):
    sql = compile_steps(activity.steps("customer", "ordered_at", "total", outcome, training, horizon),
                        source_sql="SELECT * FROM src").sql
    return _connection_over(_orders()).execute(sql).fetchdf().set_index("member")


def test_training_labels_who_stopped_after_the_cutoff():
    df = _run(True)
    assert int(df["horizon_days"].iloc[0]) == 20  # twice the usual 10-day gap
    assert df.loc["a", "stopped_buying"] == "no" and df.loc["b", "stopped_buying"] == "yes"
    assert "c" not in df.index


def test_now_scores_everyone_still_around_without_the_outcome():
    df = _run(False)
    assert "stopped_buying" not in df.columns and set(df.index) == {"a", "b"}
    assert df.loc["a", "days_since_last"] <= 1 and df.loc["b", "days_since_last"] >= 59


def test_spend_outcome_and_fixed_horizon():
    df = _run(True, "spend", 30)
    assert int(df["horizon_days"].iloc[0]) == 30
    assert df.loc["a", "spend_next_period"] == 60 and df.loc["b", "spend_next_period"] == 0


def test_next_item_is_the_first_thing_taken_after_the_cutoff():
    end = pd.Timestamp("2026-11-30")
    rows = [("a", end - pd.Timedelta(days=100), "tea"), ("a", end - pd.Timedelta(days=50), "tea"),
            ("a", end - pd.Timedelta(days=5), "cake"), ("a", end - pd.Timedelta(days=1), "tea"),
            ("b", end - pd.Timedelta(days=90), "coffee"), ("b", end - pd.Timedelta(days=40), "coffee")]
    table = pa.Table.from_pandas(pd.DataFrame(rows, columns=["customer", "ordered_at", "product"]), preserve_index=False)

    def run(training):
        sql = compile_steps(activity.steps("customer", "ordered_at", None, "next", training, 30, "product"),
                            source_sql="SELECT * FROM src").sql
        return _connection_over(table).execute(sql).fetchdf().set_index("member")

    train = run(True)
    assert list(train.index) == ["a"] and train.loc["a", "next_item"] == "cake"
    assert train.loc["a", "last_item"] == "tea" and train.loc["a", "usual_item"] == "tea"
    now = run(False)
    assert "next_item" not in now.columns and now.loc["b", "usual_item"] == "coffee"
