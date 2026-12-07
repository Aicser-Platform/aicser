"""Every prediction use case end to end, on one realistic business dataset: prepare the training
table with a Prepare recipe (point-in-time join, calculated columns) in DuckDB, train, check the
quality against its baseline, then serve one row (with reasons) and a batch, and export when the
model type allows it.

Use cases: classification (churn), regression (customer value), next best offer (multi-class,
ranked), segmentation, unusual records, uplift (who to treat), forecast (one series) and forecast
per brand × category (many series)."""

from __future__ import annotations

import duckdb
import numpy as np
import pandas as pd
import pytest

from src.modules.mlops import forecasting, onnx_export, service, training, unsupervised, uplift
from src.modules.prep.engine.compiler import compile_steps

N = 3000
PRODUCTS = ["Savings", "Card", "Loan", "Insurance"]


@pytest.fixture(scope="module")
def raw():
    return make_raw()


@pytest.fixture(scope="module")
def prepared(raw):
    return make_prepared(raw)


def make_raw():
    """Customers, their tier history (changes over time) and a marketing test."""
    rng = np.random.default_rng(42)
    cust = pd.DataFrame({
        "customer_id": np.arange(N),
        "snapshot_date": pd.Timestamp("2026-06-30") - pd.to_timedelta(rng.integers(0, 365, N), "D"),
        "region": rng.choice(["north", "south", "east", "west"], N, p=[0.4, 0.3, 0.2, 0.1]),
        "plan": rng.choice(["basic", "plus", "pro"], N, p=[0.5, 0.35, 0.15]),
        "age": rng.integers(18, 80, N).astype(float),
        "income": rng.lognormal(10.3, 0.5, N).round(2),
        "visits_30d": rng.poisson(6, N).astype(float),
        "tickets_90d": rng.poisson(1.2, N).astype(float),
        "got_coupon": rng.choice(["yes", "no"], N),
    })
    cust.loc[rng.random(N) < 0.04, "age"] = np.nan
    tiers = []
    for cid in range(N):
        start = pd.Timestamp("2025-01-01")
        for tier in rng.choice(["bronze", "silver", "gold"], rng.integers(1, 4)):
            tiers.append({"cid": cid, "valid_from": start, "tier": tier})
            start = start + pd.Timedelta(days=int(rng.integers(60, 300)))
    tiers = pd.DataFrame(tiers)
    return cust, tiers, rng


def make_prepared(raw):
    """The training table from a Prepare recipe: the tier *as of each snapshot* and calculated
    columns, run in DuckDB like Prepare does. Outcomes are then simulated from what was known."""
    cust, tiers, rng = raw
    con = duckdb.connect()
    con.register("customers", cust)
    con.register("tiers", tiers)
    steps = [
        {"join": {"asset": "tiers", "how": "left", "on": {"customer_id": "cid"},
                  "as_of": {"snapshot_date": "valid_from"}}},
        {"derive": {"columns": {"visits_per_ticket": "visits_30d / (tickets_90d + 1)",
                                "income_k": "round(income / 1000, 1)"}}},
    ]
    sql = compile_steps(steps, source_sql="SELECT * FROM customers").sql
    # A join has no row order (DuckDB runs it in parallel); outcomes below are drawn by position, so fix it.
    df = con.execute(sql).df().sort_values("customer_id", kind="stable").reset_index(drop=True)
    assert len(df) == N and "tier" in df.columns and "valid_from" not in df.columns  # point-in-time join
    # Outcomes that depend on what was known at the snapshot.
    tier_w = df["tier"].map({"bronze": 0.6, "silver": 0.0, "gold": -0.8}).fillna(0.3)
    logit = -0.3 + 0.35 * df["tickets_90d"] - 0.15 * df["visits_30d"] + tier_w + (df["plan"] == "basic") * 0.5
    df["churned"] = np.where(rng.random(N) < 1 / (1 + np.exp(-logit)), "yes", "no")
    df["value_12m"] = (df["income"] * 0.02 + df["visits_30d"] * 40 + (df["plan"] == "pro") * 600
                       + rng.normal(0, 120, N)).clip(5).round(2)
    score = np.stack([
        0.02 * df["age"].fillna(45), df["income"] / 30000, df["visits_30d"] / 4, (df["plan"] == "pro") * 1.5,
    ], axis=1) + rng.gumbel(0, 0.6, (N, 4))
    df["next_product"] = np.array(PRODUCTS)[score.argmax(axis=1)]
    coupon = df["got_coupon"] == "yes"
    base = 1 / (1 + np.exp(-(-1.0 + 0.1 * df["visits_30d"] - 0.5)))
    lift = np.where(df["plan"] == "basic", 0.25, 0.0)  # the coupon only moves basic-plan customers
    df["converted"] = np.where(rng.random(N) < np.clip(base + coupon * lift, 0, 1), "yes", "no")
    return df


def _art(res):
    return {"pipeline": res["pipeline"], "spec": res["spec"], "task": res["task"], "classes": res["classes"],
            "extra": res.get("extra") or {}, "runtime": {}}


def _features(df, *drop):
    return df.drop(columns=["customer_id", "churned", "value_12m", "next_product", "converted", *drop])


def _beats_baseline(head):
    lower = head["metric"] in service._LOWER_BETTER
    return head["value"] < head["baseline"] if lower else head["value"] > head["baseline"]


def test_classification_churn(prepared):
    df = prepared.drop(columns=["value_12m", "next_product", "converted"])
    res = training.train(df, "churned", None, {"validation": "out_of_time", "time_column": "snapshot_date"})
    assert res["task"] == "classify" and _beats_baseline(res["metrics"]["headline"])
    assert "customer_id" in {d["name"] for d in res["inspection"]["dropped"]}  # an id is never a feature
    ev = res["metrics"]["evaluation"]
    assert ev["grade"]["measure"] == "auc" and ev["grade"]["value"] == res["metrics"]["auc"]
    assert ev["roc"] and ev["pr"] and len(ev["gains"]) == 10 and ev["calibration_curve"] and ev["confusion"]["matrix"]
    art = _art(res)
    one = service._predict_sync(art, _features(prepared).head(1), explain=True)[0]
    assert one["prediction"] in ("yes", "no") and abs(sum(one["probabilities"].values()) - 1) < 1e-3
    assert one.get("reasons") and all("text" in r for r in one["reasons"])
    batch = service._predict_sync(art, _features(prepared), explain=False)
    assert len(batch) == N
    _, sig = onnx_export.package(art, _features(prepared).sample(500, random_state=1), "Churn", 1)
    assert sig["parity"]["passed"]


@pytest.mark.parametrize("algorithm", ["gbm", "linear"])
def test_a_request_may_leave_inputs_out(prepared, algorithm):
    """Apps send what they know: a missing category or number input is treated as unknown."""
    df = prepared.drop(columns=["value_12m", "next_product", "converted"])
    res = training.train(df, "churned", None, {"algorithm": algorithm})
    rows = _features(prepared).head(4).drop(columns=["tier", "plan", "income"])
    out = service._predict_sync(_art(res), rows, explain=True)
    assert len(out) == 4 and all(o["prediction"] in ("yes", "no") for o in out)


def test_regression_customer_value(prepared):
    df = prepared.drop(columns=["churned", "next_product", "converted"])
    res = training.train(df, "value_12m", None, {})
    assert res["task"] == "predict_number" and _beats_baseline(res["metrics"]["headline"])
    ev = res["metrics"]["evaluation"]
    assert ev["grade"]["measure"] == "skill" and ev["scatter"] and ev["residuals"]["counts"] and ev["deciles"]
    art = _art(res)
    one = service._predict_sync(art, _features(prepared).head(3), explain=True)
    assert all(o["lower"] <= o["prediction"] <= o["upper"] for o in one)  # an interval around each number
    _, sig = onnx_export.package(art, _features(prepared).sample(500, random_state=2), "Value", 1)
    assert sig["parity"]["passed"]


def test_next_best_offer_ranks_the_options(prepared):
    df = prepared.drop(columns=["churned", "value_12m", "converted"])
    res = training.train(df, "next_product", None, {"emphasis": "multiclass"})
    assert res["task"] == "classify" and len(res["classes"]) == 4 and _beats_baseline(res["metrics"]["headline"])
    ev = res["metrics"]["evaluation"]
    assert ev["grade"]["measure"] == "lift_over_chance" and len(ev["confusion"]["labels"]) == 4 and "roc" not in ev
    out = service._predict_sync(_art(res), _features(prepared).head(5), explain=False)
    for o in out:
        assert [t["value"] for t in o["top"]][0] == o["prediction"] and len(o["top"]) == 3
        assert o["top"][0]["probability"] >= o["top"][1]["probability"] >= o["top"][2]["probability"]


def test_segmentation_groups_customers(prepared):
    feats = _features(prepared, "snapshot_date")
    res = unsupervised.train_segments(feats, None, {})
    art = _art(res)
    out = unsupervised.predict(art, feats.head(200))
    assert len({o["prediction"] for o in out}) >= 2 and res["metrics"]["headline"]["value"] is not None


def test_unusual_records_are_flagged_with_reasons(prepared):
    feats = _features(prepared, "snapshot_date").copy()
    odd = feats.head(5).copy()
    odd["income"] = 9_000_000.0
    odd["visits_30d"] = 400.0
    res = unsupervised.train_anomalies(feats, None, {})
    out = unsupervised.predict(_art(res), pd.concat([odd, feats.iloc[100:300]]))
    assert all(o["prediction"] == "unusual" and o["reasons"] for o in out[:5])
    assert sum(o["prediction"] == "unusual" for o in out[5:]) < 0.2 * 200


def test_uplift_finds_who_the_coupon_moves(prepared):
    df = prepared.drop(columns=["churned", "value_12m", "next_product"])
    res = uplift.train_uplift(df, "converted", "got_coupon", None, {})
    preds = uplift.predict_uplift(_art(res), df.drop(columns=["converted"]))
    lift = pd.Series([p["prediction"] for p in preds], index=df.index)
    # The coupon moves basic-plan customers by +25 points and nobody else: the model sees that size.
    assert 0.12 < lift[df["plan"] == "basic"].mean() < 0.4 and abs(lift[df["plan"] != "basic"].mean()) < 0.08
    m = res["metrics"]
    assert m["headline"]["metric"] == "top_uplift_gain" and m["headline"]["value"] > 5 and m["qini"] > 0
    from types import SimpleNamespace

    from src.modules.mlops import promotion

    v = SimpleNamespace(id=1, version=1, status="ready", stage="draft", metrics=m, training_rows=len(df), profile={})
    assert promotion.review(SimpleNamespace(id=2, task="uplift", settings={}), v, None)["verdict"] == "ready"


def _sales(series, freq, n, season):
    rng = np.random.default_rng(3)
    t = pd.date_range("2023-01-02", periods=n, freq=freq)
    rows = []
    for i, keys in enumerate(series):
        level, amp, trend = rng.uniform(40, 300), rng.uniform(0.1, 0.4), rng.uniform(0, 0.3)
        y = rng.poisson(np.maximum(level * (1 + amp * np.sin(2 * np.pi * np.arange(n) / season + i)) + trend * np.arange(n), 1))
        rows += [{**keys, "sold_at": d + pd.Timedelta(hours=9), "units": float(v)} for d, v in zip(t, y)]
    return pd.DataFrame(rows)


def test_forecast_one_series():
    df = _sales([{}], "MS", 48, 12)
    spec = forecasting.clean_spec({"sql": "x", "time_col": "sold_at", "value_col": "units", "periods": 6})
    out = forecasting.fit(df, spec)
    assert len(out["forecast"]) == 6 and out["metrics"]["beats_naive"] is not None
    ev = out["metrics"]["evaluation"]
    assert ev["grade"]["level"] in ("excellent", "good", "fair", "weak") and ev["backtest"]
    assert {"fold", "date", "actual", "predicted"} <= set(ev["backtest"][0])


def test_forecast_per_brand_and_category():
    series = [{"brand": b, "category": c} for b in ("Acme", "Bolt", "Core") for c in ("Snacks", "Drinks", "Home")]
    df = _sales(series, "W-MON", 156, 52)
    spec = forecasting.clean_spec({"sql": "x", "time_col": "sold_at", "value_col": "units", "periods": 8,
                                   "series_cols": ["brand", "category"]})
    out = forecasting.fit(df, spec)
    m = out["metrics"]
    assert m["series_count"] == 9 and m["grain"] == "W" and m["horizon"] == 8 and m["selection_windows"] == 3
    assert m["evaluation"]["grade"]["measure"] == "accuracy_pct"
    assert set(m["candidates_wmape"]) == {"model", "seasonal_naive", "seasonal_average", "model_and_seasonal", "blend_all"}
    rows = pd.DataFrame(out["forecast"])
    assert set(rows.columns) >= {"brand", "category", "date", "forecast", "lower", "upper"}
    assert (rows["lower"] <= rows["forecast"]).all() and (rows["forecast"] <= rows["upper"]).all()
    totals = rows.groupby("date")["forecast"].sum().round(3).tolist()
    assert totals == [round(t["forecast"], 3) for t in out["total"]]  # parts add up to the whole
    # Promotion uses the same judgment for many series: better than seasonal naive or blocked.
    from types import SimpleNamespace

    from src.modules.mlops import promotion

    v = SimpleNamespace(id=1, version=1, status="ready", stage="draft", metrics=out["metrics"], training_rows=len(df),
                        profile={})
    verdict = promotion.review(SimpleNamespace(id=2, task="forecast", settings={}), v, None)["verdict"]
    assert verdict == ("ready" if m["wmape"] < m["naive_wmape"] else "blocked")


def test_many_skus_daily_beat_the_seasonal_baseline():
    df = _sales([{"sku": f"SKU-{i:03d}"} for i in range(120)], "D", 400, 7)
    spec = forecasting.clean_spec({"sql": "x", "time_col": "sold_at", "value_col": "units", "periods": 14,
                                   "series_cols": ["sku"]})
    m = forecasting.fit(df, spec)["metrics"]
    assert m["grain"] == "D" and m["series_count"] == 120 and m["wmape"] < m["naive_wmape"]


def test_a_split_with_too_little_history_says_so():
    df = _sales([{"sku": "A"}, {"sku": "B"}], "MS", 10, 12)
    spec = forecasting.clean_spec({"sql": "x", "time_col": "sold_at", "value_col": "units", "periods": 12,
                                   "series_cols": ["sku"]})
    with pytest.raises(forecasting.ForecastError, match="enough history"):
        forecasting.fit(df, spec)


def test_segments_are_assigned_exactly_as_kmeans_would(prepared):
    feats = _features(prepared, "snapshot_date")
    res = unsupervised.train_segments(feats, None, {})
    X = unsupervised._encodable(training.prepare_frame(feats, res["spec"]))
    assert (unsupervised.nearest_segment(res["pipeline"], X) == res["pipeline"].predict(X)).all()


def _promo_sales(n_weeks=160, horizon=8, seed=6):
    """Weekly sales per store where planned promotions lift sales by half; the promotion plan for
    the coming weeks is known (rows after the last actual, sales empty)."""
    rng = np.random.default_rng(seed)
    t = pd.date_range("2023-01-02", periods=n_weeks + horizon, freq="W-MON")
    rows = []
    for store in ("North", "South", "East", "West"):
        level = rng.uniform(80, 200)
        promo = (rng.random(len(t)) < 0.25).astype(float)
        y = rng.poisson(level * (1 + 0.15 * np.sin(2 * np.pi * np.arange(len(t)) / 52)) * (1 + 0.5 * promo))
        for i, d in enumerate(t):
            rows.append({"store": store, "week": d, "promo": promo[i], "units": float(y[i]) if i < n_weeks else None})
    return pd.DataFrame(rows)


def test_known_future_promotions_are_used():
    df = _promo_sales()
    spec = {"sql": "x", "time_col": "week", "value_col": "units", "periods": 8, "series_cols": ["store"]}
    with_promo = forecasting.fit(df, forecasting.clean_spec({**spec, "exog_cols": ["promo"]}))
    without = forecasting.fit(df.drop(columns=["promo"]), forecasting.clean_spec(spec))
    assert with_promo["metrics"]["known_inputs"] == ["promo"]
    assert with_promo["metrics"]["candidates_wmape"]["model"] < without["metrics"]["candidates_wmape"]["model"]
    # Planned promotion weeks are forecast higher than the store's other weeks.
    future = df[df["units"].isna()][["store", "week", "promo"]].assign(date=lambda d: d.week.dt.date.astype(str))
    rows = pd.DataFrame(with_promo["forecast"]).merge(future, left_on=["store", "date"], right_on=["store", "date"])
    lift = rows.groupby("promo")["forecast"].mean()
    if {0.0, 1.0} <= set(lift.index):
        assert lift[1.0] > lift[0.0] * 1.2


def test_holidays_and_a_brand_new_store():
    df = _promo_sales().drop(columns=["promo"])
    df = df[df["units"].notna()]
    new = df[df.store == "North"].tail(5).assign(store="Downtown")  # opened five weeks ago
    df = pd.concat([df, new])
    out = forecasting.fit(df, forecasting.clean_spec({"sql": "x", "time_col": "week", "value_col": "units",
                                                      "periods": 6, "series_cols": ["store"], "holiday_country": "US"}))
    assert out["metrics"]["holidays"] == "US"
    rows = pd.DataFrame(out["forecast"])
    downtown = rows[rows["store"] == "Downtown"]["forecast"]
    north = rows[rows["store"] == "North"]["forecast"]
    assert len(downtown) == 6 and downtown.between(0.3 * north.mean(), 3 * north.mean()).all()  # sensible, not wild


def test_a_reallocation_scenario_shows_its_effect():
    """Trade spend: less promotion in one store's coming weeks lowers its forecast, and only its."""
    from src.modules.mlops import multi_forecast as MF

    df = _promo_sales()
    spec = forecasting.clean_spec({"sql": "x", "time_col": "week", "value_col": "units", "periods": 8,
                                   "series_cols": ["store"], "exog_cols": ["promo"]})
    changed = MF.apply_scenario(df, spec, [{"column": "promo", "series": "North", "set": 0}])
    assert (changed[changed.units.notna()].promo == df[df.units.notna()].promo).all()  # history untouched
    out = MF.compare_scenario(forecasting.fit(df, spec), forecasting.fit(changed, spec))
    north = next(x for x in out["series"] if x["series"] == "North")
    others = [x for x in out["series"] if x["series"] != "North"]
    if df[(df.store == "North") & df.units.isna()].promo.sum() > 0:  # North had promotions planned
        assert north["difference"] < 0 and abs(north["difference"]) > max(abs(o["difference"]) for o in others)
    import pytest as _pt
    with _pt.raises(MF.MultiForecastError, match="known inputs"):
        MF.apply_scenario(df, spec, [{"column": "units", "multiply": 2}])
