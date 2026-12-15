"""The tools API — the Kernel tool registry over HTTP, as the signed-in person.

The ``aicser`` CLI (packages/cli) and scripts use it; Aicser Agent and MCP clients reach the same
tools their own way. One access rule decides what a person may use (src/core/tool_access.py).

A person runs the CLI themselves, so they approve in their terminal: a tool that changes shared
work or reaches outside the company answers ``confirmation_required`` (with a preview when the
tool has one) until the call is repeated with ``confirm: true`` (the CLI asks, or ``--yes``).
Payments, deletions and sign-in steps are never run here; a person does them in Aicser.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from src.core.tool_access import entitled_tools, org_tool_policy
from src.core.tool_registry import (
    ALLOW,
    HAND_BACK,
    ToolCaller,
    ToolError,
    ToolSpec,
    approval_for,
    get_undo,
    load_registered_tools,
)
from src.core.tool_search import describe, search_tools
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer

logger = logging.getLogger(__name__)
router = APIRouter()

SURFACES = ("cli", "mcp", "agent")  # a tool offered to any outside surface is offered here


class Call(BaseModel):
    arguments: Dict[str, Any] = Field(default_factory=dict)
    confirm: bool = False


class Undo(BaseModel):
    handler: str
    args: Dict[str, Any] = Field(default_factory=dict)


async def current_caller(request: Request, payload: dict = Depends(JWTCookieBearer())) -> ToolCaller:
    user_id = str((payload or {}).get("sub") or (payload or {}).get("user_id") or (payload or {}).get("id") or "")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in to Aicser.")
    wanted = request.headers.get("x-organization-id") or (payload or {}).get("org") or None
    try:
        from src.db.session import async_session
        from src.modules.pricing.feature_gate import get_user_organization_id

        async with async_session() as db:
            org_id = await get_user_organization_id(user_id, db, wanted)
    except Exception as exc:
        logger.warning("Organization lookup failed for the tools API: %s", exc)
        org_id = None
    if wanted and org_id and str(org_id) != str(wanted):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are not a member of that organization.")
    return ToolCaller(user_id=user_id, organization_id=str(org_id) if org_id else None,
                      project_id=request.headers.get("x-project-id") or None)


async def _permitted(caller: ToolCaller) -> tuple:
    try:
        import asyncio

        from src.core.route_tools import ensure_route_tools

        await asyncio.to_thread(ensure_route_tools)
    except Exception as exc:
        logger.debug("Route tools unavailable: %s", exc)
    registry = load_registered_tools()
    policy = await org_tool_policy(caller)
    # Built-in tools plus this person's integrations (outside MCP servers, connected apps, Plug-ins): what the Agent
    # can find, a Code Mode script and the CLI can find too, under the same rules.
    from src.core.tool_registry import caller_tools

    candidates = [t for t in [*registry.list(), *await caller_tools(caller)]
                  if t.surfaces & set(SURFACES) and int(t.tier) < 4]
    return await entitled_tools(caller, candidates, max_tier=int(policy.get("max_tier", 4))), policy


def _public(spec: ToolSpec, *, schema: bool) -> Dict[str, Any]:
    out = {**describe(spec), "tier": int(spec.tier), "core": spec.core, "source": spec.source}
    if schema:
        from src.core.tool_stubs import call_path, stub

        out["input_schema"] = spec.input_schema
        # Code Mode: the typed signature a script calls it by (aicser.api.<area>.<function>).
        out["stub"] = stub(spec.name, spec.description, spec.input_schema)
        out["call"] = call_path(spec.name)
    return out


@router.get("")
async def list_tools(
    q: Optional[str] = Query(None, max_length=300, description="Search by need instead of listing everything."),
    limit: int = Query(10, ge=1, le=50),
    schemas: bool = Query(False, description="Include each tool's input schema."),
    caller: ToolCaller = Depends(current_caller),
) -> Dict[str, Any]:
    specs, _policy = await _permitted(caller)
    if q:
        hits = await search_tools(q, specs.values(), limit=limit)
        return {"tools": [{**_public(s, schema=True), "score": score} for s, score in hits]}
    tools = sorted(specs.values(), key=lambda s: (not s.core, s.name))
    return {"tools": [_public(s, schema=schemas) for s in tools], "total": len(tools)}


@router.get("/{name}")
async def get_tool(name: str, caller: ToolCaller = Depends(current_caller)) -> Dict[str, Any]:
    specs, _policy = await _permitted(caller)
    spec = specs.get(name)
    if spec is None:
        raise HTTPException(status_code=404, detail=f"There is no tool named {name} that you can use.")
    return _public(spec, schema=True)


async def _audit(caller: ToolCaller, spec: ToolSpec, outcome: str, client: str) -> None:
    try:
        from src.shared.middleware.audit_logger import log_audit_event

        await log_audit_event(event_type="tool_call", category="ai", user_id=caller.user_id,
                              org_id=caller.organization_id, resource_type="tool", resource_id=spec.name,
                              action=f"{client} {spec.name}",
                              metadata={"client": client, "tier": int(spec.tier), "outcome": outcome})
    except Exception as exc:
        logger.debug("Tool audit skipped: %s", exc)


class ToolRefused(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code, self.detail = status_code, detail


# Code Mode: a script in the sandbox calls tools (aicser.tool). It never calls the sandbox itself, and what it reads
# counts as untrusted, so anything reaching outside the company still has to be asked for directly, where the person
# approves it. Results are capped so one call can't flood the script.
CODE_CLIENT = "code"
NOT_FROM_CODE = {"run_python", "run_notebook", "deep_research",  # the sandbox itself; research runs for minutes
                 "try_new_tool", "save_new_tool"}  # a script never writes the next script
MADE_TOOL_PREFIX = "my__"  # a saved script doesn't call saved scripts: no loops, no reach beyond what it declared


def not_from_code(name: str) -> bool:
    return name in NOT_FROM_CODE or name.startswith(MADE_TOOL_PREFIX)


MAX_CODE_RESULT = 400_000


async def call_as(caller: ToolCaller, name: str, args: Dict[str, Any], *, client: str = "api",
                  confirm: bool = False) -> Dict[str, Any]:
    """One tool call as the person, with every approval rule (tools API, CLI and Code Mode alike)."""
    from_code = client == CODE_CLIENT
    if from_code and not_from_code(name):
        raise ToolRefused(400, f"{name} can't be called from code.")
    specs, policy = await _permitted(caller)
    spec = specs.get(name)
    if spec is None:
        raise ToolRefused(404, f"There is no tool named {name} that you can use.")
    from src.core.tool_access import autonomy_context

    decision = approval_for(spec, pre_approved=policy.get("pre_approved") or (), args=args,
                            untrusted_content_seen=from_code, **(await autonomy_context(caller, spec.name, args, policy)))
    if decision == HAND_BACK:
        raise ToolRefused(403, "Only a person can do this, in Aicser.")
    if decision != ALLOW and (from_code or not confirm):
        if from_code:
            raise ToolRefused(409, f"{name} needs the person's approval: call it as a tool yourself, not from code.")
        preview = None
        if spec.preview is not None:
            try:
                preview = await spec.preview(caller, args)
            except ToolError as exc:
                raise ToolRefused(400, str(exc)) from exc
            except Exception as exc:
                logger.debug("Preview for %s failed: %s", name, exc)
        return {"status": "confirmation_required", "tool": name, "effect": describe(spec)["effect"],
                "preview": preview, "next": "Repeat the call with confirm: true once the person agrees."}
    try:
        result = await spec.handler(caller, args)
    except ToolError as exc:
        await _audit(caller, spec, "refused", client)
        raise ToolRefused(400, str(exc)) from exc
    if spec.verify is not None and isinstance(result, dict):
        try:
            missing = await spec.verify(caller, args, result)
            if missing:
                result = {**result, "not_applied": missing}
        except Exception as exc:
            logger.debug("Verify for %s failed: %s", name, exc)
    await _audit(caller, spec, "ok", client)
    out: Dict[str, Any] = {"status": "ok", "tool": name, "result": result}
    if isinstance(result, dict) and isinstance(result.get("undo"), dict):
        out["undo"] = result["undo"]
    if from_code:
        import json

        text = json.dumps(out, default=str)
        if len(text) > MAX_CODE_RESULT:
            out = {"status": "ok", "tool": name, "truncated": True, "result_head": text[:MAX_CODE_RESULT]}
    return out


async def info_as(caller: ToolCaller, name: str) -> Dict[str, Any]:
    specs, _policy = await _permitted(caller)
    spec = specs.get(name)
    if spec is None or not_from_code(name):
        raise ToolRefused(404, f"There is no tool named {name} that you can use.")
    return _public(spec, schema=True)


async def find_as(caller: ToolCaller, q: str, limit: int = 10) -> Dict[str, Any]:
    specs, _policy = await _permitted(caller)
    hits = await search_tools(q, specs.values(), limit=limit)
    return {"tools": [{**_public(s, schema=True), "score": score} for s, score in hits if not not_from_code(s.name)]}


@router.post("/{name}/call")
async def call_tool(name: str, body: Call, request: Request,
                    caller: ToolCaller = Depends(current_caller)) -> Dict[str, Any]:
    client = (request.headers.get("x-aicser-client") or "api")[:40]
    if client == CODE_CLIENT:
        client = "api"  # Code Mode is only the sandbox's own door, never a header someone sets
    try:
        return await call_as(caller, name, dict(body.arguments or {}), client=client, confirm=body.confirm)
    except ToolRefused as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post("/undo")
async def undo_change(body: Undo, caller: ToolCaller = Depends(current_caller)) -> Dict[str, Any]:
    """Take back a change a tool made, as the person (same checks as the change itself)."""
    handler = get_undo(body.handler)
    if handler is None:
        raise HTTPException(status_code=404, detail="That change can't be undone here.")
    try:
        return {"status": "ok", "result": await handler(caller, dict(body.args or {}))}
    except ToolError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
