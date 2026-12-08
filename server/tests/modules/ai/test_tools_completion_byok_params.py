"""Aicser Agent calls generate_completion_with_tools. A person's own Anthropic key (Claude 5 by default)
must get the same request chat gives it: no sampling parameters, and the workspace header."""

import types

import pytest

from ee.modules.ai.services import litellm_service as svc_mod
from ee.modules.ai.services.litellm_service import LiteLLMService

_BYOK = {
    "byok_anthropic": {
        "name": "Claude Sonnet 5",
        "model": "anthropic/claude-sonnet-5",
        "provider": "anthropic",
        "api_key": "sk-ant-fake",
        "extra_headers": {"anthropic-workspace-id": "ws_1"},
        "max_tokens": 8000,
    },
    "byok_openai": {"name": "GPT", "model": "gpt-4.1-mini", "provider": "openai", "api_key": "sk-fake", "max_tokens": 8000},
    "byok_gpt5": {"name": "GPT-5.6 Luna", "model": "gpt-5.6-luna", "provider": "openai", "api_key": "sk-fake",
                  "tier": "fast", "max_tokens": 16384},
    "byok_ollama": {"name": "Llama", "model": "ollama/llama3.1:8b", "provider": "ollama", "api_key": "local",
                    "api_base": "http://localhost:11434", "is_local": True, "tier": "fast", "max_tokens": 8192},
}


def _service() -> LiteLLMService:
    service = LiteLLMService()
    service.available_models = dict(_BYOK)
    service.default_model = service.active_model = "byok_anthropic"
    service._byok_principal = ("u", None)
    return service


def _response():
    msg = types.SimpleNamespace(content="done", tool_calls=None)
    return types.SimpleNamespace(choices=[types.SimpleNamespace(message=msg, finish_reason="stop")], usage=None)


@pytest.fixture
def sent(monkeypatch):
    calls = []

    async def fake_acompletion(**params):
        calls.append(params)
        return _response()

    async def same_config(self, model_id=None):
        return self.available_models.get(model_id)

    monkeypatch.setattr(svc_mod, "acompletion", fake_acompletion)
    monkeypatch.setattr(LiteLLMService, "_get_model_config", same_config)
    return calls


@pytest.mark.asyncio
async def test_claude_5_own_key_gets_no_temperature_and_keeps_workspace_header(sent):
    res = await _service().generate_completion_with_tools(
        prompt="hi", system_context="s", tools=[], model_id="byok_anthropic", temperature=0.2, timeout=5)

    assert res["success"] is True
    assert "temperature" not in sent[0]
    assert "temperature" in sent[0]["additional_drop_params"]
    assert sent[0]["extra_headers"] == {"anthropic-workspace-id": "ws_1"}


@pytest.mark.asyncio
async def test_other_models_keep_the_callers_temperature(sent):
    await _service().generate_completion_with_tools(
        prompt="hi", system_context="s", tools=[], model_id="byok_openai", temperature=0.2, timeout=5)

    assert sent[0]["temperature"] == 0.2
    assert "additional_drop_params" not in sent[0]



def test_gemini_gets_no_cache_markers_in_chat_or_agent():
    """A marker sent LiteLLM to Gemini's cachedContents API on every request (a paid cache on the person's key);
    when that failed, an agent turn failed as "The AI service could not be reached"."""
    messages = [{"role": "system", "content": "x" * 5000}, {"role": "user", "content": "hi"}]

    for model in ("gemini/gemini-3-flash-preview", "vertex_ai/gemini-3-flash-preview"):
        assert svc_mod._apply_prompt_cache(messages, model) == messages
    for model in ("anthropic/claude-sonnet-5", "openrouter/google/gemini-3-flash-preview"):
        assert isinstance(svc_mod._apply_prompt_cache(messages, model)[0]["content"], list)  # their caching stays


GEMINI_DAILY_429 = ('litellm.RateLimitError: geminiException - {"error": {"code": 429, "message": "You exceeded your current '
                    'quota... Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, '
                    'limit: 20, model: gemini-3.6-flash, description: Generate content requests per day limit exceeded on Free '
                    'Tier.", "quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier"}}')
GEMINI_MINUTE_429 = ('litellm.RateLimitError: {"error": {"code": 429, "message": "Quota exceeded for metric: '
                     'generate_content_free_tier_requests, description: requests per minute", '
                     '"quotaId": "GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}}')


def test_a_used_up_daily_quota_says_so_and_is_not_retried():
    from ee.modules.ai.utils.user_friendly_errors import DAILY_LIMIT

    assert svc_mod._user_facing_error_message(GEMINI_DAILY_429, 429) == DAILY_LIMIT
    assert svc_mod._try_later(GEMINI_DAILY_429, 429) is False


def test_a_per_minute_limit_still_waits():
    from ee.modules.ai.utils.user_friendly_errors import DAILY_LIMIT

    assert svc_mod._user_facing_error_message(GEMINI_MINUTE_429, 429) != DAILY_LIMIT
    assert svc_mod._try_later(GEMINI_MINUTE_429, 429) is True


@pytest.mark.asyncio
async def test_a_reasoning_model_gets_the_same_request_as_in_chat(sent):
    """GPT-5.x / o-series accept only the default temperature and need room to think (generate_completion's rule)."""
    await _service().generate_completion_with_tools(
        prompt="hi", system_context="s", tools=[], model_id="byok_gpt5", temperature=0.2, max_tokens=4000, timeout=5)

    assert sent[0]["temperature"] == 1.0
    assert sent[0]["max_tokens"] > 4000


@pytest.mark.asyncio
async def test_own_ollama_uses_the_chat_route_that_has_tool_calls(sent):
    await _service().generate_completion_with_tools(
        prompt="hi", system_context="s", tools=[], model_id="byok_ollama", timeout=5)

    assert sent[0]["model"] == "ollama_chat/llama3.1:8b"


def test_ollama_run_options_follow_the_model_to_the_chat_route():
    from ee.modules.ai.services.user_byok_models import LOCAL_RUN_OPTIONS

    LOCAL_RUN_OPTIONS[("ollama/llama3.1:8b", "http://localhost:11434")] = {"num_ctx": 16384}
    try:
        params = svc_mod._apply_local_run_options({"model": "ollama_chat/llama3.1:8b", "api_base": "http://localhost:11434"})
        assert params["num_ctx"] == 16384
    finally:
        LOCAL_RUN_OPTIONS.pop(("ollama/llama3.1:8b", "http://localhost:11434"), None)
