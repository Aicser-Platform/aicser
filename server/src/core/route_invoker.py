"""Call one of the app's own routes as a person, in process.

Agents, MCP clients and the CLI reach exposed routes (route_catalog.py) through here, never by
calling a service function directly. The request goes through the whole app — middleware,
authentication, the route's own permission, tenancy and row-level checks, audit — so a tool
call can never do more than the same person could do from the UI.

The credential is a delegated token (sub = the person, act = the agent run, a few minutes long)
that sign-in accepts only while this module presents it in the current request context
(authentication/delegated.py). It never leaves the process.
"""

from __future__ import annotations

import json
import logging
import uuid
from typing import Any, Dict, Optional
from urllib.parse import quote

import httpx

from src.core.route_catalog import ORG_PARAM, RouteTool
from src.core.tool_registry import ToolCaller, ToolError

logger = logging.getLogger(__name__)

TOKEN_TTL_SECONDS = 300
DEFAULT_TIMEOUT_SECONDS = 120.0
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
_BASE_URL = "http://aicser.internal"

_app_ref: Dict[str, Any] = {}


def bind_app(app) -> None:
    """Set the app tools call into (lifespan does this at startup; tests pass their own)."""
    _app_ref["app"] = app


def _bound_app():
    app = _app_ref.get("app")
    if app is None:
        raise ToolError("Aicser's API isn't ready yet. Try again in a moment.")
    return app


async def _email_for(user_id: str) -> Optional[str]:
    try:
        from sqlalchemy import select

        from src.db.session import async_session
        from src.modules.user.models import User

        async with async_session() as db:
            row = (await db.execute(select(User.email).where(User.id == uuid.UUID(str(user_id))))).first()
            return row[0] if row else None
    except Exception:
        return None


def _detail(resp: httpx.Response) -> str:
    try:
        body = resp.json()
    except ValueError:
        return (resp.text or resp.reason_phrase or "").strip()[:500]
    if isinstance(body, dict):
        for key in ("detail", "message", "error"):
            value = body.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()[:500]
            if isinstance(value, (list, dict)) and value:
                return json.dumps(value, default=str)[:500]
    return json.dumps(body, default=str)[:500]


def build_request(entry: RouteTool, args: Dict[str, Any]) -> Dict[str, Any]:
    """Split tool arguments into the path, query and JSON body the route expects."""
    args = dict(args or {})
    path = entry.path
    for name in entry.path_params:
        value = args.get(name)
        if value is None or str(value) == "":
            raise ToolError(f"{name} is required")
        path = path.replace("{" + name + "}", quote(str(value), safe=""))
    query = {q: args[q] for q in entry.query_params if args.get(q) is not None}
    body: Any = None
    if entry.has_body:
        if entry.body_fields is not None:
            body = {k: args[k] for k in entry.body_fields if k in args}
        else:
            body = args.get("body")
    return {"method": entry.method, "path": path, "params": query, "json": body}


async def invoke_route(
    caller: ToolCaller,
    entry: RouteTool,
    args: Dict[str, Any],
    *,
    app=None,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    raw: bool = False,
) -> Dict[str, Any]:
    """Call a route as the person. ``raw`` returns the response bytes as they are (exports: .xlsx, .zip),
    with its content type, instead of JSON or text cut at MAX_RESPONSE_BYTES."""
    from src.modules.authentication.delegated import (
        IN_PROCESS_SCOPE,
        in_process_identity,
        mint_delegated_token,
    )

    if not caller.user_id:
        raise ToolError("This call needs a signed-in person.")
    target = app or _bound_app()
    # The call runs in the caller's organization, whatever id the model wrote.
    if caller.organization_id and (entry.needs_org or (args or {}).get(ORG_PARAM)):
        args = {**(args or {}), ORG_PARAM: str(caller.organization_id)}
    request = build_request(entry, args)
    run_id = caller.run_id or f"direct-{uuid.uuid4().hex}"
    token = mint_delegated_token(
        user_id=caller.user_id,
        organization_id=caller.organization_id,
        run_id=run_id,
        scopes=(IN_PROCESS_SCOPE, f"route:{entry.operation_id}"),
        ttl_seconds=TOKEN_TTL_SECONDS,
        email=await _email_for(caller.user_id),
    )
    headers = {
        "authorization": f"Bearer {token}",
        "x-request-id": f"{run_id}:{uuid.uuid4().hex[:8]}",
        "x-aicser-operation": entry.operation_id,
    }
    if caller.organization_id:
        headers["X-Organization-Id"] = str(caller.organization_id)

    # A per-person peer address: rate limits count each person's tool calls on their own, and
    # client_ip() never trusts a forwarded header from a non-IP peer.
    transport = httpx.ASGITransport(app=target, client=(f"agent:{caller.user_id}", 0))
    try:
        with in_process_identity(token):
            async with httpx.AsyncClient(transport=transport, base_url=_BASE_URL, timeout=timeout) as client:
                resp = await client.request(
                    request["method"], request["path"], params=request["params"] or None,
                    json=request["json"] if request["json"] is not None else None, headers=headers,
                )
    except httpx.TimeoutException:
        raise ToolError(f"{entry.name} took longer than {int(timeout)} s and was stopped.")

    if resp.status_code >= 400:
        message = _detail(resp) or f"failed with status {resp.status_code}"
        if resp.status_code in (401, 403):
            message = f"No access: {message}"
        elif resp.status_code == 404:
            message = f"Not found: {message}"
        raise ToolError(message)

    if raw:
        return {"status": resp.status_code, "content": resp.content or b"",
                "content_type": resp.headers.get("content-type") or "application/octet-stream"}
    raw = resp.content or b""
    truncated = len(raw) > MAX_RESPONSE_BYTES
    if truncated:
        raw = raw[:MAX_RESPONSE_BYTES]
    data: Any
    if "json" in (resp.headers.get("content-type") or "") and not truncated:
        try:
            data = resp.json()
        except ValueError:
            data = raw.decode("utf-8", "replace")
    else:
        data = raw.decode("utf-8", "replace")
    result: Dict[str, Any] = {"status": resp.status_code, "data": data}
    if truncated:
        result["truncated"] = True
    return result
