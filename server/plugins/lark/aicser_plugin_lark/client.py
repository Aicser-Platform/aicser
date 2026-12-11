"""Minimal async Lark / Feishu Open Platform client (tenant access token, JSON calls).

Only fixed Lark hosts are called, chosen by region; no caller-supplied URL reaches the network.
"""

from __future__ import annotations

import os
import time
from typing import Any, Dict, Optional

import httpx

HOSTS = {
    "lark": "https://open.larksuite.com",
    "feishu": "https://open.feishu.cn",
}
TOKEN_PATH = "/open-apis/auth/v3/tenant_access_token/internal"
TOKEN_REFRESH_MARGIN_S = 300
REQUEST_TIMEOUT_S = 30.0


class LarkError(RuntimeError):
    """A Lark API or configuration problem the agent can report back."""

    def __init__(self, message: str, code: Optional[int] = None):
        super().__init__(message)
        self.code = code


class LarkClient:
    def __init__(
        self,
        app_id: str,
        app_secret: str,
        *,
        region: str = "lark",
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        if not app_id or not app_secret:
            raise LarkError("Lark app_id and app_secret are required")
        key = (region or "lark").strip().lower()
        if key not in HOSTS:
            raise LarkError(f"region must be one of {sorted(HOSTS)}")
        self.base_url = HOSTS[key]
        self._app_id = app_id
        self._app_secret = app_secret
        self._transport = transport
        self._token: Optional[str] = None
        self._token_expires_at = 0.0

    @classmethod
    def from_config(
        cls, config: Optional[Dict[str, Any]] = None, transport: Optional[httpx.AsyncBaseTransport] = None
    ) -> "LarkClient":
        cfg = config or {}
        return cls(
            str(cfg.get("app_id") or os.getenv("LARK_APP_ID") or ""),
            str(cfg.get("app_secret") or os.getenv("LARK_APP_SECRET") or ""),
            region=str(cfg.get("region") or os.getenv("LARK_REGION") or "lark"),
            transport=transport,
        )

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            base_url=self.base_url, timeout=REQUEST_TIMEOUT_S, transport=self._transport, follow_redirects=False
        )

    async def _tenant_token(self) -> str:
        if self._token and time.time() < self._token_expires_at - TOKEN_REFRESH_MARGIN_S:
            return self._token
        async with self._client() as client:
            resp = await client.post(TOKEN_PATH, json={"app_id": self._app_id, "app_secret": self._app_secret})
        body = _json(resp)
        if body.get("code") != 0 or not body.get("tenant_access_token"):
            raise LarkError(f"Lark sign-in failed: {body.get('msg') or resp.status_code}", body.get("code"))
        self._token = str(body["tenant_access_token"])
        self._token_expires_at = time.time() + int(body.get("expire") or 7200)
        return self._token

    async def request(
        self,
        method: str,
        path: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        json: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        if not path.startswith("/open-apis/"):
            raise LarkError("Only Lark Open API paths are allowed")
        token = await self._tenant_token()
        async with self._client() as client:
            resp = await client.request(
                method, path, params=params, json=json, headers={"Authorization": f"Bearer {token}"}
            )
        body = _json(resp)
        if body.get("code") not in (0, None) or resp.status_code >= 400:
            raise LarkError(f"Lark API error: {body.get('msg') or resp.status_code}", body.get("code"))
        return body.get("data") or {}


def _json(resp: httpx.Response) -> Dict[str, Any]:
    try:
        data = resp.json()
        return data if isinstance(data, dict) else {}
    except Exception:
        return {"code": -1, "msg": f"HTTP {resp.status_code}"}
