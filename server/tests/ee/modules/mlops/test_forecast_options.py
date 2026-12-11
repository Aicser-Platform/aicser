"""Forecast settings a person can change: how many recent periods to test on, how far ahead to
forecast, a split by product or store, and other inputs (drivers) for one series."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.modules.mlops import forecasting
from src.modules.mlops.automl_config import normalize_automl


def _weekly(stores, n_weeks=160, horizon=8, seed=6, promo_lift=0.5):
    rng = np.random.default_rng(seed)
    t = pd.date_range("2023-01-02", periods=n_weeks + horizon, freq="W-MON")
    rows = []
    for store in stores:
        level = rng.uniform(80, 200)
        promo = (rng.random(len(t)) < 0.25).astype(float)
        noise = rng.normal(size=len(t))  # an input that has nothing to do with sales
        y = rng.poisson(level * (1 + 0.15 * np.sin(2 * np.pi * np.arange(len(t)) / 52)) * (1 + promo_lift * promo))
        for i, d in enumerate(t):
            rows.append({"store": store, "week": d, "promo": promo[i], "noise": noise[i],
                         "units": float(y[i]) if i < n_weeks else None})
    return pd.DataFrame(rows)


def test_the_test_window_and_the_forecast_length_are_separate():
    df = _weekly(["North", "South", "East"])
    spec = forecasting.clean_spec({"sql": "x", "time_col": "week", "value_col": "units", "periods": 4,
                                   "series_cols": ["store"], "holdout_periods": 12})
    out = forecasting.fit(df, spec)
    m = out["metrics"]
    assert m["holdout_periods"] == 12 and m["horizon"] == 4
    assert len(m["evaluation"]["backtest"]) == 12  # tested on the latest 12 weeks
    rows = pd.DataFrame(out["forecast"])
    assert rows.groupby("store").size().eq(4).all()
    assert (rows["lower"] <= rows["forecast"]).all() and (rows["forecast"] <= rows["upper"]).all()
    # And the other way round: a long forecast tested on a short recent window.
    out = forecasting.fit(df, forecasting.clean_spec({**spec, "periods": 12, "holdout_periods": 4}))
    assert len(out["metrics"]["evaluation"]["backtest"]) == 4
    assert pd.DataFrame(out["forecast"]).groupby("store").size().eq(12).all()


def test_one_series_test_window():
    df = _weekly(["North"]).drop(columns=["store", "promo", "noise"])
    df = df[df.units.notna()]
    spec = forecasting.clean_spec({"sql": "x", "time_col": "week", "value_col": "units", "periods": 6,
                                   "holdout_periods": 10})
    out = forecasting.fit(df, spec)
    assert out["metrics"]["holdout_periods"] == 10 and len(out["forecast"]) == 6


def test_drivers_that_matter_are_used_for_one_series():
    df = _weekly(["North"]).drop(columns=["store"])
    spec = forecasting.clean_spec({"sql": "x", "time_col": "week", "value_col": "units", "periods": 8,
                                   "exog_cols": ["promo"]})
    out = forecasting.fit(df, spec)
    d = out["metrics"]["drivers"]
    assert d["used"] and d["with_wmape"] < d["without_wmape"] and d["inputs"] == ["promo"]
    assert out["method"].startswith("drivers:") and "series" not in out
    assert len(out["forecast"]) == 8 and {"date", "forecast", "lower", "upper"} <= set(out["forecast"][0])
    # The planned promotion weeks are forecast higher than the other weeks.
    future = df[df.units.isna()].assign(date=lambda x: x.week.dt.date.astype(str))[["date", "promo"]]
    rows = pd.DataFrame(out["forecast"]).merge(future, on="date")
    lift = rows.groupby("promo")["forecast"].mean()
    if {0.0, 1.0} <= set(lift.index):
        assert lift[1.0] > lift[0.0] * 1.2


def test_drivers_that_add_nothing_are_left_out():
    df = _weekly(["North"], promo_lift=0.0).drop(columns=["store"])
    spec = forecasting.clean_spec({"sql": "x", "time_col": "week", "value_col": "units", "periods": 8,
                                   "exog_cols": ["noise"]})
    out = forecasting.fit(df, spec)
    d = out["metrics"]["drivers"]
    assert not d["used"] and d["with_wmape"] is not None and d["without_wmape"] is not None
    assert not out["method"].startswith("drivers:")
    assert len(out["forecast"]) == 8  # future driver rows are not history


def test_settings_are_kept_in_range():
    a = normalize_automl({"test_share": 0.9, "forecast_holdout_periods": "0", "group_column": "customer_id"}, "who_will")
    assert a["test_share"] == 0.4 and a["forecast_holdout_periods"] == 1 and a["group_column"] == "customer_id"
    assert normalize_automl({"test_share": "x"}, "who_will").get("test_share") is None
