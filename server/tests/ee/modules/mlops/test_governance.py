"""Regulated organisations: a governance profile restricts model families, keeps protected
attributes out of the inputs but in the fairness tests, holds declared monotone directions,
requires independent validation by someone else, and its blocks can't be waived."""

from __future__ import annotations

import uuid
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from src.modules.mlops import card as C
from src.modules.mlops import governance as G
from src.modules.mlops import training


def _credit(n=4000, seed=2):
    rng = np.random.default_rng(seed)
    df = pd.DataFrame({"debt_ratio": rng.uniform(0, 1.2, n), "income": rng.lognormal(10.5, 0.4, n),
                       "years_employed": rng.integers(0, 30, n).astype(float),
                       "gender": rng.choice(["f", "m"], n), "region": rng.choice(["a", "b", "c"], n)})
    logit = -1.5 + 3.0 * df.debt_ratio - 0.04 * df.years_employed - (df.income - 36000) / 40000
    df["default"] = np.where(rng.random(n) < 1 / (1 + np.exp(-logit)), "yes", "no")
    return df


def test_presets_and_overrides():
    p = G.resolve({"profile": "banking_credit", "disparate_impact_min": 0.85})
    assert p["interpretable_only"] and p["separation_of_duties"] and p["disparate_impact_min"] == 0.85
    assert G.resolve(None)["profile"] == "general" and not G.resolve(None)["interpretable_only"]


def test_interpretable_only_protected_and_monotone():
    profile = G.resolve({"profile": "banking_credit", "protected_attributes": ["gender"], "monotone": {"debt_ratio": 1}})
    automl = {"goal": "risk_fraud", **G.training_options(profile)}
    res = training.train(_credit(), "default", None, automl)
    m = res["metrics"]
    assert {b["algorithm"] for b in m["leaderboard"]} <= {"scorecard", "linear", "gbm", "ensemble"}
    assert "gender" not in [f["name"] for f in res["spec"]]
    assert {"name": "gender", "reason": "protected"} in res["inspection"]["dropped"]
    groups = [r for r in m["fairness"] if r["slice"] == "gender"]
    assert len(groups) == 2 and all("adverse_impact_ratio" in r and "positive_rate" in r for r in groups)
    # Held to the declared direction: risk never falls as debt rises (when boosting was chosen).
    if res["metrics"]["algorithm"] == "gbm":
        grid = pd.DataFrame({"debt_ratio": np.linspace(0, 1.2, 25), "income": 36000.0, "years_employed": 5.0,
                             "region": "a"})
        X = training.prepare_frame(grid, res["spec"])
        p = res["pipeline"].predict_proba(X)[:, list(res["pipeline"].classes_).index("yes")]
        assert np.all(np.diff(p) >= -1e-9)


def _version(validation=None, fairness=None):
    return SimpleNamespace(id=uuid.uuid4(), version=1, status="ready", metrics={"fairness": fairness or []},
                           profile={"validation": validation} if validation else {})


def test_separation_of_duties_and_adverse_impact():
    builder, validator, approver = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    model = SimpleNamespace(created_by=builder)
    p = G.resolve({"profile": "banking_credit"})
    assert any("independent validation" in b for b in G.review_checks(p, model, _version(), approver)["blocking"])
    ok = {"outcome": "approved", "by": validator, "at": "2026-11-01T00:00:00+00:00"}
    assert not G.review_checks(p, model, _version(ok), approver)["blocking"]
    assert any("built the model" in b for b in G.review_checks(p, model, _version(ok), builder)["blocking"])
    assert any("different people" in b for b in G.review_checks(p, model, _version(ok), validator)["blocking"])
    unfair = [{"slice": "gender", "value": "f", "adverse_impact_ratio": 0.7}]
    assert any("adverse-impact" in b for b in G.review_checks(p, model, _version(ok, unfair), approver)["blocking"])


@pytest.mark.asyncio
async def test_a_governance_block_cannot_be_waived(monkeypatch):
    from fastapi import HTTPException

    from src.modules.mlops import router as R

    m = SimpleNamespace(id=uuid.uuid4(), task="classify", settings={}, production_version_id=None, project_id=None,
                        organization_id=None, created_by=uuid.uuid4())
    v = SimpleNamespace(id=uuid.uuid4(), model_id=m.id, version=2, status="ready", stage="draft", training_rows=5000,
                        metrics={"headline": {"metric": "auc", "value": 0.8, "baseline": 0.5}, "validation": {"method": "out_of_time"}},
                        profile={"inspection": {}})

    class DB:
        async def get(self, model, key):
            return v if key == v.id else None

        async def commit(self):
            pass

    async def caller(*a, **k):
        return SimpleNamespace(user_id=str(uuid.uuid4()), organization_id=None)

    async def load(*a):
        return m

    async def allowed(*a, **k):
        return None

    async def profile(org):
        return G.resolve({"profile": "banking_credit"})

    monkeypatch.setattr(R, "_caller", caller)
    monkeypatch.setattr(R, "_load", load)
    monkeypatch.setattr(R, "require_permission", allowed)
    monkeypatch.setattr(G, "get_profile", profile)
    with pytest.raises(HTTPException) as err:
        await R.promote(str(m.id), str(v.id), R.PromoteIn(accept_risks=True, reason="ship it"), current_token={}, db=DB())
    assert err.value.status_code == 409 and err.value.detail["error"] == "governance_blocked"


def test_the_card_documents_validation_and_fairness():
    card = C.build_card({"name": "Credit", "task": "classify", "latest": {"version": 1, "metrics": {}}},
                        [{"version": 1, "validation": {"outcome": "approved", "by": "v1", "at": "2026-11-01T00:00:00+00:00",
                                                       "findings": "Stable on out-of-time data."}}],
                        G.resolve({"profile": "banking_credit"}))
    text = C.card_markdown(card)
    assert "## Validation and governance" in text and "banking_credit" in text and "Revalidation due: 2027-11-01" in text
