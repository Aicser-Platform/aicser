"""An answer names a model on the organization's own key; the built-in models read as one name."""

from types import SimpleNamespace

import src.core.deployment_mode as D
from ee.modules.ai.services.answer_model import PLATFORM_AI, answer_model_label


def _svc(active, models):
    return SimpleNamespace(active_model=active, available_models=models)


def test_hosted_names_own_key_models_only(monkeypatch):
    monkeypatch.setattr(D, "is_self_host_deployment", lambda: False)
    assert answer_model_label(_svc("byok_openai", {"byok_openai": {"display_name": "GPT-5 (your key)"}})) == "GPT-5 (your key)"
    assert answer_model_label(_svc("gemini_flash", {"gemini_flash": {"model": "gemini/flash"}})) == PLATFORM_AI
    assert answer_model_label(_svc(None, {})) == PLATFORM_AI


def test_self_host_names_its_model(monkeypatch):
    monkeypatch.setattr(D, "is_self_host_deployment", lambda: True)
    assert answer_model_label(_svc("local", {"local": {"model": "ollama/qwen3"}})) == "ollama/qwen3"


def test_the_model_that_wrote_the_answer_is_named(monkeypatch):
    monkeypatch.setattr(D, "is_self_host_deployment", lambda: False)
    svc = _svc("gemini_flash", {
        "gemini_flash": {"model": "gemini/flash"},
        "byok_openai": {"model": "openai/gpt-5", "display_name": "GPT-5 (your key)"},
    })
    # A fallback to the organization's own key mid-run: that key's model is named.
    assert answer_model_label(svc, used_model="openai/gpt-5") == "GPT-5 (your key)"
    assert answer_model_label(svc, used_model="gemini/flash") == PLATFORM_AI
