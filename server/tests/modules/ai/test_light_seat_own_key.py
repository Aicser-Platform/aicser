"""A Light member's own key answers in place of the platform's model. When that key runs out, only that key is marked,
and the person reads why instead of "temporarily unable to reach the AI service"."""

import pytest

import ee.modules.ai.services.litellm_service as S
from ee.modules.ai.utils import fail_fast
from ee.modules.ai.utils.user_friendly_errors import DAILY_LIMIT

DAILY_429 = "RateLimitError: You exceeded your current quota. GenerateRequestsPerDayPerProjectPerModel-FreeTier"


class RateLimitError(Exception):
    status_code = 429


@pytest.fixture
def light(monkeypatch):
    import src.modules.pricing.seats as seats
    from ee.modules.ai.observability import request_context as rc

    shared = {}

    class Cache:
        def get(self, key):
            return shared.get(key)

        def set(self, key, value, ttl=None):
            shared[key] = value

    async def yes(org, user):
        return True

    async def loaded(self):
        return None

    monkeypatch.setattr(S, "cache", Cache())
    monkeypatch.setattr(
        S.LiteLLMService, "_ensure_request_byok", loaded
    )  # their keys are set below
    monkeypatch.setattr(
        rc, "get_ai_request_context", lambda: {"user_id": "u", "organization_id": "o"}
    )
    monkeypatch.setattr(seats, "is_platform_seat", yes)

    def service(*own):
        svc = S.LiteLLMService()
        svc.available_models = {
            "primary_override": {
                "api_key": "platform",
                "model": "openrouter/deepseek",
                "provider": "openrouter",
                "name": "P",
            },
            **{
                f"byok_{p}": {
                    "api_key": f"own-{p}",
                    "model": f"{p}/m",
                    "provider": p,
                    "byok_provider": p,
                    "name": p,
                }
                for p in own
            },
        }
        svc.default_model, svc.active_model = "primary_override", None
        return svc

    return service


@pytest.mark.asyncio
async def test_a_used_up_own_key_never_marks_the_platform_model_down(
    light, monkeypatch
):
    calls = []

    async def used_up(**kw):
        calls.append(kw.get("api_key"))
        raise RateLimitError(DAILY_429)

    monkeypatch.setattr(S, "acompletion", used_up)
    svc = light("google")
    out = await svc.generate_completion(
        prompt="hi", model_id="primary_override", timeout=5
    )
    assert not out["success"] and out["error"] == DAILY_LIMIT
    assert set(calls) == {"own-google"}  # never Aicser's key on a Light seat
    assert svc._is_model_known_unavailable("byok_google")
    assert not light("google")._is_model_known_unavailable(
        "primary_override"
    )  # another person's request

    # While the breaker is open the provider isn't called, and the reason stays the real one.
    again = await svc.generate_completion(
        prompt="hi again", model_id="primary_override", timeout=5
    )
    assert again["error"] == DAILY_LIMIT


@pytest.mark.asyncio
async def test_another_own_key_takes_over(light):
    svc = light("google", "openai")
    assert (await svc._platform_seat_model())["own_model_id"] == "byok_google"
    svc._set_cached_model_availability("byok_google", {"success": False})
    assert (await svc._platform_seat_model())["own_model_id"] == "byok_openai"
    svc._set_cached_model_availability("byok_openai", {"success": False})
    assert (await svc._platform_seat_model())[
        "api_key"
    ] == "own-google"  # none left: tried again, never refused


def test_the_chat_says_the_limit_is_used_up():
    assert fail_fast.is_llm_error_unrecoverable(DAILY_LIMIT)
    state = {}
    fail_fast.escalate_to_critical_failure(
        state, f"NL2SQL: LLM service unrecoverable error: {DAILY_LIMIT}"
    )
    assert state["message"] == DAILY_LIMIT and state["error_code"] == "MODEL_KEY_LIMIT"
    other = {}
    fail_fast.escalate_to_critical_failure(other, "status_code=503")
    assert other["error_code"] == "LLM_SERVICE_UNAVAILABLE"
