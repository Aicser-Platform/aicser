"""Analyze picks its depth from the question's meaning: drivers, forecast, actions, or plain."""

import pytest

from src.modules.ai.utils import analysis_focus as F
from src.modules.ai.decisions import service as S


def test_one_need_runs_its_engine_and_several_run_together():
    assert F.focus_for(frozenset()) is None
    assert F.focus_for(frozenset({"needs_drivers"})) == "diagnostic"
    assert F.focus_for(frozenset({"needs_forecast"})) == "predictive"
    assert F.focus_for(frozenset({"needs_actions"})) == "prescriptive"
    assert F.focus_for(frozenset({"needs_drivers", "needs_actions"})) == "decision_intelligence"


def _outcome(answers, mode="primary"):
    return S.DecisionOutcome(question_set="decision_engines", mode=mode, backend="test",
                             answers=answers, thresholds={k: 0.9 for k in answers},
                             surface_thresholds={k: 0.5 for k in answers})


@pytest.mark.asyncio
async def test_only_confident_needs_count(monkeypatch):
    monkeypatch.setattr(S, "mode_for", lambda name: "primary")
    out = _outcome({"needs_drivers": {"value": True, "confidence": 0.96},
                    "needs_forecast": {"value": True, "confidence": 0.57},
                    "needs_actions": {"value": True, "confidence": 0.87}})

    async def ask(*a, **k):
        return out
    monkeypatch.setattr(S, "ask_decisions", ask)
    assert await F.focus_by_meaning("ហេតុអ្វីបានជាការលក់ធ្លាក់ចុះ?", "src") == "diagnostic"


@pytest.mark.asyncio
async def test_plain_answer_when_off_unsure_or_no_data(monkeypatch):
    calls = []

    async def ask(*a, **k):
        calls.append(1)
        return _outcome({"needs_drivers": {"value": False, "confidence": 0.99}})
    monkeypatch.setattr(S, "ask_decisions", ask)
    monkeypatch.setattr(S, "mode_for", lambda name: "shadow")
    assert await F.focus_by_meaning("why did sales drop?", "src") is None and not calls
    monkeypatch.setattr(S, "mode_for", lambda name: "primary")
    assert await F.focus_by_meaning("total sales", "src") is None
    assert await F.focus_by_meaning("why?", None) is None
