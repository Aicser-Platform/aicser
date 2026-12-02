"""A small HTTP client for the Aicser API (standard library only).

Your API key is sent once to ``POST /auth/token/api-key`` and swapped for a 15-minute session token,
kept in the cache (readable by you only) and renewed when it runs out; every other request carries
only that token. Calls run as you, with your permissions — never more.
"""

from __future__ import annotations

import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any, Dict, Optional

from aicser_cli import __version__
from aicser_cli import config as C

TIMEOUT_SECONDS = 180


class AicserError(Exception):
    def __init__(self, status: int, message: str, body: Any = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.body = body


def _message(body: Any, fallback: str) -> str:
    if isinstance(body, dict):
        for key in ("detail", "message", "error"):
            value = body.get(key)
            if isinstance(value, str) and value.strip():
                return value
            if isinstance(value, dict) and isinstance(value.get("message"), str):
                return value["message"]
    return fallback


class AicserClient:
    def __init__(self, settings: C.Settings, client_name: str = "cli", opener=None):
        self.settings = settings
        self.client_name = client_name
        self._open = opener or urllib.request.urlopen
        self._token: Optional[str] = None

    # ── transport ──
    def _raw(self, method: str, path: str, *, body: Any = None, params: Optional[Dict[str, Any]] = None,
             headers: Optional[Dict[str, str]] = None) -> Any:
        url = self.settings.url.rstrip("/") + path
        if params:
            query = {k: v for k, v in params.items() if v is not None}
            if query:
                url += "?" + urllib.parse.urlencode(query, doseq=True)
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("Accept", "application/json")
        req.add_header("User-Agent", f"aicser-cli/{__version__}")
        req.add_header("X-Aicser-Client", self.client_name)
        if data is not None:
            req.add_header("Content-Type", "application/json")
        for key, value in (headers or {}).items():
            req.add_header(key, value)
        try:
            with self._open(req, timeout=TIMEOUT_SECONDS) as resp:
                text = resp.read().decode("utf-8") or "null"
                return json.loads(text)
        except urllib.error.HTTPError as exc:
            try:
                payload = json.loads(exc.read().decode("utf-8") or "null")
            except ValueError:
                payload = None
            raise AicserError(exc.code, _message(payload, f"{exc.code} {exc.reason}"), payload) from None
        except urllib.error.URLError as exc:
            raise AicserError(0, f"Can't reach Aicser at {self.settings.url} ({exc.reason}).") from None

    # ── sign-in ──
    def _cache_name(self) -> str:
        key = self.settings.api_key or ""
        return "token-" + hashlib.sha256(f"{self.settings.url}|{key}".encode()).hexdigest()[:16] + ".json"

    def token(self, refresh: bool = False) -> str:
        if not self.settings.api_key:
            raise AicserError(401, "Not signed in. Run `aicser login` (or set AICSER_API_KEY).")
        if self._token and not refresh:
            return self._token
        cached = None if refresh else C.read_cache(self._cache_name())
        if cached and cached.get("expires_at", 0) > time.time() + 30:
            self._token = cached["token"]
            return self._token
        body = self._raw("POST", "/auth/token/api-key", headers={"Authorization": f"Bearer {self.settings.api_key}"})
        self._token = body["access_token"]
        C.write_cache(self._cache_name(), {"token": self._token,
                                           "expires_at": time.time() + int(body.get("expires_in") or 900)})
        if not self.settings.organization_id and body.get("organization_id"):
            self.settings.organization_id = body["organization_id"]
        return self._token

    def request(self, method: str, path: str, *, body: Any = None, params: Optional[Dict[str, Any]] = None) -> Any:
        # A change carries one Idempotency-Key for all its attempts: if the connection drops after Aicser did it,
        # the retry gets the same answer instead of doing it again.
        changes = method.upper() in ("POST", "PUT", "PATCH", "DELETE")
        key = uuid.uuid4().hex if changes else None
        dropped = 0
        for attempt in (0, 1, 2):
            headers = {"Authorization": f"Bearer {self.token(refresh=attempt == 1 and not dropped)}"}
            if self.settings.organization_id:
                headers["X-Organization-Id"] = self.settings.organization_id
            if self.settings.project_id:
                headers["X-Project-Id"] = self.settings.project_id
            if key:
                headers["Idempotency-Key"] = key
            try:
                return self._raw(method, path, body=body, params=params, headers=headers)
            except AicserError as exc:
                if exc.status == 401 and attempt == 0:
                    continue  # the session token ran out: get a fresh one once
                if exc.status == 0 and not dropped and (key or method.upper() == "GET"):
                    dropped += 1
                    continue  # the connection dropped: once more, safely
                raise
        raise AicserError(401, "Not signed in.")

    # ── API ──
    def whoami(self) -> Dict[str, Any]:
        return self.request("GET", "/auth/me")

    def tools(self, query: Optional[str] = None, limit: int = 10, schemas: bool = False) -> Dict[str, Any]:
        return self.request("GET", "/api/tools", params={"q": query, "limit": limit if query else None,
                                                          "schemas": "true" if schemas else None})

    def tool(self, name: str) -> Dict[str, Any]:
        return self.request("GET", f"/api/tools/{urllib.parse.quote(name, safe='')}")

    def call(self, name: str, arguments: Dict[str, Any], confirm: bool = False) -> Dict[str, Any]:
        return self.request("POST", f"/api/tools/{urllib.parse.quote(name, safe='')}/call",
                            body={"arguments": arguments, "confirm": confirm})

    def undo(self, handler: str, args: Dict[str, Any]) -> Dict[str, Any]:
        return self.request("POST", "/api/tools/undo", body={"handler": handler, "args": args})
