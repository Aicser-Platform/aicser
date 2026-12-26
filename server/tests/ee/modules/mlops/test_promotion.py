"""Promotion review: the same judgment for people, Aicser Agent and auto-approval — and the gate that
keeps a worse model out of production unless a person accepts the risk and says why."""

from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from src.modules.mlops import promotion


def _model(task="classify", **ops):
    return SimpleNamespace(id=uuid.uuid4(), task=task, settings={"ops": ops} if ops else {},
                           production_version_id=None, project_id=None)


def _version(version=2, value=0.80, baseline=0.5, metric="balanced_accuracy", status="ready", rows=50_000,
             validation="out_of_time", warnings=(), **extra):
    metrics = {"headline": {"metric": metric, "value": value, "baseline": baseline},
               "validation": {"method": validation}, **extra}
    return SimpleNamespace(id=uuid.uuid4(), version=version, status=status, stage="draft", metrics=metrics,
                           training_rows=rows, profile={"data_gate_warnings": list(warnings), "inspection": {}})


def test_a_clearly_better_version_is_ready():
    m, champion = _model(), _version(version=1, value=0.70)
    r = promotion.review(m, _version(value=0.80), champion)
    assert r["verdict"] == "ready" and not r["blocking"]
    assert r["comparison"] == {"metric": "balanced_accuracy", "candidate": 0.80, "baseline": 0.5,
                               "production": 0.70, "production_version": 1, "verdict": "better"}


def test_no_better_than_the_baseline_is_blocked():
    r = promotion.review(_model(), _version(value=0.49), None)
    assert r["verdict"] == "blocked" and "no better than the simple baseline" in r["blocking"][0]
    # Lower-is-better metrics compare the other way.
    r = promotion.review(_model(task="predict_number"), _version(metric="mae", value=12.0, baseline=10.0), None)
    assert r["verdict"] == "blocked"
    r = promotion.review(_model(task="predict_number"), _version(metric="mae", value=8.0, baseline=10.0), None)
    assert r["verdict"] == "ready"


def test_worse_than_production_is_blocked_unless_the_model_allows_regressions():
    champion = _version(version=1, value=0.85)
    r = promotion.review(_model(), _version(value=0.80), champion)
    assert r["verdict"] == "blocked" and "worse than version 1 in production" in r["blocking"][0]
    allow = _model(promotion={"min_gain_pct": 0.01, "block_regression": False})
    assert promotion.review(allow, _version(value=0.80), champion)["verdict"] == "ready"


def test_a_tie_and_the_cards_limits_are_warnings_not_blocks():
    champion = _version(version=1, value=0.800)
    r = promotion.review(_model(), _version(value=0.802, rows=400, validation="random_holdout",
                                            warnings=["mostly_empty:region", "row_count_dropped"]), champion)
    assert r["verdict"] == "ready"
    text = " ".join(r["warnings"])
    assert "performs the same as version 1" in text and "400 rows" in text and "random sample" in text
    assert "Column region is mostly empty." in r["warnings"] and any("far fewer rows" in w for w in r["warnings"])


def test_forecasts_must_beat_last_season():
    r = promotion.review(_model(task="forecast"), _version(metric="wmape", value=0.2, baseline=None, beats_naive=False), None)
    assert r["verdict"] == "blocked" and "repeating the last season" in r["blocking"][0]


@pytest.mark.asyncio
async def test_the_promote_route_needs_a_reason_to_override_a_block(monkeypatch):
    from src.modules.mlops import router as R

    m = _model()
    candidate = _version(value=0.45)
    candidate.model_id = m.id

    class DB:
        async def get(self, model, key):
            return candidate if key == candidate.id else None

        async def commit(self):
            pass

    async def caller(*a, **k):
        return SimpleNamespace(user_id=str(uuid.uuid4()), organization_id="o1")

    async def load(db, model_id, c):
        return m

    async def allowed(*a, **k):
        return None

    async def versions(db, model_id):
        return [candidate]

    monkeypatch.setattr(R, "_caller", caller)
    monkeypatch.setattr(R, "_load", load)
    monkeypatch.setattr(R, "require_permission", allowed)
    monkeypatch.setattr(R, "_versions", versions)
    monkeypatch.setattr(R, "_model_json", lambda model, vs: {"production_version_id": str(model.production_version_id)})
    loads = {"ok": True}

    async def load_version(v):
        if not loads["ok"]:
            raise R.training.TrainingError("This model's file is missing on the server; retrain the model.")
        return {}

    monkeypatch.setattr(R.service, "load_version", load_version)
    from src.modules.mlops import governance

    async def general(org):
        return governance.resolve(None)

    monkeypatch.setattr(governance, "get_profile", general)

    with pytest.raises(HTTPException) as blocked:
        await R.promote(str(m.id), str(candidate.id), None, current_token={}, db=DB())
    assert blocked.value.status_code == 409 and blocked.value.detail["error"] == "promotion_blocked"
    with pytest.raises(HTTPException):  # accepting without a reason isn't enough
        await R.promote(str(m.id), str(candidate.id), R.PromoteIn(accept_risks=True, reason="  "),
                        current_token={}, db=DB())
    loads["ok"] = False  # a version whose file won't load never goes live
    with pytest.raises(HTTPException) as missing:
        await R.promote(str(m.id), str(candidate.id), R.PromoteIn(accept_risks=True, reason="Pilot for one branch"),
                        current_token={}, db=DB())
    assert missing.value.status_code == 409 and candidate.stage != "production"
    loads["ok"] = True
    await R.promote(str(m.id), str(candidate.id), R.PromoteIn(accept_risks=True, reason="Pilot for one branch"),
                    current_token={}, db=DB())
    assert candidate.stage == "production" and m.production_version_id == candidate.id
    assert candidate.profile["promotion"]["reason"] == "Pilot for one branch"
    assert "no better than the simple baseline" in candidate.profile["promotion"]["risks_accepted"][0]
