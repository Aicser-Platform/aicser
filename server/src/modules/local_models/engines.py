"""Model servers people already run: Ollama, LM Studio, llama.cpp, MLX, vLLM, SGLang, or anything OpenAI-compatible.

Find them, see which models they have, download a model into Ollama, and search Hugging Face for one. Everything a
person types as an address goes through ``api_url_refusal`` (hosted Aicser reaches public addresses only).
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import time
from typing import Any, Callable, Dict, List, Optional

import httpx

KINDS = ("ollama", "lmstudio", "llamacpp", "mlx", "vllm", "sglang", "openai")
NAMES = {"ollama": "Ollama", "lmstudio": "LM Studio", "llamacpp": "llama.cpp", "mlx": "MLX", "vllm": "vLLM",
         "sglang": "SGLang", "openai": "OpenAI-compatible"}
_PORTS = {11434: "ollama", 1234: "lmstudio", 8080: "llamacpp", 8000: "vllm", 30000: "sglang", 1337: "openai"}
PULL_TTL_S = 6 * 3600
# A model's name in Ollama: "qwen3:4b", "hf.co/owner/repo:Q4_K_M". Nothing that could be a path or an option.
MODEL_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,180}(:[A-Za-z0-9._-]{1,60})?")
REPO = re.compile(r"[A-Za-z0-9][\w.-]{0,95}/[\w.-]{1,95}")


def root(endpoint: str) -> str:
    """The server's address without a trailing /v1 (people paste either)."""
    return re.sub(r"/v1/?$", "", endpoint.strip()).rstrip("/")


def _headers(key: Optional[str]) -> Dict[str, str]:
    return {"Authorization": f"Bearer {key}"} if key else {}


async def _json(client: httpx.AsyncClient, url: str, key: Optional[str] = None) -> Any:
    r = await client.get(url, headers=_headers(key))
    if r.status_code != 200:
        return None
    try:
        return r.json()
    except ValueError:
        return None


async def identify(endpoint: str, key: Optional[str] = None, *, timeout: float = 4.0,
                   client: Optional[httpx.AsyncClient] = None) -> Optional[Dict[str, Any]]:
    """What runs at this address and the models it has: {kind, name, endpoint, models: [{id, size}]}; None if nothing.
    ``client``: one already set up for a company network (headers, certificate, proxy: checks.Connection.client)."""
    base = root(endpoint)
    async with (client or httpx.AsyncClient(timeout=timeout, follow_redirects=False)) as client:
        try:
            tags = await _json(client, f"{base}/api/tags", key)
            if isinstance(tags, dict) and isinstance(tags.get("models"), list):
                models = [{"id": str(m.get("name") or m.get("model")), "size": m.get("size")}
                          for m in tags["models"] if isinstance(m, dict) and (m.get("name") or m.get("model"))]
                return _found("ollama", base, models)
            lm = await _json(client, f"{base}/api/v0/models", key)
            if isinstance(lm, dict) and isinstance(lm.get("data"), list):
                models = [{"id": str(m["id"]), "size": None} for m in lm["data"]
                          if isinstance(m, dict) and m.get("id") and m.get("type") != "embeddings"]
                return _found("lmstudio", base, models)
            listed = await _json(client, f"{base}/v1/models", key)
            if not isinstance(listed, dict) or not isinstance(listed.get("data"), list):
                return None
            data = [m for m in listed["data"] if isinstance(m, dict) and m.get("id")]
            owners = {str(m.get("owned_by") or "").lower() for m in data}
            kind = next((k for k in ("vllm", "sglang", "llamacpp") if k in owners), "openai")
            # MLX's server names no owner; its health check tells it from others that don't.
            if kind == "openai" and data and owners == {""} and await _json(client, f"{base}/health", key) == {"status": "ok"}:
                kind = "mlx"
            return _found(kind, base, [{"id": str(m["id"]), "size": None} for m in data])
        except (httpx.HTTPError, httpx.InvalidURL):
            return None


def _found(kind: str, base: str, models: List[Dict[str, Any]]) -> Dict[str, Any]:
    return {"kind": kind, "name": NAMES[kind], "endpoint": base, "models": models[:200]}


def _hosts() -> List[str]:
    # Where this server's own machine answers from (in a container, and outside one), and the compose service.
    return ["host.docker.internal", "127.0.0.1", "ollama"]


async def _resolves(host: str) -> bool:
    try:
        await asyncio.wait_for(asyncio.get_running_loop().getaddrinfo(host, None), 3)
        return True
    except (OSError, asyncio.TimeoutError):
        return False


async def _listening(host: str, port: int) -> bool:
    try:
        _, writer = await asyncio.wait_for(asyncio.open_connection(host, port), 2)
        writer.close()
        return True
    except (OSError, asyncio.TimeoutError):
        return False


async def detect() -> List[Dict[str, Any]]:
    """Model servers on this machine (self-hosted only: the caller checks)."""
    async def look(host: str, port: int) -> Optional[Dict[str, Any]]:
        if not await _listening(host, port):
            return None
        try:
            return await asyncio.wait_for(identify(f"http://{host}:{port}", timeout=3), 8)
        except asyncio.TimeoutError:
            return None

    # Names that don't exist are left out first: looking one up can take longer than everything else together.
    hosts = [h for h, there in zip(_hosts(), await asyncio.gather(*(_resolves(h) for h in _hosts()))) if there]
    found = await asyncio.gather(*(look(h, p) for h in hosts for p in _PORTS))
    out: List[Dict[str, Any]] = []
    for f in found:
        # The same server seen under two names is one; Aicser's own API also listens on 8000 and isn't a model server.
        if f and (f["kind"] != "openai" or f["models"]) and not any(
                o["kind"] == f["kind"] and o["endpoint"].rsplit(":", 1)[-1] == f["endpoint"].rsplit(":", 1)[-1] for o in out):
            out.append(f)
    return out


# ── Downloading into Ollama ──────────────────────────────────────────────────

_tasks: Dict[str, asyncio.Task] = {}


def _key(owner: str, endpoint: str, name: str) -> str:
    return f"local_models:pull:{owner}:{root(endpoint)}:{name}"


def progress(owner: str, endpoint: str, name: str) -> Optional[Dict[str, Any]]:
    from src.core.cache import cache

    raw = cache.get(_key(owner, endpoint, name))
    return raw if isinstance(raw, dict) else None


def _set(owner: str, endpoint: str, name: str, **state: Any) -> None:
    from src.core.cache import cache

    cache.set(_key(owner, endpoint, name), {"name": name, **state, "at": time.time()}, ttl=PULL_TTL_S)


async def _pull(owner: str, endpoint: str, name: str) -> None:
    _set(owner, endpoint, name, status="starting", completed=0, total=0)
    layers: Dict[str, List[int]] = {}
    last = 0.0
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, read=600.0)) as client:
            async with client.stream("POST", f"{root(endpoint)}/api/pull", json={"model": name, "stream": True}) as resp:
                if resp.status_code != 200:
                    raise ValueError((await resp.aread()).decode("utf-8", "replace")[:200] or f"HTTP {resp.status_code}")
                async for line in resp.aiter_lines():
                    if not line.strip():
                        continue
                    item = json.loads(line)
                    if item.get("error"):
                        raise ValueError(str(item["error"])[:300])
                    if item.get("digest"):  # each layer counts on its own; people see one total
                        layers[item["digest"]] = [int(item.get("completed") or 0), int(item.get("total") or 0)]
                    if time.time() - last > 0.7:
                        last = time.time()
                        _set(owner, endpoint, name, status="downloading", completed=sum(v[0] for v in layers.values()),
                             total=sum(v[1] for v in layers.values()))
        _set(owner, endpoint, name, status="installed", completed=1, total=1)
    except asyncio.CancelledError:
        _set(owner, endpoint, name, status="cancelled")
        raise
    except Exception as exc:  # noqa: BLE001 - shown as the reason
        _set(owner, endpoint, name, status="failed", error=str(exc)[:300] or "The download stopped.")
    finally:
        _tasks.pop(_key(owner, endpoint, name), None)


def start_pull(owner: str, endpoint: str, name: str, *, starter: Optional[Callable[[Any], asyncio.Task]] = None) -> None:
    key = _key(owner, endpoint, name)
    running = _tasks.get(key)
    if running and not running.done():
        return
    _tasks[key] = (starter or asyncio.create_task)(_pull(owner, endpoint, name))


def cancel_pull(owner: str, endpoint: str, name: str) -> None:
    task = _tasks.get(_key(owner, endpoint, name))
    if task and not task.done():
        task.cancel()


async def delete_model(endpoint: str, name: str) -> None:
    async with httpx.AsyncClient(timeout=30.0) as client:
        r = await client.request("DELETE", f"{root(endpoint)}/api/delete", json={"model": name})
        if r.status_code not in (200, 404):
            raise ValueError(f"Ollama answered {r.status_code}.")


# ── Finding a model (Hugging Face) ───────────────────────────────────────────

HF = "https://huggingface.co"
_QUANT = re.compile(r"((?:I?Q\d[A-Z0-9_]*|BF16|F16|F32))(?:-\d{5}-of-\d{5})?\.gguf$", re.IGNORECASE)
# What to offer first: good answers for the size.
_QUANT_ORDER = ["Q4_K_M", "Q5_K_M", "Q4_K_S", "IQ4_XS", "Q6_K", "Q8_0", "Q3_K_M"]


def search_enabled() -> bool:
    """Off for installs with no way out (AISER_MODEL_SEARCH=off): models are then added by name."""
    return os.getenv("AISER_MODEL_SEARCH", "on").strip().lower() not in ("0", "off", "false", "no")


def _licence(tags: List[str]) -> Optional[str]:
    return next((t.split(":", 1)[1] for t in tags if t.startswith("license:")), None)


def _abilities(tags: List[str], pipeline: Optional[str], template: str = "") -> List[str]:
    out = []
    if pipeline in ("image-text-to-text", "any-to-any") or "vision" in tags:
        out.append("vision")
    if "tools" in template or "function-calling" in tags or "tool-calling" in tags:
        out.append("tools")
    if "think" in template or "reasoning" in tags:
        out.append("reasoning")
    return out


async def search(query: str, limit: int = 24) -> List[Dict[str, Any]]:
    async with httpx.AsyncClient(timeout=12.0) as client:
        r = await client.get(f"{HF}/api/models", params={"search": query.strip()[:80], "filter": "gguf", "sort": "downloads",
                                                         "limit": limit, "full": "true"})
        r.raise_for_status()
    out = []
    for m in r.json():
        tags = [str(t) for t in m.get("tags") or []]
        if m.get("gated") or not REPO.fullmatch(str(m.get("id") or "")) or "feature-extraction" == m.get("pipeline_tag"):
            continue
        out.append({"repo": m["id"], "name": m["id"].split("/")[-1].removesuffix("-GGUF").removesuffix("-gguf"),
                    "author": m["id"].split("/")[0], "downloads": m.get("downloads") or 0, "likes": m.get("likes") or 0,
                    "updated": m.get("lastModified"), "licence": _licence(tags), "abilities": _abilities(tags, m.get("pipeline_tag"))})
    return out


def file_options(files: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """One entry per quantisation (a model split in parts counts once, with all its parts' size); best first."""
    sizes: Dict[str, Dict[str, Any]] = {}
    for f in files:
        path = str(f.get("path") or "")
        name = path.split("/")[-1]
        if not name.lower().endswith(".gguf") or name.lower().startswith(("mmproj", "imatrix", "mtp")):
            continue
        m = _QUANT.search(name)
        if not m:
            continue
        quant = m.group(1).upper()
        entry = sizes.setdefault(quant, {"quant": quant, "size": 0, "files": [], "sha256": None})
        entry["size"] += int(f.get("size") or 0)
        entry["files"].append(path)
        entry["sha256"] = (f.get("lfs") or {}).get("oid") if len(entry["files"]) == 1 else None
    rank = {q: i for i, q in enumerate(_QUANT_ORDER)}
    return sorted(sizes.values(), key=lambda e: (rank.get(e["quant"], 50), e["size"]))


async def model_files(repo: str) -> Dict[str, Any]:
    async with httpx.AsyncClient(timeout=12.0) as client:
        tree, info = await asyncio.gather(
            client.get(f"{HF}/api/models/{repo}/tree/main", params={"recursive": "true"}),
            client.get(f"{HF}/api/models/{repo}", params=[("expand[]", "gguf"), ("expand[]", "tags"), ("expand[]", "pipeline_tag")]))
    tree.raise_for_status()
    meta = info.json() if info.status_code == 200 else {}
    gguf = meta.get("gguf") or {}
    tags = [str(t) for t in meta.get("tags") or []]
    return {"repo": repo, "licence": _licence(tags), "parameters": gguf.get("total"), "context": gguf.get("context_length"),
            "architecture": gguf.get("architecture"),
            "abilities": _abilities(tags, meta.get("pipeline_tag"), str(gguf.get("chat_template") or "")),
            "options": file_options(tree.json())}
