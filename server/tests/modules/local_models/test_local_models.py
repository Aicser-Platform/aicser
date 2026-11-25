"""Local model servers: what they are, downloading, searching, and turning them into models Aicser calls."""
import asyncio
import json

import httpx
import pytest
from fastapi import HTTPException

from src.modules.ai.provider_key_store import clean_local_options, normalize_store_for_save
from src.modules.local_models import engines as E
from src.modules.local_models import router as R


def _transport(routes):
    def answer(request: httpx.Request) -> httpx.Response:
        key = (request.method, f"{request.url.host}:{request.url.port or 80}", request.url.path)
        if key in routes:
            body = routes[key]
            return body(request) if callable(body) else httpx.Response(200, json=body)
        if any(k[1] == key[1] for k in routes):
            return httpx.Response(404, json={})
        raise httpx.ConnectError("refused")

    return httpx.MockTransport(answer)


@pytest.fixture
def net(monkeypatch):
    routes = {}
    real = httpx.AsyncClient
    monkeypatch.setattr(E.httpx, "AsyncClient", lambda **kw: real(transport=_transport(routes), **kw))
    return routes


@pytest.mark.parametrize("path,body,kind,models", [
    ("/api/tags", {"models": [{"name": "qwen3:4b", "size": 5}]}, "ollama", ["qwen3:4b"]),
    ("/api/v0/models", {"data": [{"id": "a"}, {"id": "emb", "type": "embeddings"}]}, "lmstudio", ["a"]),
    ("/v1/models", {"data": [{"id": "m", "owned_by": "llamacpp"}]}, "llamacpp", ["m"]),
    ("/v1/models", {"data": [{"id": "m", "owned_by": "vllm"}]}, "vllm", ["m"]),
    ("/v1/models", {"data": [{"id": "m", "owned_by": "sglang"}]}, "sglang", ["m"]),
    ("/v1/models", {"data": [{"id": "m", "owned_by": "me"}]}, "openai", ["m"]),
    ("/v1/models", {"data": [{"id": "m"}]}, "openai", ["m"]),
])
async def test_what_answers_is_recognised(net, path, body, kind, models):
    net[("GET", "box:1111", path)] = body
    found = await E.identify("http://box:1111/v1/")
    assert (found["kind"], [m["id"] for m in found["models"]], found["endpoint"]) == (kind, models, "http://box:1111")
    assert await E.identify("http://nobody:9") is None


async def test_mlx_is_recognised(net):
    net[("GET", "mac:8080", "/v1/models")] = {"object": "list", "data": [{"id": "mlx-community/Qwen3-4B-4bit", "object": "model", "created": 1}]}
    net[("GET", "mac:8080", "/health")] = {"status": "ok"}
    assert (await E.identify("http://mac:8080/v1"))["kind"] == "mlx"


async def test_detection_lists_each_server_once_and_not_aicser_itself(net, monkeypatch):
    async def there(host, port=None):
        return host != "ollama"
    monkeypatch.setattr(E, "_resolves", there)
    monkeypatch.setattr(E, "_listening", there)
    for host in ("host.docker.internal", "127.0.0.1"):
        net[("GET", f"{host}:11434", "/api/tags")] = {"models": [{"name": "a"}]}
        net[("GET", f"{host}:8000", "/health")] = {"ok": True}
    found = await E.detect()
    assert [(f["kind"], f["endpoint"]) for f in found] == [("ollama", "http://host.docker.internal:11434")]


async def test_a_name_that_never_answers_does_not_hide_the_others(net, monkeypatch):
    class Loop:
        async def getaddrinfo(self, host, port):
            if host == "host.docker.internal":
                await asyncio.sleep(60)
            return []
    monkeypatch.setattr(E.asyncio, "get_running_loop", lambda: Loop())
    real = asyncio.wait_for
    monkeypatch.setattr(E.asyncio, "wait_for", lambda c, t: real(c, min(t, 0.2)))
    assert await E._resolves("host.docker.internal") is False
    assert await E._resolves("ollama") is True


async def test_a_download_reports_one_total_and_why_it_failed(net, monkeypatch):
    held = {}
    monkeypatch.setattr("src.core.cache.cache.set", lambda k, v, ttl=None: held.__setitem__(k, v))
    monkeypatch.setattr("src.core.cache.cache.get", lambda k, d=None: held.get(k, d))
    lines = [{"status": "pulling", "digest": "a", "total": 10, "completed": 10}, {"digest": "b", "total": 90, "completed": 40, "status": "pulling"}, {"status": "success"}]
    net[("POST", "box:1", "/api/pull")] = lambda r: httpx.Response(200, text="\n".join(json.dumps(x) for x in lines))
    E.start_pull("org:1", "http://box:1", "qwen3:4b")
    await asyncio.gather(*E._tasks.values())
    assert E.progress("org:1", "http://box:1", "qwen3:4b")["status"] == "installed"
    assert E.progress("org:2", "http://box:1", "qwen3:4b") is None  # another organization's download is its own
    net[("POST", "box:1", "/api/pull")] = lambda r: httpx.Response(200, text=json.dumps({"error": "file does not exist"}))
    E.start_pull("org:1", "http://box:1", "nope")
    await asyncio.gather(*E._tasks.values())
    assert E.progress("org:1", "http://box:1", "nope")["error"] == "file does not exist"


@pytest.mark.parametrize("name,ok", [("qwen3:4b", True), ("hf.co/unsloth/Qwen3.5-4B-GGUF:Q4_K_M", True), ("../x", False),
                                     ("a b", False), ("a;rm", False), ("a/../b", False), ("", False)])
def test_only_model_names(name, ok):
    if ok:
        assert R._model(name) == name
    else:
        with pytest.raises(HTTPException):
            R._model(name)


async def test_hosted_aicser_reaches_public_addresses_only(monkeypatch):
    monkeypatch.setenv("AISER_DEPLOYMENT_MODE", "saas")
    monkeypatch.delenv("AISER_ALLOW_PRIVATE_DATASOURCE_HOSTS", raising=False)
    for bad in ("http://localhost:11434", "http://10.0.0.5:1234", "http://ollama:11434", "http://169.254.169.254/x", "file:///etc"):
        with pytest.raises(HTTPException) as e:
            await R._address(bad)
        assert e.value.status_code == 400


def test_quantisations_are_offered_best_first_and_split_files_count_once():
    files = [{"path": "m-Q8_0.gguf", "size": 80, "lfs": {"oid": "x"}}, {"path": "m-Q4_K_M.gguf", "size": 40, "lfs": {"oid": "s"}},
             {"path": "big/m-Q6_K-00001-of-00002.gguf", "size": 30}, {"path": "big/m-Q6_K-00002-of-00002.gguf", "size": 30},
             {"path": "mmproj-F16.gguf", "size": 1}, {"path": "README.md", "size": 1}]
    got = E.file_options(files)
    assert [(g["quant"], g["size"], g["sha256"]) for g in got] == [("Q4_K_M", 40, "s"), ("Q6_K", 60, None), ("Q8_0", 80, "x")]


def test_run_settings_stay_within_bounds_and_survive_a_later_save():
    assert clean_local_options({"context": "999999999", "gpu_layers": -5, "keep_alive_minutes": True, "rm": 1}) == {"context": 1_048_576, "gpu_layers": 0}
    first = normalize_store_for_save(endpoint="http://x", models=["a"], kind="lmstudio", options={"context": 8192})
    assert (first["kind"], first["options"]) == ("lmstudio", {"context": 8192})
    assert normalize_store_for_save(models=["b"], existing=first)["kind"] == "lmstudio"
    assert "kind" not in normalize_store_for_save(models=["b"], kind="nonsense")
