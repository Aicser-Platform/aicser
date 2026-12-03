"""Shapley reasons: they add up to the prediction minus the average, rank the inputs that matter,
and work for every model family."""

import numpy as np
import pandas as pd
import pytest

from src.modules.mlops import explain, service, training


def test_shares_add_up_to_the_difference_from_the_background():
    names = ["a", "b", "c"]
    f = lambda df: 2 * df["a"].astype(float) + df["b"].astype(float) * df["c"].astype(float)  # noqa: E731
    rows = pd.DataFrame({"a": [1.0, 3.0], "b": [2.0, -1.0], "c": [4.0, 5.0]})
    bg = pd.DataFrame({"a": [0.0], "b": [0.0], "c": [0.0]})
    phi = explain.shapley(lambda d: f(d).to_numpy(), rows, names, bg)
    assert np.allclose(phi.sum(axis=1), f(rows) - f(bg).iloc[0])
    # With a single zero background the exact values are known: a gets 2a, b·c splits evenly.
    assert np.allclose(phi[0], [2.0, 4.0, 4.0]) and np.allclose(phi[1], [6.0, -2.5, -2.5])


@pytest.mark.parametrize("algorithm", ["gbm", "linear", "forest", "neural", "knn"])
def test_reasons_name_the_inputs_that_drive_the_answer(algorithm):
    rng = np.random.default_rng(3)
    n = 2500
    df = pd.DataFrame({"tenure": rng.integers(1, 72, n).astype(float), "noise": rng.normal(size=n),
                       "plan": rng.choice(["basic", "pro"], n)})
    logit = 2.5 - 0.09 * df.tenure + (df.plan == "basic") * 1.2
    df["churned"] = np.where(rng.random(n) < 1 / (1 + np.exp(-logit)), "yes", "no")
    res = training.train(df, "churned", None, {"algorithm": algorithm})
    art = {"pipeline": res["pipeline"], "spec": res["spec"], "task": "classify", "classes": res["classes"],
           "extra": res["extra"]}
    rows = df.drop(columns=["churned"]).head(200)  # enough rows for a stable share
    out = service._predict_sync(art, rows, explain=True)
    firsts = [o["reasons"][0]["field"] for o in out if o.get("reasons")]
    assert firsts and np.mean([f in ("tenure", "plan") for f in firsts]) > 0.8  # noise is rarely the top reason


def test_predictions_name_their_cause():
    """Distributor stock-outs: some from a sell-out spike, some from a credit block. Each predicted
    stock-out names the cause behind it."""
    rng = np.random.default_rng(8)
    n = 4000
    df = pd.DataFrame({"sellout_vs_normal": rng.normal(1.0, 0.25, n), "forecast_error": rng.normal(0, 0.1, n),
                       "credit_blocked": rng.choice([0.0, 1.0], n, p=[0.9, 0.1]), "days_overdue": rng.integers(0, 30, n).astype(float)})
    logit = -3 + 4 * (df.sellout_vs_normal - 1.0) + 3.5 * df.credit_blocked + 0.03 * df.days_overdue
    df["stock_out"] = np.where(rng.random(n) < 1 / (1 + np.exp(-logit)), "yes", "no")
    groups = {"sell-out": ["sellout_vs_normal"], "forecast": ["forecast_error"], "credit": ["credit_blocked", "days_overdue"]}
    res = training.train(df, "stock_out", None, {"reason_groups": groups})
    art = {"pipeline": res["pipeline"], "spec": res["spec"], "task": "classify", "classes": res["classes"], "extra": res["extra"]}
    cases = pd.DataFrame([
        {"sellout_vs_normal": 1.9, "forecast_error": 0.0, "credit_blocked": 0.0, "days_overdue": 2.0},   # demand spike
        {"sellout_vs_normal": 1.0, "forecast_error": 0.0, "credit_blocked": 1.0, "days_overdue": 25.0},  # credit block
    ])
    out = service._predict_sync(art, cases, explain=True)
    assert [o["cause"] for o in out] == ["sell-out", "credit"]
    assert all(0 < o["cause_share"] <= 1 for o in out)
