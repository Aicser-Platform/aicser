"""The held-out rows only report quality: repeated members never sit on both sides, and calibration is
decided on a slice of the training rows."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.modules.mlops import calibration, training


def _orders(n_customers=120, per=6, seed=1):
    rng = np.random.default_rng(seed)
    rows = []
    for c in range(n_customers):
        loyal = rng.random() < 0.4
        for _ in range(per):
            rows.append({"customer_id": f"C{c:04d}", "basket": rng.normal(60 if loyal else 40, 10),
                         "visits": rng.poisson(5 if loyal else 2), "region": rng.choice(["N", "S"]),
                         "repeat": "yes" if (loyal and rng.random() < 0.85) or (not loyal and rng.random() < 0.15) else "no"})
    return pd.DataFrame(rows)


def test_a_repeated_identifier_splits_by_member():
    df = _orders()
    res = training.train(df, "repeat", None, {"validation": "auto"})
    val = res["metrics"]["validation"]
    assert val["method"] == "grouped_holdout" and val["group_column"] == "customer_id"
    assert "customer_id" in {d["name"] for d in res["inspection"]["dropped"]}  # still never an input


def test_unique_identifiers_keep_the_plain_split():
    df = _orders(n_customers=600, per=1)
    res = training.train(df, "repeat", None, {"validation": "auto"})
    assert res["metrics"]["validation"]["method"] == "random_holdout"


def test_calibration_never_looks_at_the_test_rows():
    df = _orders(n_customers=400, per=1, seed=4)
    X = training.prepare_frame(df, [{"name": "basket", "kind": "numeric"}, {"name": "visits", "kind": "numeric"}])
    y = df["repeat"].to_numpy()

    def make():
        from sklearn.linear_model import LogisticRegression

        return LogisticRegression(max_iter=200)

    model, report = calibration.try_calibration(make, X, y)
    assert report["decided_on"] == "validation slice of the training rows"
    assert model is None or set(model.classes_) == {"no", "yes"}
    small, why = calibration.try_calibration(make, X.iloc[:50], y[:50])
    assert small is None and not why["applied"]


def test_snapshot_cutoffs_are_tested_whole_and_never_predict():
    """Customers at three cutoffs (``as_of``): the latest cutoff is the test, and the date is not an input."""
    rng = np.random.default_rng(4)
    parts = []
    for as_of in ["2026-06-01", "2026-07-01", "2026-08-01"]:
        days = rng.integers(0, 60, 400)
        parts.append(pd.DataFrame({"days_since_last": days, "orders": rng.integers(1, 30, 400), "as_of": as_of,
                                   "stopped": np.where(days + rng.normal(0, 10, 400) > 30, "yes", "no")}))
    res = training.train(pd.concat(parts, ignore_index=True), "stopped", None, {"snapshot_column": "as_of"})
    val = res["metrics"]["validation"]
    assert val["method"] == "out_of_time" and val["time_column"] == "as_of"
    assert res["metrics"]["test_rows"] == 400  # the latest cutoff, whole
    assert val["test_share"] == 0.33  # and the share says so
    assert "as_of" not in [f["name"] for f in res["spec"]]


def test_the_split_can_be_chosen():
    df = _orders()
    res = training.train(df, "repeat", None, {"validation": "random_holdout", "test_share": 0.3})
    val = res["metrics"]["validation"]
    assert val == {"method": "random_holdout", "time_column": None, "test_share": 0.3, "cv_metric": val["cv_metric"]}
    res = training.train(df.drop(columns=["customer_id"]).assign(shop=df.customer_id.str[:4]), "repeat", None,
                         {"validation": "grouped_holdout", "group_column": "shop"})
    assert res["metrics"]["validation"]["group_column"] == "shop"
