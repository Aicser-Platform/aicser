"""Models on a company's network through the model connector: listing, the internal token, answers as streams."""

import json
from types import SimpleNamespace

import pytest

from ee.modules.ai.services import model_relay as R

DEV = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"


@pytest.fixture(autouse=True)
def _secret(monkeypatch):
    monkeypatch.setenv("JWT_SECRET_KEY", "test-secret")
    monkeypatch.setenv("AISER_INTERNAL_API_URL", "http://server:8000")


def test_the_internal_token_belongs_to_one_device():
    assert R.token_ok(DEV, R.relay_token(DEV))
    assert not R.token_ok(DEV, R.relay_token("another"))
    assert not R.token_ok(DEV, "")


def test_model_names_are_kept_safe():
    assert R.clean_models(["qwen3:8b", "Qwen/Qwen3-32B", "bad name", "x\nHost:", "qwen3:8b"]) == ["qwen3:8b", "Qwen/Qwen3-32B"]


@pytest.mark.asyncio
async def test_an_admins_connected_connector_lists_its_models(monkeypatch):
    from src.modules.agent import devices as D

    device = SimpleNamespace(id=DEV, status="active", capabilities=[R.MODEL_CAP], name="GPU room")
    other = SimpleNamespace(id="x", status="active", capabilities=["files.read"], name="Laptop")

    async def devices(organization_id=None, user_id=None):
        return [device, other]

    async def online(did):
        return True

    async def served(did):
        return {"models": ["qwen3:8b"]}

    monkeypatch.setattr(D, "list_devices", devices)
    monkeypatch.setattr(D, "is_online", online)
    monkeypatch.setattr(R, "served", served)
    entries = await R.entries_for_org("org-1")
    (mid, entry), = entries.items()
    assert mid.startswith("byok_relay_aaaaaaaa_")
    assert entry["api_base"] == f"http://server:8000/ai/relay/{DEV}/v1"
    assert entry["model"] == "openai/qwen3:8b" and entry["is_local"] is True
    assert R.token_ok(DEV, entry["api_key"])


def test_a_whole_answer_becomes_a_stream():
    events = R.as_stream({"id": "1", "model": "m", "usage": {"total_tokens": 3}, "choices": [
        {"index": 0, "finish_reason": "tool_calls", "message": {"content": "Hi", "tool_calls": [{"id": "c", "type": "function",
                                                                                            "function": {"name": "f", "arguments": "{}"}}]}}]})
    assert events[-1] == "data: [DONE]\n\n"
    first = json.loads(events[0][6:])
    assert first["choices"][0]["delta"]["content"] == "Hi"
    assert first["choices"][0]["delta"]["tool_calls"][0]["index"] == 0
    assert json.loads(events[1][6:])["choices"][0]["finish_reason"] == "tool_calls"
    assert json.loads(events[2][6:])["usage"] == {"total_tokens": 3}


@pytest.mark.asyncio
async def test_only_model_paths_are_forwarded():
    from src.core.tool_registry import ToolError

    with pytest.raises(ToolError):
        await R.forward(DEV, "/admin", {})
