"""The standard evaluation block: curves, grades and checks read the same for every model of a kind."""

from __future__ import annotations

import numpy as np

from src.modules.mlops import evaluation as E


def _binary(n=2000, signal=2.0, seed=3):
    rng = np.random.default_rng(seed)
    y = rng.random(n) < 0.2
    score = 1 / (1 + np.exp(-(signal * (y - 0.5) * 2 + rng.normal(0, 1, n))))
    proba = np.c_[1 - score, score]
    pred = np.where(score >= 0.5, "yes", "no")
    return np.where(y, "yes", "no"), pred, proba


def test_binary_curves_are_well_formed():
    y, pred, proba = _binary()
    out = E.report("classify", {"auc": 0.93, "balanced_accuracy": 0.85, "test_rows": 2000}, y, pred, proba,
                   ["no", "yes"], "yes")
    assert {k: out["grade"][k] for k in ("level", "measure", "value")} == {"level": "excellent", "measure": "auc", "value": 0.93}
    assert out["roc"][0] == [0.0, 0.0] and out["roc"][-1] == [1.0, 1.0] and len(out["roc"]) <= 60
    assert all(a[0] <= b[0] for a, b in zip(out["pr"], out["pr"][1:]))  # recall rises along the curve
    g = out["gains"]
    assert len(g) == 10 and g[-1]["captured"] == 1.0 and g[0]["lift"] > 2  # the top 10% holds far more than 10%
    assert all(a["captured"] <= b["captured"] for a, b in zip(g, g[1:]))
    cal = out["calibration_curve"]
    assert sum(c["count"] for c in cal) == 2000 and cal[0]["predicted"] < cal[-1]["predicted"]
    m = out["confusion"]["matrix"]
    assert out["confusion"]["labels"] == ["no", "yes"] and sum(map(sum, m)) == 2000
    assert 0 < out["f1_positive"] <= 1 and out["log_loss"] > 0 and 0 < out["ks"] <= 1
    assert out["checks"] == []


def test_multiclass_grade_is_lift_over_chance():
    rng = np.random.default_rng(1)
    y = rng.choice(list("ABCD"), 400)
    pred = np.where(rng.random(400) < 0.6, y, rng.choice(list("ABCD"), 400))
    out = E.report("classify", {"balanced_accuracy": 0.6, "test_rows": 400}, y, pred, None, list("ABCD"), None)
    assert out["grade"]["measure"] == "lift_over_chance" and out["grade"]["level"] == "good"  # (0.6-0.25)/0.75 = 0.47
    assert len(out["confusion"]["matrix"]) == 4 and "roc" not in out and set(out["f1"]) == set("ABCD")


def test_regression_errors_and_pictures():
    rng = np.random.default_rng(2)
    y = rng.uniform(50, 150, 1000)
    p = y * 1.05 + rng.normal(0, 5, 1000)  # 5% too high on average
    out = E.report("predict_number", {"mae": 6.0, "baseline_mae": 25.0, "r2": 0.9, "test_rows": 1000}, y, p, None, None, None)
    assert {k: out["grade"][k] for k in ("level", "measure", "value")} == {"level": "excellent", "measure": "skill", "value": 0.76}
    assert out["bias"] > 0 and 0.03 < out["bias_pct"] < 0.07 and 0 < out["wape"] < 0.15
    assert len(out["scatter"]) == E.MAX_POINTS and sum(out["residuals"]["counts"]) == 1000
    assert len(out["deciles"]) == 10 and out["deciles"][0]["actual"] < out["deciles"][-1]["actual"]
    assert 0 < out["within_10pct"] <= 1


def test_checks_warn_about_small_tests_leakage_and_weak_number_models():
    small = E.report("classify", {"auc": 0.995, "balanced_accuracy": 0.99, "test_rows": 40},
                     *_binary(40, signal=6)[:3], ["no", "yes"], "yes")
    assert set(small["checks"]) == {"small_test", "too_good"}
    weak = E.report("predict_number", {"mae": 9.5, "baseline_mae": 10.0, "test_rows": 500},
                    np.arange(500.0), np.arange(500.0)[::-1], None, None, None)
    assert weak["grade"]["level"] == "weak" and weak["checks"] == ["near_average"]


def test_forecast_grades_follow_the_backtest():
    one = E.forecast({"accuracy_rating": "moderate", "accuracy_pct": 72, "cv_folds": 4, "persistence_only": True},
                     [{"fold": 0, "date": "2026-01", "actual": 1.0, "predicted": 1.1}])
    assert one["grade"] == {"level": "fair", "measure": "accuracy_pct", "value": 72}
    assert one["checks"] == ["persistence_only"] and len(one["backtest"]) == 1
    assert E.forecast_many(8.0, True)["grade"]["level"] == "excellent"
    capped = E.forecast_many(8.0, False)
    assert capped["grade"]["level"] == "fair" and capped["checks"] == ["persistence_only"]
    assert E.forecast_many(50.0, True)["grade"] == {"level": "weak", "measure": "accuracy_pct", "value": 50}


def test_the_grade_carries_a_bootstrap_range_and_gini():
    from sklearn.metrics import roc_auc_score

    y, pred, proba = _binary()
    auc = float(roc_auc_score(y == "yes", proba[:, 1]))
    out = E.report("classify", {"auc": auc, "balanced_accuracy": 0.8, "test_rows": 2000}, y, pred, proba, ["no", "yes"], "yes")
    lo, hi = out["grade"]["interval"]
    assert lo < auc < hi and hi - lo < 0.1 and out["gini"] == round(2 * auc - 1, 4)
    rng = np.random.default_rng(4)
    yv = rng.uniform(0, 100, 600)
    pv = yv + rng.normal(0, 10, 600)
    num = E.report("predict_number", {"mae": 8.0, "baseline_mae": 25.0, "test_rows": 600}, yv, pv, None, None, None,
                   baseline=float(yv.mean()))
    lo, hi = num["grade"]["interval"]
    assert lo < num["grade"]["value"] < hi


def test_a_range_across_grades_is_said_and_reaches_the_card():
    from src.modules.mlops.card import _limitations

    y, pred, proba = _binary(120, signal=0.9, seed=5)
    out = E.report("classify", {"auc": 0.8, "balanced_accuracy": 0.7, "test_rows": 120}, y, pred, proba, ["no", "yes"], "yes")
    assert out["grade"].get("range_spans") and "small_test" not in out["checks"]
    lim = _limitations({"task": "classify"}, {"metrics": {"evaluation": {**out, "checks": ["too_good"]}}, "training_rows": 5000})
    assert any("leakage" in x for x in lim) and any("90% range" in x for x in lim)


def _history(values, start="2026-01-05"):
    import pandas as pd

    return [{"date": d.date().isoformat(), "value": float(v)}
            for d, v in zip(pd.date_range(start, periods=len(values), freq="W-MON"), values)]


def _backtest(history, predict, folds=4, h=4):
    n = len(history)
    out = []
    for f in range(folds):
        o = n - h * (folds - f)
        for j in range(h):
            out.append({"fold": f, "date": history[o + j]["date"], "actual": history[o + j]["value"],
                        "predicted": float(predict(o, j))})
    return out


def test_a_forecast_at_the_noise_floor_is_told_apart_from_one_that_misses_a_pattern():
    rng = np.random.default_rng(3)
    noise = 100 + rng.normal(0, 15, 80)
    hist = _history(noise)
    flat = _backtest(hist, lambda o, j: noise[o - 13:o].mean())
    out = E.forecast({"period_accuracy_pct": 88, "accuracy_basis": "horizon_total", "cv_folds": 4}, flat, hist)
    assert out["grade"]["level"] == "good" and out["grade"]["value"] == 88  # graded per period, not on the total
    assert "noise_floor" in out["checks"] and out["noise_p"] > 0.05 and out["recent_average"]["skill_pct"] < 5
    # A clear 4-week cycle the line ignores: not noise, so no excuse; the grade is capped.
    cycle = 100 + 30 * np.sin(np.arange(80) * np.pi / 2) + rng.normal(0, 3, 80)
    hist2 = _history(cycle)
    flat2 = _backtest(hist2, lambda o, j: cycle[o - 13:o].mean())
    out2 = E.forecast({"period_accuracy_pct": 85, "cv_folds": 4}, flat2, hist2)
    assert "no_skill_vs_average" in out2["checks"] and out2["grade"]["level"] == "fair" and out2["noise_p"] < 0.05
    # Following the cycle beats the average: no flag.
    good = _backtest(hist2, lambda o, j: 100 + 30 * np.sin((o + j) * np.pi / 2))
    out3 = E.forecast({"period_accuracy_pct": 97, "cv_folds": 4}, good, hist2)
    assert out3["grade"]["level"] == "excellent" and out3["recent_average"]["skill_pct"] > 50 and out3["checks"] == []
