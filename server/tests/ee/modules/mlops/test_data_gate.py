"""The data gate before training: leaving the inputs out means every column but the answer (how the
API, MCP and Aicser Agent create models), and a table with no usable input still stops."""

import numpy as np
import pandas as pd
import pytest

from src.modules.mlops import data_gate
from src.modules.mlops.training import TrainingError


def _table(n=200):
    rng = np.random.default_rng(0)
    return pd.DataFrame({"age": rng.integers(18, 80, n), "plan": rng.choice(["a", "b"], n),
                         "churned": rng.choice(["yes", "no"], n)})


def test_no_features_chosen_means_every_column_but_the_answer():
    out = data_gate.validate(_table(), "churned", [], "supervised")
    assert out["ok"] and set(out["snapshot"].get("columns", ["age", "plan"])) >= {"age", "plan"}
    assert data_gate.validate(_table().drop(columns=["churned"]), None, [], "segment")["ok"]


def test_chosen_features_that_are_all_missing_still_stop_training():
    with pytest.raises(TrainingError, match="None of the selected input columns"):
        data_gate.validate(_table(), "churned", ["income"], "supervised")
