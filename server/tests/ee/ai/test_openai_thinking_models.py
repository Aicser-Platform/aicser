"""GPT-6 called directly takes a completion limit and no temperature; through OpenRouter it is left alone."""
import pytest

from src.modules.ai.services.litellm_service import _openai_thinks
from src.modules.ai.services.user_byok_models import _build_litellm_config, _default_model_for_provider


@pytest.mark.parametrize(
    "config,thinks",
    [
        ({"model": "gpt-6-luna"}, True),
        ({"model": "azure/gpt-6-luna"}, True),
        ({"model": "openrouter/openai/gpt-6-luna"}, False),
        ({"model": "openai/gpt-6-luna", "api_base": "https://openrouter.ai/api/v1"}, False),
        ({"model": "azure/gpt-5.6-luna"}, True),
        ({"model": "gemini/gemini-3.8-flash"}, False),
        ({}, False),
    ],
)
def test_thinking_parameters(config, thinks):
    assert _openai_thinks(config) is thinks


def test_default_models():
    assert _default_model_for_provider("google") == "gemini-3.8-flash"
    assert _default_model_for_provider("openrouter") == "openai/gpt-6-luna"
    assert _default_model_for_provider("azure_openai") == "gpt-6-luna"


def test_azure_without_a_deployment_name_uses_the_default():
    _, cfg = _build_litellm_config("azure_openai", {"api_key": "k", "endpoint": "https://x.openai.azure.com"})
    assert cfg["model"] == "azure/gpt-6-luna"


def test_settings_a_provider_refuses_are_taken_out():
    from src.modules.ai.services.litellm_service import _fit_provider_params

    gpt = _fit_provider_params({"model": "azure/gpt-6-luna", "temperature": 0.1, "max_tokens": 5})
    assert "temperature" not in gpt and gpt["max_tokens"] == 5
    claude = _fit_provider_params({"model": "anthropic/claude-opus-5-5", "temperature": 1.0, "max_tokens": 9000,
                                   "thinking": {"type": "enabled", "budget_tokens": 4000}})
    assert "temperature" not in claude and claude["thinking"] == {"type": "adaptive"}
    older = {"model": "anthropic/claude-haiku-4-5-20251001", "temperature": 0.1}
    assert _fit_provider_params(older) == older
    routed = {"model": "openrouter/openai/gpt-6-luna", "temperature": 0.1}
    assert _fit_provider_params(routed) == routed


def test_own_key_suggestions_use_names_the_provider_takes():
    import time

    from src.modules.ai.services.model_catalog import latest_for_keys

    def m(slug):
        return {"id": slug, "name": slug, "created": time.time(), "input": ["text"], "output": ["text"]}

    out = latest_for_keys([m("openai/gpt-6.2-sol-pro"), m("openai/gpt-6.2-sol"), m("google/gemini-4-argon"),
                           m("deepseek/deepseek-v4.1-flash")])
    assert [x["id"] for x in out["openai"]] == ["gpt-6.2-sol"]
    assert not out.get("google") and not out.get("deepseek")
