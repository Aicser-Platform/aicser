"""Every AI call knows whose it is: own models in background work, and the organization's residency rule everywhere."""
from types import SimpleNamespace

import pytest

from ee.modules.ai.observability.request_context import clear_ai_request_context, start_ai_request_context
from ee.modules.ai.services import residency as R
from src.shared import llm_principal as P

ORG, OTHER, USER = "6b114e07-ca6c-4730-9f3e-5b7d1a2c3d4e", "0d114e07-ca6c-4730-9f3e-5b7d1a2c3d4e", "8d4d9610-c7e9-41fc-a364-e5a3c1ad1011"


@pytest.fixture(autouse=True)
def _clean():
    a, b = P._principal.set(None), P._loaded_keys.set(None)
    yield
    P._principal.reset(a)
    P._loaded_keys.reset(b)


async def test_the_organization_of_a_call(monkeypatch):
    assert await R.call_organization() is None
    asked = []

    async def resolve(user, org):
        asked.append(user)
        return ORG

    monkeypatch.setattr("ee.modules.ai.services.user_byok_models._resolve_user_organization_id", resolve)
    P.set_llm_principal(USER)  # a page's small AI feature: only the person is known
    assert await R.call_organization() == ORG
    assert await R.call_organization() == ORG and asked == [USER]  # once per request
    token = start_ai_request_context(request_id="x", organization_id=OTHER)
    assert await R.call_organization() == OTHER
    clear_ai_request_context(token)


async def test_a_call_outside_the_organizations_rule_is_refused_wherever_it_is_made(monkeypatch):
    from ee.modules.ai.services import litellm_service as L

    async def policy(org):
        return R.normalise_policy({"allowed_providers": ["ollama"]}) if org == ORG else None

    monkeypatch.setattr(R, "policy_for", policy)
    P.set_llm_principal(USER, ORG)  # no AI request context at all, as in a page's small AI feature
    with pytest.raises(R.ResidencyBlocked):
        await L.acompletion(model="openai/gpt-x", api_key="k", messages=[{"role": "user", "content": "hi"}])


async def test_a_rule_that_cannot_be_read_is_not_treated_as_no_rule(monkeypatch):
    R._cache.clear()

    class Broken:
        async def __aenter__(self):
            raise RuntimeError("db")

        async def __aexit__(self, *a):
            return None

    monkeypatch.setattr("src.db.session.async_session", lambda: Broken())
    with pytest.raises(R.ResidencyBlocked):
        await R.policy_for(ORG)
    import time

    R._cache[ORG] = (time.monotonic() - 10_000, {"allowed_providers": ["ollama"]})
    assert (await R.policy_for(ORG))["allowed_providers"] == ["ollama"]
    assert await R.policy_for("user-x") == R.normalise_policy(R._default_policy())
    R._cache.clear()


async def test_background_work_uses_the_organizations_own_models(monkeypatch):
    from ee.modules.ai.services import litellm_service as L

    seen = []

    async def hydrate(service, user, org):
        seen.append((user, org))

    async def nothing(self, org):
        return None

    monkeypatch.setattr("ee.modules.ai.services.user_byok_models.hydrate_litellm_service_with_user_byok", hydrate)
    monkeypatch.setattr(L.LiteLLMService, "_drop_models_residency_forbids", nothing)
    token = start_ai_request_context(request_id="app:1", organization_id=ORG)
    service = L.LiteLLMService()
    service._byok_principal = None
    await service._ensure_request_byok()
    clear_ai_request_context(token)
    P.set_llm_principal(USER, ORG)
    service._byok_principal = None
    await service._ensure_request_byok()
    assert seen == [(None, ORG), (USER, ORG)]
