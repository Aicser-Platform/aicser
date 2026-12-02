"""Weighted classifiers report honest probabilities: calibrated when that improves the Brier score,
with the decision rule moved so decisions stay as good as before."""

import numpy as np
import pandas as pd
import pytest

from src.modules.mlops import calibration, onnx_export, service, training


def _rare(n=6000, rate_shift=-2.6, classes=None, seed=5):
    rng = np.random.default_rng(seed)
    df = pd.DataFrame({"a": rng.normal(size=n), "b": rng.normal(size=n), "c": rng.choice(["x", "y", "z"], n)})
    if classes:
        score = np.stack([df.a * w for w in (1.0, -1.0, 0.5)], axis=1) + np.array([0.0, -1.2, -2.2]) + rng.gumbel(size=(n, 3))
        df["label"] = np.array(classes)[score.argmax(axis=1)]
    else:
        logit = rate_shift + 1.4 * df.a - 0.8 * df.b + (df.c == "x") * 0.7
        df["label"] = np.where(rng.random(n) < 1 / (1 + np.exp(-logit)), "fraud", "ok")
    return df


def test_rare_outcome_probabilities_match_how_often_it_happens():
    df = _rare()
    res = training.train(df, "label", None, {"algorithm": "gbm"})
    cal = res["metrics"]["calibration"]
    assert cal["applied"] and cal["brier_after"] < cal["brier_before"]
    art = {"pipeline": res["pipeline"], "spec": res["spec"], "task": "classify", "classes": res["classes"],
           "extra": res["extra"]}
    holdout = _rare(seed=9).drop(columns=["label"])
    truth = _rare(seed=9)["label"] == "fraud"
    p = np.array([o["probabilities"]["fraud"] for o in service._predict_sync(art, holdout, explain=False)])
    assert abs(p.mean() - truth.mean()) < 0.02  # calibrated: the average probability is the real rate
    # The decision point moved to the base rate, so it still finds most of the rare cases.
    assert 0.03 < res["extra"]["decision_threshold"] < 0.2
    assert res["metrics"]["headline"]["metric"] == "balanced_accuracy" and res["metrics"]["headline"]["value"] > 0.7


def test_raw_weighted_probabilities_were_inflated():
    from src.modules.mlops.training import _make, prepare_frame

    df = _rare()
    spec = training.inspect(df, "label")["features"]
    X, y = prepare_frame(df, spec), df["label"].to_numpy()
    raw = _make("gbm", "classify", X, True, [], False).fit(X, y)
    assert raw.predict_proba(X)[:, list(raw.classes_).index("fraud")].mean() > 2 * (y == "fraud").mean()


def test_many_classes_answer_with_the_most_likely_one():
    df = _rare(classes=["Savings", "Card", "Loan"])
    res = training.train(df, "label", None, {"algorithm": "gbm"})
    assert not res["extra"].get("class_priors")  # the answer is the most likely class
    art = {"pipeline": res["pipeline"], "spec": res["spec"], "task": "classify", "classes": res["classes"], "extra": res["extra"]}
    out = service._predict_sync(art, df.drop(columns=["label"]).head(50), explain=False)
    assert all(o["prediction"] == o["top"][0]["value"] for o in out)
    proba = np.array([[0.5, 0.3, 0.2]])
    assert calibration.decide(proba, ["Savings", "Card", "Loan"], {"class_priors": {"Savings": 0.7, "Card": 0.2, "Loan": 0.1}})[0] == 2


def test_a_calibrated_model_exports_faithfully():
    """Both sigmoid and isotonic calibration convert exactly (Aicser's own converter: isotonic as
    exact piecewise-linear interpolation), so a calibrated model is as portable as any other."""
    from src.modules.mlops import calibration as cal

    df = _rare(n=3000)
    for isotonic_rows in (cal.ISOTONIC_MIN_ROWS, 10 ** 9):
        keep = cal.ISOTONIC_MIN_ROWS
        cal.ISOTONIC_MIN_ROWS = isotonic_rows
        try:
            res = training.train(df, "label", None, {"algorithm": "gbm"})
        finally:
            cal.ISOTONIC_MIN_ROWS = keep
        art = {"pipeline": res["pipeline"], "spec": res["spec"], "task": "classify", "classes": res["classes"],
               "extra": res["extra"], "runtime": {}}
        _, sig = onnx_export.package(art, df.drop(columns=["label"]).head(500), "Fraud", 1)
        assert sig["parity"]["passed"] and sig["parity"]["disagreeing_rows"] == 0
