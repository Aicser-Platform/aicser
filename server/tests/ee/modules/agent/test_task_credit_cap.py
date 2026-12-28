"""One assistant task stops at the organization's spending limit and says what it did; tools count toward it."""

from types import SimpleNamespace

import pytest

from src.modules.agent import loop as L


def _run(org="org-1", trigger="chat"):
    return SimpleNamespace(organization_id=org, trigger=trigger, started_at=None, context={})


def _settings(monkeypatch, saved):
    async def read_section(org, section, legacy_cache_key=None):
        assert section == "model_preferences"
        return saved

    monkeypatch.setattr("ee.modules.ai.services.org_ai_settings.read_section", read_section)


@pytest.mark.asyncio
@pytest.mark.parametrize("saved,expected", [(None, L.TASK_CREDIT_CAP), ({}, L.TASK_CREDIT_CAP),
                                            ({"task_credit_cap": 20}, 20.0), ({"task_credit_cap": 0}, None)])
async def test_cap_comes_from_the_organization_or_the_default(monkeypatch, saved, expected):
    _settings(monkeypatch, saved)
    run = _run()
    assert await L._task_credit_cap(run) == expected
    _settings(monkeypatch, {"task_credit_cap": 999})
    assert await L._task_credit_cap(run) == expected  # read once per run


@pytest.mark.asyncio
async def test_release_checks_are_not_capped(monkeypatch):
    _settings(monkeypatch, {"task_credit_cap": 5})
    assert await L._task_credit_cap(_run(trigger="eval")) is None


@pytest.mark.asyncio
async def test_stopping_at_the_cap_says_so(monkeypatch):
    seen = {}

    async def complete(run, messages, usage, answer, elapsed):
        seen["answer"] = answer
        return "done"

    class LLM:
        async def generate_completion(self, **kw):
            seen["system"] = kw["system_context"]
            return {"success": True, "content": "Built two of three charts."}

    monkeypatch.setattr(L, "_complete", complete)
    monkeypatch.setattr("ee.modules.ai.services.model_tiering.resolve_model_for_node", lambda *a, **k: "m")
    out = await L._finish_out_of_budget(_run(), [{"role": "user", "content": "build it"}], {"credits": 51}, LLM(), None,
                                        spend_cap=50)
    assert out == "done" and "spending limit" in seen["system"]
    assert "Built two of three charts." in seen["answer"] and "spending limit of 50 credits" in seen["answer"]
    assert "ask me to continue" in seen["answer"]
