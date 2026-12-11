from ee.modules.ai.services import litellm_service as module
from ee.modules.ai.services.litellm_service import (
    get_litellm_service,
    reset_litellm_service_cache,
)


def test_get_litellm_service_caches_and_invalidates_on_env_change(monkeypatch):
    reset_litellm_service_cache()
    monkeypatch.setenv("OPENAI_MODEL_ID", "gpt-5.6-luna")
    get_litellm_service()
    built = module._cached_service
    get_litellm_service()
    assert module._cached_service is built

    monkeypatch.setenv("OPENAI_MODEL_ID", "gpt-6-luna")
    get_litellm_service()
    assert module._cached_service is not built
    reset_litellm_service_cache()


def test_one_requests_own_models_never_reach_another():
    """Keys and residency rules are applied to the service: each request must get its own."""
    reset_litellm_service_cache()
    mine = get_litellm_service()
    before = set(mine.available_models)
    mine.available_models["byok_openai"] = {"model": "openai/gpt", "api_key": "mine"}
    for model_id in before:
        mine.available_models[model_id]["api_key"] = "changed"
    theirs = get_litellm_service()
    assert set(theirs.available_models) == before
    assert all(cfg.get("api_key") != "changed" for cfg in theirs.available_models.values())
