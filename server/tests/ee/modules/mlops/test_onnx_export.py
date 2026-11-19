"""ONNX export: the file runs in ONNX Runtime and agrees with the model (category splits, missing and
unseen values, dates, free text, log-scale numbers), or it isn't handed out at all."""

from __future__ import annotations

import io
import json
import zipfile

import numpy as np
import pandas as pd
import pytest

pytest.importorskip("skl2onnx")
pytest.importorskip("onnxruntime")

from src.modules.mlops import onnx_export as OX  # noqa: E402
from src.modules.mlops import training  # noqa: E402

WORDS = ["late", "delivery", "great", "service", "price", "high", "app", "crash", "login", "refund", "slow"]


@pytest.fixture(scope="module")
def data():
    rng = np.random.default_rng(7)
    n = 2500
    df = pd.DataFrame({
        "age": rng.integers(18, 80, n).astype(float), "income": rng.lognormal(10, 1, n).round(2),
        "region": rng.choice(["north", "south", "east", "west", None], n),
        "plan": rng.choice([f"p{i}" for i in range(25)] + [None], n),
        "signup": pd.Timestamp("2024-01-01") + pd.to_timedelta(rng.integers(0, 700, n), "D"),
        "comment": [" ".join(rng.choice(WORDS, rng.integers(3, 8))) + f" ref {i}" for i in range(n)],
    })
    df.loc[rng.random(n) < 0.05, "age"] = np.nan
    logit = (df.age.fillna(50) - 50) / 20 + (df.region == "north") * 1.2 - df.plan.isin(["p1", "p2"]) * 1.5 \
        + df.comment.str.contains("crash") * 1.0
    df["churn"] = np.where(rng.random(n) < 1 / (1 + np.exp(-logit)), "yes", "no")
    df["tier"] = np.select([logit > 1, logit > -0.5], ["gold", "silver"], "bronze")
    df["amount"] = (df.income * 0.01 + (df.region == "north") * 80 + rng.normal(0, 20, n)).clip(1)
    return df


def _art(df, target, algorithm):
    others = [c for c in ("churn", "tier", "amount") if c != target]
    res = training.train(df.drop(columns=others), target, None, {"algorithm": algorithm})
    art = {"pipeline": res["pipeline"], "spec": res["spec"], "task": res["task"], "classes": res["classes"],
           "extra": res.get("extra") or {}, "runtime": {"sklearn": "x"}}
    test = df.drop(columns=["churn", "tier", "amount"]).sample(800, random_state=3).copy()
    test.loc[test.index[:20], "region"] = "atlantis"  # never seen in training
    test.loc[test.index[20:40], "plan"] = None
    return art, test


@pytest.mark.parametrize("target, algorithm", [
    ("churn", "gbm"), ("churn", "linear"), ("tier", "gbm"), ("amount", "gbm"), ("amount", "linear")])
def test_every_prediction_model_exports_and_agrees(data, target, algorithm):
    art, test = _art(data, target, algorithm)
    blob, sig = OX.package(art, test, "Churn risk", 3)
    parity = sig["parity"]
    assert parity["passed"] and parity["ties"] == parity["disagreeing_rows"] <= 0.01 * parity["rows"]
    assert parity["max_difference"] < 1e-3
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        assert set(z.namelist()) == {"model.onnx", "signature.json", "README.md"}
        signature = json.loads(z.read("signature.json"))
        readme = z.read("README.md").decode()
    names = [i["name"] for i in signature["inputs"]]
    assert "signup__days" in names and "comment" in names and "Churn risk" in readme
    assert {i["type"] for i in signature["inputs"]} == {"double", "string"}


def test_category_splits_match_exactly_without_text(data):
    """Gradient boosting with categories is converted by Aicser itself (skl2onnx gets them wrong)."""
    art, test = _art(data.drop(columns=["comment"]), "churn", "gbm")
    parity = OX.check_parity(art, OX.convert(art), test)
    assert parity["max_difference"] < 1e-6 and parity["disagreeing_rows"] == 0


def test_a_disagreeing_file_is_never_handed_out(data, monkeypatch):
    art, test = _art(data, "churn", "linear")
    monkeypatch.setattr(OX, "check_parity", lambda *a: {"rows": 800, "disagreeing_rows": 300, "passed": False,
                                                         "measure": "probability", "max_difference": 0.4})
    with pytest.raises(OX.ExportError, match="disagreed with the model on 300 of 800"):
        OX.package(art, test, "m", 1)


def test_models_that_run_only_inside_aicser_say_so():
    with pytest.raises(OX.ExportError, match="Only prediction models"):
        OX.convert({"task": "segment", "spec": [], "pipeline": None})


def test_the_signature_spells_out_the_decision_rule(data):
    art, test = _art(data, "churn", "linear")
    art["extra"].update(decision_threshold=0.3, positive_class="yes")
    sig = OX.signature(art, "m", 1, {"rows": 1, "disagreeing_rows": 1, "ties": 1, "max_difference": 0.0,
                                     "measure": "probability"})
    assert sig["decision"] == {"positive_class": "yes", "threshold": 0.3, "note": sig["decision"]["note"]}
    text = OX.readme(sig)
    assert "probability ≥ 0.3" in text and "1 row(s) sat exactly on a split point" in text


def test_a_row_off_for_another_reason_is_not_a_tie(data):
    art, test = _art(data, "amount", "gbm")
    X = training.prepare_frame(test.head(1), art["spec"])
    truth = float(art["pipeline"].predict(X)[0])
    close = lambda a, b: abs(float(a) - float(b)) / max(1.0, abs(float(b))) <= OX.VALUE_REL_TOL  # noqa: E731
    assert OX._is_tie(art, X, np.array(truth), close)  # its own answer: trivially reachable
    assert not OX._is_tie(art, X, np.array(truth * 1.5 + 100), close)
