"""Automatic checks on a self-hosted model server: context size, writing speed, tools and images.

A fake OpenAI-compatible server stands in for llama.cpp / vLLM / Ollama (httpx.MockTransport)."""

import json

import httpx
import pytest

from src.modules.local_models import checks as C


def _server(*, tools=True, vision=True, refuse_template_kwargs=False, seen=None):
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/props":
            return httpx.Response(200, json={"default_generation_settings": {"n_ctx": 8192}})
        if path != "/v1/chat/completions":
            return httpx.Response(404)
        body = json.loads(request.content)
        if seen is not None:
            seen.append(body)
        if refuse_template_kwargs and "chat_template_kwargs" in body:
            return httpx.Response(400, json={"error": "unknown field chat_template_kwargs"})
        msg = {"role": "assistant", "content": "OK"}
        if body.get("tools"):
            msg = ({"role": "assistant", "content": "", "tool_calls": [
                {"id": "1", "type": "function", "function": {"name": "get_weather", "arguments": '{"city":"Paris"}'}}]}
                if tools else {"role": "assistant", "content": "I can't check the weather."})
        elif isinstance(body["messages"][0]["content"], list):
            msg = {"role": "assistant", "content": "Blue" if vision else "I can't see images."}
        elif body["messages"][0]["content"] == C.SPEED_PROMPT:
            return httpx.Response(200, json={"choices": [{"message": {"content": "1, 2, 3"}}],
                                             "usage": {"completion_tokens": 100},
                                             "timings": {"predicted_per_second": 25.0}})
        return httpx.Response(200, json={"choices": [{"message": msg}], "usage": {"completion_tokens": 1}})

    return httpx.MockTransport(handler)


@pytest.fixture
def fake(monkeypatch):
    state = {}

    def use(**kw):
        transport = _server(**kw)
        monkeypatch.setattr(C.Connection, "client", lambda self, timeout: httpx.AsyncClient(transport=transport))
        return state

    return use


@pytest.mark.asyncio
async def test_reports_context_speed_tools_and_images(fake):
    fake()
    out = await C.run_checks(C.Connection("http://llm:8080"), "llamacpp", "m")
    assert out["ok"] is True
    assert out["context"] == 8192
    assert out["tokens_per_s"] == 25.0  # the server's own measure, not a one-word reply's delay
    assert out["speed"] == "fast"
    assert out["tools"] is True and out["vision"] is True


@pytest.mark.asyncio
async def test_a_model_without_tools_or_images_says_so(fake):
    fake(tools=False, vision=False)
    out = await C.run_checks(C.Connection("http://llm:8080"), "llamacpp", "m")
    assert out["ok"] is True and out["tools"] is False and out["vision"] is False


@pytest.mark.asyncio
async def test_thinking_is_turned_off_and_a_server_that_refuses_the_switch_is_asked_again(fake):
    seen = []
    fake(refuse_template_kwargs=True, seen=seen)
    out = await C.run_checks(C.Connection("http://llm:8080"), "openai", "m")
    assert out["ok"] is True and out["tools"] is True
    assert any("chat_template_kwargs" in b for b in seen) and any("chat_template_kwargs" not in b for b in seen)
    tool_asks = [b for b in seen if b.get("tools")]
    assert tool_asks and all(b["max_tokens"] >= 1024 for b in tool_asks)  # room for a model that thinks anyway


@pytest.mark.asyncio
async def test_an_unreachable_server_is_reported_not_raised(monkeypatch):
    def boom(request):
        raise httpx.ConnectError("refused")

    monkeypatch.setattr(C.Connection, "client",
                        lambda self, timeout: httpx.AsyncClient(transport=httpx.MockTransport(boom)))
    out = await C.run_checks(C.Connection("http://nowhere:1"), "openai", "m")
    assert out["ok"] is False and out["error"] and out["tools"] is None


def test_speed_labels_and_time_limits():
    assert C.speed_label(30) == "fast" and C.speed_label(8) == "ok" and C.speed_label(2) == "slow"
    assert C.speed_label(None) == "unknown"
    assert C.timeout_scale(None) == 1.0
    assert C.timeout_scale({"tokens_per_s": 4}) == 10.0  # at most ten times a cloud model's limit
    assert C.timeout_scale({"tokens_per_s": 100}) == 1.0


def test_headers_refuse_line_breaks_and_transport_headers():
    assert C.clean_headers({"X-Gateway-Key": " abc "}) == {"X-Gateway-Key": "abc"}
    with pytest.raises(ValueError):
        C.clean_headers({"X-Evil": "a\r\nHost: other"})
    with pytest.raises(ValueError):
        C.clean_headers({"Host": "other"})


def test_certificate_must_be_pem():
    assert C.valid_ca_cert("") is True  # none: public certificates only
    assert C.valid_ca_cert("not a certificate") is False
