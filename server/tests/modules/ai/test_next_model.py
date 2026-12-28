"""Which model answers next when one doesn't: off a failing own key as a whole, then along the declared backups."""

from ee.modules.ai.services.litellm_service import LiteLLMService


def _service(monkeypatch):
    for k, v in {
        "OPENROUTER_API_KEY": "k-or",
        "PRIMARY_MODEL_PROVIDER": "openrouter",
        "PRIMARY_MODEL_DEPLOYMENT_NAME": "deepseek/deepseek-v4.1-flash-1214",
        "REASONING_MODEL_PROVIDER": "openrouter",
        "REASONING_MODEL_DEPLOYMENT_NAME": "deepseek/deepseek-v4.1-flash-1214",
        "OPENROUTER_FALLBACK_MODELS": "openai/gpt-6-luna,google/gemini-3.8-flash",
    }.items():
        monkeypatch.setenv(k, v)
    service = LiteLLMService()
    for mid in ("byok_google", "byok_google__other"):
        service.available_models[mid] = {
            "model": f"gemini/{mid}",
            "api_key": "k-own",
            "provider": "google",
            "byok_provider": "google",
        }
    unavailable = set()
    monkeypatch.setattr(
        service, "_is_model_known_unavailable", lambda mid: mid in unavailable
    )
    return service, unavailable


def test_the_order_is_primary_then_luna_then_gemini(monkeypatch):
    service, _ = _service(monkeypatch)
    model = lambda mid: service.available_models[mid]["model"]  # noqa: E731
    assert model("primary_override") == "openrouter/deepseek/deepseek-v4.1-flash-1214"
    second = service.next_model_id("primary_override")
    assert model(second) == "openrouter/openai/gpt-6-luna"
    assert model(service.next_model_id(second)) == "openrouter/google/gemini-3.8-flash"


def test_a_failing_own_key_is_passed_over_with_all_its_models(monkeypatch):
    service, unavailable = _service(monkeypatch)
    assert service.preferred_byok_model_id() == "byok_google"
    unavailable.add("byok_google")
    assert service.preferred_byok_model_id() is None
    assert service.get_model_for_tier("fast") == "primary_override"
    assert service.next_model_id("byok_google") == "primary_override"
