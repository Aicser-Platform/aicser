"""A person's own providers: each builds a model Aicser can call, and one bad one doesn't hide the rest."""
import pytest

from ee.modules.ai.services import user_byok_models as U

ROW = {"api_key": "k", "model": "m", "endpoint": "https://e.example", "models": ["m"], "workspace_id": "", "kind": "", "options": {}}
CLOUD = {"bedrock": {"region": "ap-southeast-1"}, "vertex": {"project": "p", "location": "asia-southeast1"}}


@pytest.mark.parametrize("provider", U.PROVIDER_SETTING_KEYS)
def test_every_provider_builds_a_model(provider):
    built = U._build_all_litellm_configs(provider, {**ROW, "cloud": CLOUD.get(provider)})
    assert built and built[0][0] == U.BYOK_INTERNAL_ID[provider] and built[0][1]["model"]


def test_anthropic_sends_its_workspace_only_when_there_is_one():
    assert U._build_litellm_config("anthropic", ROW)[1]["extra_headers"] == {}
    assert U._build_litellm_config("anthropic", {**ROW, "workspace_id": "w"})[1]["extra_headers"] == {"anthropic-workspace-id": "w"}


def test_local_servers_use_their_own_protocol_and_settings():
    _, lm = U._build_litellm_config("ollama", {**ROW, "endpoint": "http://h:1234/v1", "kind": "lmstudio"})
    assert (lm["model"], lm["api_base"], lm["is_local"]) == ("openai/m", "http://h:1234/v1", True)
    _, ol = U._build_litellm_config("ollama", {**ROW, "endpoint": "http://h:11434/", "kind": "ollama", "options": {"context": 32768, "gpu_layers": 10, "keep_alive_minutes": 5}})
    assert (ol["model"], ol["api_base"]) == ("ollama/m", "http://h:11434")
    from ee.modules.ai.services.litellm_service import _apply_local_run_options

    sent = _apply_local_run_options({"model": "ollama/m", "api_base": "http://h:11434/", "messages": []})
    assert (sent["num_ctx"], sent["num_gpu"], sent["keep_alive"]) == (32768, 10, "5m")
    assert "num_ctx" not in _apply_local_run_options({"model": "ollama/other", "api_base": "http://h:11434"})


async def test_one_broken_provider_does_not_hide_the_others(monkeypatch):
    class Repo:
        async def get_setting(self, user, key):
            import json
            from types import SimpleNamespace

            return SimpleNamespace(value=json.dumps({"api_key": "k", "model": "m"})) if key.endswith((".google", ".deepseek")) else None

    async def org(*a):
        return None

    real = U._build_all_litellm_configs
    monkeypatch.setattr(U, "UserSettingRepository", Repo)
    monkeypatch.setattr(U, "_resolve_user_organization_id", org)
    monkeypatch.setattr(U, "_build_all_litellm_configs", lambda p, r: 1 / 0 if p == "google" else real(p, r))
    from types import SimpleNamespace

    held = SimpleNamespace(available_models={})
    await U.hydrate_litellm_service_with_user_byok(held, "8d4d9610-c7e9-41fc-a364-e5a3c1ad1011")
    assert list(held.available_models) == ["byok_deepseek"]
