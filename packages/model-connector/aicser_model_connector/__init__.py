"""Aicser model connector: lets hosted Aicser use a model server on your own network, with no inbound port.

Runs next to your model server (vLLM, llama.cpp, Ollama, LM Studio, SGLang, or any OpenAI-compatible gateway).
It signs in to Aicser with a platform API key, keeps one outbound WebSocket open, and forwards only model calls
(chat completions, embeddings, the model list) to the one model server you give it. Nothing else on your network
is reachable through it.

Settings (environment variables):
    AICSER_URL            your Aicser API address, e.g. https://api.aicser.com (as for the aicser CLI)
    AICSER_API_KEY        a platform API key of an organization admin (Settings › API keys)
    MODEL_SERVER_URL      your model server, e.g. http://127.0.0.1:8000
    MODEL_SERVER_KEY      its API key, if it needs one (never sent to Aicser)
    MODEL_SERVER_MODELS   optional: only these models, comma-separated (default: every model it lists)
    CONNECTOR_NAME        how it shows in Aicser (default: this computer's name)
    CONNECTOR_STATE       where it remembers its device id (default: ~/.aicser-model-connector.json)
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import platform
import socket
from pathlib import Path
from typing import Any, Dict, List, Optional

__version__ = "0.1.0"
log = logging.getLogger("aicser-model-connector")

PATHS = ("/v1/chat/completions", "/v1/models", "/v1/embeddings")
MODEL_CAP = "models.serve"
REFRESH_MODELS_S = 300
PING_S = 20
CALL_TIMEOUT_S = 600


class Settings:
    def __init__(self, env: Optional[Dict[str, str]] = None) -> None:
        env = dict(os.environ if env is None else env)
        self.aicser = (env.get("AICSER_URL") or "").rstrip("/")
        self.api_key = (env.get("AICSER_API_KEY") or "").strip()
        self.server = (env.get("MODEL_SERVER_URL") or "").rstrip("/")
        if self.server.endswith("/v1"):
            self.server = self.server[:-3]
        self.server_key = (env.get("MODEL_SERVER_KEY") or "").strip()
        self.only = [m.strip() for m in (env.get("MODEL_SERVER_MODELS") or "").split(",") if m.strip()]
        self.name = (env.get("CONNECTOR_NAME") or socket.gethostname() or "Model connector")[:200]
        self.state = Path(env.get("CONNECTOR_STATE") or Path.home() / ".aicser-model-connector.json")

    def problems(self) -> List[str]:
        out = []
        if not self.aicser.startswith(("https://", "http://")):
            out.append("Set AICSER_URL to your Aicser API address, like https://api.aicser.com")
        elif self.aicser.startswith("http://") and not self.aicser.startswith(("http://localhost", "http://127.0.0.1")):
            out.append("AICSER_URL must use https:// (model calls carry your data)")
        if not self.api_key.startswith("aicser_"):
            out.append("Set AICSER_API_KEY to an organization admin's platform API key (aicser_…)")
        if not self.server.startswith(("http://", "https://")):
            out.append("Set MODEL_SERVER_URL to your model server, like http://127.0.0.1:8000")
        return out


def platform_name() -> str:
    system = platform.system().lower()
    return "macos" if system == "darwin" else "windows" if system == "windows" else "linux"


# ── The model server ───────────────────────────────────────────────────────────────────────────────────────────────

async def list_models(http: Any, s: Settings) -> List[str]:
    r = await http.get(f"{s.server}/v1/models", headers=_server_headers(s), timeout=15)
    r.raise_for_status()
    names = [str(m.get("id")) for m in (r.json().get("data") or []) if isinstance(m, dict) and m.get("id")]
    return [n for n in names if not s.only or n in s.only]


def _server_headers(s: Settings) -> Dict[str, str]:
    return {"Authorization": f"Bearer {s.server_key}"} if s.server_key else {}


async def serve_call(http: Any, s: Settings, args: Dict[str, Any], allowed_models: List[str]) -> Dict[str, Any]:
    """One model call from Aicser to the model server: only the allowed paths and models, never streamed."""
    path = str(args.get("path") or "")
    method = str(args.get("method") or "POST").upper()
    if path not in PATHS or method not in ("GET", "POST"):
        return {"status": 403, "error": "The connector forwards only model calls."}
    body = args.get("body") if isinstance(args.get("body"), dict) else {}
    if method == "POST":
        if s.only and body.get("model") not in allowed_models:
            return {"status": 403, "error": f"The model {body.get('model')!r} isn't offered by this connector."}
        body = {**body, "stream": False}
    r = await http.request(method, f"{s.server}{path}", headers=_server_headers(s),
                           json=body if method == "POST" else None, timeout=CALL_TIMEOUT_S)
    try:
        answer: Any = r.json()
    except ValueError:
        answer = r.text[:2000]
    return {"status": r.status_code, "body": answer}


# ── Aicser ─────────────────────────────────────────────────────────────────────────────────────────────────────────

async def session_token(http: Any, s: Settings) -> str:
    r = await http.post(f"{s.aicser}/auth/token/api-key", headers={"Authorization": f"Bearer {s.api_key}"},
                        timeout=30)
    if r.status_code >= 400:
        raise SystemExit(f"Aicser refused the API key ({r.status_code}): {r.text[:200]}")
    return r.json()["access_token"]


def _load_state(s: Settings) -> Dict[str, Any]:
    try:
        return json.loads(s.state.read_text())
    except (OSError, ValueError):
        return {}


def _save_state(s: Settings, data: Dict[str, Any]) -> None:
    s.state.write_text(json.dumps(data))
    try:
        os.chmod(s.state, 0o600)
    except OSError:
        pass


async def device_id(http: Any, s: Settings, token: str) -> str:
    state = _load_state(s)
    if state.get("device_id") and state.get("aicser") == s.aicser:
        return state["device_id"]
    r = await http.post(f"{s.aicser}/api/agent/devices", headers={"Authorization": f"Bearer {token}"}, timeout=30,
                        json={"name": s.name, "platform": platform_name(), "app_version": f"model-connector {__version__}",
                              "capabilities": [MODEL_CAP]})
    if r.status_code >= 400:
        raise SystemExit(f"Aicser didn't register the connector ({r.status_code}): {r.text[:200]}")
    did = r.json()["device"]["id"]
    _save_state(s, {"device_id": did, "aicser": s.aicser})
    return did


async def run_once(s: Settings) -> None:
    import httpx
    import websockets

    async with httpx.AsyncClient() as http:
        token = await session_token(http, s)
        did = await device_id(http, s, token)
        models = await list_models(http, s)
        ws_url = s.aicser.replace("https://", "wss://", 1).replace("http://", "ws://", 1) + "/api/agent/devices/connect"
        async with websockets.connect(ws_url, additional_headers={"Authorization": f"Bearer {token}"},
                                      max_size=64 * 1024 * 1024, ping_interval=None) as ws:
            await ws.send(json.dumps({"type": "hello", "device_id": did, "capabilities": [MODEL_CAP],
                                      "app_version": f"model-connector {__version__}", "models": models}))
            log.info("Connected to %s as %s, offering %d model(s): %s", s.aicser, s.name, len(models), ", ".join(models))
            busy: set = set()

            async def answer(msg: Dict[str, Any]) -> None:
                try:
                    result = await serve_call(http, s, msg.get("args") or {}, models)
                    reply = {"type": "tool_result", "request_id": msg["request_id"], "ok": True, "result": result}
                except Exception as exc:  # noqa: BLE001 - reported to Aicser, which tells the person
                    reply = {"type": "tool_result", "request_id": msg["request_id"], "ok": False,
                             "error": f"The model server couldn't be reached: {exc}"[:500]}
                await ws.send(json.dumps(reply))

            async def keep_alive() -> None:
                nonlocal models
                waited = 0
                while True:
                    await asyncio.sleep(PING_S)
                    waited += PING_S
                    if waited >= REFRESH_MODELS_S:
                        waited = 0
                        try:
                            fresh = await list_models(http, s)
                            if fresh != models:
                                models = fresh
                                await ws.send(json.dumps({"type": "models", "models": models}))
                                continue
                        except Exception as exc:  # noqa: BLE001
                            log.warning("Model list not refreshed: %s", exc)
                    await ws.send(json.dumps({"type": "ping"}))

            pinger = asyncio.create_task(keep_alive())
            try:
                async for raw in ws:
                    msg = json.loads(raw)
                    kind = msg.get("type")
                    if kind == "tool_call" and msg.get("kind") == "models.call" and msg.get("request_id"):
                        task = asyncio.create_task(answer(msg))
                        busy.add(task)
                        task.add_done_callback(busy.discard)
                    elif kind == "tool_call" and msg.get("request_id"):
                        await ws.send(json.dumps({"type": "tool_result", "request_id": msg["request_id"], "ok": False,
                                                  "error": "This connector only serves models."}))
                    elif kind == "notice":
                        log.warning("%s", msg.get("message"))
                    elif kind == "revoked":
                        _save_state(s, {})
                        raise SystemExit("Aicser revoked this connector. Remove it there, or set it up again.")
            finally:
                pinger.cancel()


async def run_forever(s: Settings) -> None:
    delay = 2
    while True:
        try:
            await run_once(s)
            delay = 2
        except SystemExit:
            raise
        except Exception as exc:  # noqa: BLE001 - network blips: reconnect with backoff
            log.warning("Disconnected (%s); reconnecting in %d s", exc, delay)
        await asyncio.sleep(delay)
        delay = min(delay * 2, 60)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    s = Settings()
    problems = s.problems()
    if problems:
        raise SystemExit("\n".join(problems))
    try:
        asyncio.run(run_forever(s))
    except KeyboardInterrupt:
        log.info("Stopped.")
