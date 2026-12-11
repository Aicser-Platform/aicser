"""The non-streaming answer path keeps an assistant's own instructions (persona, scope), as streaming does."""

import pytest

from ee.modules.ai.services import analyze_service as A


@pytest.mark.asyncio
async def test_a_greeting_to_an_assistant_goes_to_the_model_with_its_instructions(monkeypatch):
    seen = {}

    class LLM:
        async def hydrate_user_byok_models(self, _u):
            pass

        async def generate_completion(self, **kw):
            seen["messages"] = kw["messages"]
            return {"success": True, "content": "Hello from Help Desk."}

    async def history(*a, **k):
        return []

    async def audit(**k):
        pass

    from ee.modules.ai.services import litellm_service

    monkeypatch.setattr(litellm_service, "LiteLLMService", LLM)
    monkeypatch.setattr(A, "get_conversation_history_for_llm", history)
    monkeypatch.setattr(A, "audit_ai_turn", audit)
    out = await A._run_conversational_sync("hi", None, "u1", "o1", None, custom_instructions="You are Help Desk of Acme.")
    assert out["message"] == "Hello from Help Desk."
    assert "You are Help Desk of Acme." in seen["messages"][0]["content"]


@pytest.mark.asyncio
async def test_without_instructions_a_greeting_stays_quick(monkeypatch):
    async def audit(**k):
        pass

    monkeypatch.setattr(A, "audit_ai_turn", audit)
    out = await A._run_conversational_sync("hi", None, "u1", "o1", None)
    assert out["ai_engine"] == "FastConversational"
