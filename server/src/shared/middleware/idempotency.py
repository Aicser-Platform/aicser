"""Idempotency keys: a change sent twice happens once.

A POST, PUT, PATCH or DELETE carrying ``Idempotency-Key`` (any unique string, up to 128 characters; the IETF
"Idempotency-Key" header draft) runs once per signed-in session. Sending it again with the same key:

- after it finished: gets the first response back, marked ``Idempotent-Replayed: true`` (nothing runs again);
- while it is still running: 409, so a double tap or an eager retry can't run it twice at the same time;
- with a different body: 422, because the key is being reused for a different change.

Keys live 24 hours, in Redis when there is one (shared by every server process) and in this process otherwise.
Requests without the header are untouched, and so are streamed answers (they are only guarded while running).
Used by the phone page's offline queue, the CLI and any API client that retries.
"""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

HEADER = b"idempotency-key"
METHODS = {"POST", "PUT", "PATCH", "DELETE"}
TTL_S = 24 * 3600
RUNNING_TTL_S = 15 * 60  # a request that never finished (a crash) frees its key after this
MAX_KEY = 128
MAX_STORED_BODY = 1_000_000


class _Store:
    """set-if-absent / get / put over Redis, or this process's memory."""

    def __init__(self) -> None:
        self._mem: Dict[str, Tuple[float, str]] = {}
        self._lock = threading.Lock()

    def _redis(self):
        try:
            from src.core.cache import cache

            return getattr(cache, "redis_client", None) if cache else None
        except Exception:  # noqa: BLE001
            return None

    def reserve(self, key: str, value: str, ttl: int) -> bool:
        r = self._redis()
        if r is not None:
            try:
                return bool(r.set(key, value, nx=True, ex=ttl))
            except Exception as exc:  # noqa: BLE001 - fall back to memory
                logger.debug("idempotency redis reserve failed: %s", exc)
        with self._lock:
            now = time.time()
            hit = self._mem.get(key)
            if hit and hit[0] > now:
                return False
            self._mem[key] = (now + ttl, value)
            if len(self._mem) > 50_000:  # keep memory bounded
                for k in [k for k, (exp, _) in self._mem.items() if exp <= now][:10_000]:
                    self._mem.pop(k, None)
            return True

    def get(self, key: str) -> Optional[str]:
        r = self._redis()
        if r is not None:
            try:
                v = r.get(key)
                return v.decode() if isinstance(v, bytes) else v
            except Exception:  # noqa: BLE001
                pass
        with self._lock:
            hit = self._mem.get(key)
            return hit[1] if hit and hit[0] > time.time() else None

    def put(self, key: str, value: str, ttl: int) -> None:
        r = self._redis()
        if r is not None:
            try:
                r.set(key, value, ex=ttl)
                return
            except Exception:  # noqa: BLE001
                pass
        with self._lock:
            self._mem[key] = (time.time() + ttl, value)

    def drop(self, key: str) -> None:
        r = self._redis()
        if r is not None:
            try:
                r.delete(key)
            except Exception:  # noqa: BLE001
                pass
        with self._lock:
            self._mem.pop(key, None)


STORE = _Store()


def _header(scope: Dict[str, Any], name: bytes) -> Optional[str]:
    for k, v in scope.get("headers") or []:
        if k.lower() == name:
            return v.decode("latin-1")
    return None


def _who(scope: Dict[str, Any]) -> Optional[str]:
    """The session a key belongs to (a digest of its credential, never the credential itself)."""
    cred = _header(scope, b"authorization") or ""
    if not cred:
        cookie = _header(scope, b"cookie") or ""
        cred = next((p.split("=", 1)[1] for p in cookie.split("; ") if p.startswith(("auth_token=", "access_token="))), "")
    cred = cred or _header(scope, b"x-run-secret") or ""
    return hashlib.sha256(cred.encode()).hexdigest()[:32] if cred else None


async def _send_json(send, status: int, body: Dict[str, Any]) -> None:
    raw = json.dumps(body).encode()
    await send({"type": "http.response.start", "status": status,
                "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(raw)).encode())]})
    await send({"type": "http.response.body", "body": raw})


class IdempotencyMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http" or scope.get("method") not in METHODS:
            return await self.app(scope, receive, send)
        raw_key = _header(scope, HEADER)
        if not raw_key:
            return await self.app(scope, receive, send)
        who = _who(scope)
        if not who or len(raw_key) > MAX_KEY:
            return await _send_json(send, 400, {"detail": "Idempotency-Key needs a signed-in request and at most 128 characters."})

        # Read the body (to fingerprint it), then hand the same bytes on.
        chunks: List[bytes] = []
        more = True
        while more:
            message = await receive()
            if message["type"] == "http.request":
                chunks.append(message.get("body", b""))
                more = message.get("more_body", False)
            else:
                more = False
        body = b"".join(chunks)
        fingerprint = hashlib.sha256(scope["method"].encode() + scope.get("path", "").encode() + b"\0" + body).hexdigest()
        store_key = f"idem:{who}:{hashlib.sha256(raw_key.encode()).hexdigest()[:40]}"

        if not STORE.reserve(store_key, json.dumps({"state": "running", "fp": fingerprint}), RUNNING_TTL_S):
            seen = json.loads(STORE.get(store_key) or "{}")
            if seen.get("fp") and seen["fp"] != fingerprint:
                return await _send_json(send, 422, {"detail": "This Idempotency-Key was already used for a different request."})
            if seen.get("state") == "done":
                headers = [(k.encode("latin-1"), v.encode("latin-1")) for k, v in seen.get("headers", [])]
                headers.append((b"idempotent-replayed", b"true"))
                raw = seen.get("body", "").encode("latin-1")
                headers.append((b"content-length", str(len(raw)).encode()))
                await send({"type": "http.response.start", "status": int(seen.get("status", 200)), "headers": headers})
                await send({"type": "http.response.body", "body": raw})
                return None
            return await _send_json(send, 409, {"detail": "This request is already being handled."})

        sent_body = False

        async def replay_receive():
            nonlocal sent_body
            if not sent_body:
                sent_body = True
                return {"type": "http.request", "body": body, "more_body": False}
            return await receive()

        captured: Dict[str, Any] = {"status": 500, "headers": [], "body": [], "streaming": False, "size": 0}

        async def capture_send(message):
            if message["type"] == "http.response.start":
                captured["status"] = message["status"]
                hdrs = [(k.decode("latin-1"), v.decode("latin-1")) for k, v in message.get("headers") or []]
                captured["headers"] = [(k, v) for k, v in hdrs if k.lower() in ("content-type", "location", "etag")]
                captured["streaming"] = any(k.lower() == "content-type" and "text/event-stream" in v for k, v in hdrs)
            elif message["type"] == "http.response.body" and not captured["streaming"]:
                part = message.get("body", b"")
                captured["size"] += len(part)
                if captured["size"] <= MAX_STORED_BODY:
                    captured["body"].append(part)
            await send(message)

        try:
            await self.app(scope, replay_receive, capture_send)
        except Exception:
            STORE.drop(store_key)  # it failed before answering: a retry may run it
            raise
        status = int(captured["status"])
        if status >= 500 or captured["streaming"] or captured["size"] > MAX_STORED_BODY:
            # A server error may be retried; a stream or a huge answer isn't replayed, only guarded while it ran.
            STORE.drop(store_key) if status >= 500 else STORE.put(
                store_key, json.dumps({"state": "done", "fp": fingerprint, "status": status, "headers": captured["headers"],
                                       "body": json.dumps({"detail": "Already handled; its answer isn't kept."})}), TTL_S)
            return None
        STORE.put(store_key, json.dumps({"state": "done", "fp": fingerprint, "status": status, "headers": captured["headers"],
                                         "body": b"".join(captured["body"]).decode("latin-1")}), TTL_S)
        return None
