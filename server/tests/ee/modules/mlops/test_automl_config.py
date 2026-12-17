"""Goal-aware AutoML settings and training overrides."""

import numpy as np
import pandas as pd

from ee.modules.mlops import training as T
from ee.modules.mlops.automl_config import normalize_automl
from ee.modules.mlops import unsupervised as U


def test_risk_goal_defaults_emphasis():
    cfg = normalize_automl(None, "risk_fraud")
    assert cfg.get("emphasis") == "rare_positive"


def test_forced_linear_algorithm():
    df = pd.DataFrame({"x": np.linspace(0, 10, 200), "y": np.linspace(0, 10, 200) + np.random.default_rng(1).normal(0, 0.5, 200)})
    r = T.train(df, "y", automl={"algorithm": "linear", "validation": "random_holdout"})
    assert r["metrics"]["algorithm"] == "linear"


def test_fixed_segment_count():
    rng = np.random.default_rng(4)
    df = pd.DataFrame({"a": rng.normal(0, 1, 400), "b": rng.normal(0, 1, 400)})
    r = U.train_segments(df, automl={"segment_k": 4})
    assert r["metrics"]["k"] == 4


def test_labels_are_cleaned_and_cleared():
    from ee.modules.mlops.automl_config import set_labels

    s = set_labels({"goal_key": "who_will"}, {"target": "  Bad loan ", "values": {"True": "Bad loan", "False": " ", "x": None}, "other": 1})
    assert s == {"goal_key": "who_will", "labels": {"target": "Bad loan", "values": {"True": "Bad loan"}}}
    assert set_labels(s, {}) == {"goal_key": "who_will"}
    assert "labels" not in set_labels({}, {"target": "", "values": "nope"})


async def test_saving_a_forecast_keeps_its_schedule_and_names(monkeypatch):
    """The recipe is rebuilt on every save; the retrain schedule beside it used to be dropped."""
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from uuid import uuid4

    from ee.modules.mlops import router as R

    ops = {"retrain": "weekly", "auto_promote": False}
    m = SimpleNamespace(id=uuid4(), project_id=None, created_by=uuid4(), visibility="project", task="forecast", table_name="(saved query)",
                        target="sales", features=["day"], data_source_id="ds",
                        settings={"sql": "select day, sales from t", "time_col": "day", "value_col": "sales", "periods": 12,
                                  "goal_key": "forecast", "ops": ops, "labels": {"target": "Sales"}})
    monkeypatch.setattr(R, "_caller", AsyncMock(return_value=SimpleNamespace(user_id="u", organization_id="o")))
    monkeypatch.setattr(R, "_load", AsyncMock(return_value=m))
    monkeypatch.setattr(R, "require_permission", AsyncMock())
    monkeypatch.setattr(R, "_versions", AsyncMock(return_value=[]))
    monkeypatch.setattr(R, "_model_json", lambda *_: {})
    await R.update_model(str(m.id), R.ModelUpdate(periods=6), None, AsyncMock())
    assert m.settings["periods"] == 6 and m.settings["ops"] == ops and m.settings["labels"] == {"target": "Sales"}
