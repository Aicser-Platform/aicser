import asyncio

import httpx

from aicser_model_connector import Settings, serve_call


def _settings(**env):
    base = {"AICSER_URL": "https://api.example.com", "AICSER_API_KEY": "aicser_x", "MODEL_SERVER_URL": "http://m:8000/v1"}
    return Settings({**base, **env})


def _http(seen):
    def handler(request):
        seen.append(request)
        return httpx.Response(200, json={"choices": [{"message": {"content": "hi"}}]})

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def test_settings_are_checked():
    assert _settings().problems() == []
    assert _settings().server == "http://m:8000"
    assert _settings(AICSER_URL="http://api.example.com").problems()  # plain http only for localhost
    assert _settings(AICSER_API_KEY="sk-1").problems()


def test_only_model_calls_reach_the_model_server():
    seen = []

    async def go():
        async with _http(seen) as http:
            s = _settings(MODEL_SERVER_KEY="local-secret")
            ok = await serve_call(http, s, {"path": "/v1/chat/completions", "body": {"model": "m", "stream": True}}, ["m"])
            refused = await serve_call(http, s, {"path": "/admin/shutdown", "body": {}}, ["m"])
            return ok, refused

    ok, refused = asyncio.run(go())
    assert ok["status"] == 200 and refused["status"] == 403
    assert len(seen) == 1 and str(seen[0].url) == "http://m:8000/v1/chat/completions"
    assert b'"stream":false' in seen[0].content.replace(b" ", b"")
    assert seen[0].headers["authorization"] == "Bearer local-secret"


def test_a_model_left_out_is_refused():
    seen = []

    async def go():
        async with _http(seen) as http:
            s = _settings(MODEL_SERVER_MODELS="allowed")
            return await serve_call(http, s, {"path": "/v1/chat/completions", "body": {"model": "other"}}, ["allowed"])

    assert asyncio.run(go())["status"] == 403 and not seen
