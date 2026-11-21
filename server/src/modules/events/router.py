"""Event triggers over HTTP: list the events the platform publishes, see recent ones, and set what happens."""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Union

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from src.core import events as E
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.events import triggers as T

router = APIRouter()
Token = Union[str, dict]


async def _caller(token: Any):
    from src.db.session import async_session
    from src.modules.data.services.governed_sql import caller_from_token, resolve_organization

    caller = caller_from_token(token)
    async with async_session() as db:
        caller = await resolve_organization(caller, db)
    if not caller.organization_id:
        raise HTTPException(status_code=400, detail="Pick an organization first.")
    return caller


class TriggerIn(BaseModel):
    name: Optional[str] = Field(None, max_length=200)
    event_type: str = Field(..., max_length=80)
    conditions: List[Dict[str, Any]] = Field(default_factory=list, max_length=20)
    action: Dict[str, Any]
    enabled: bool = True


class TriggerPatch(BaseModel):
    name: Optional[str] = Field(None, max_length=200)
    event_type: Optional[str] = Field(None, max_length=80)
    conditions: Optional[List[Dict[str, Any]]] = Field(None, max_length=20)
    action: Optional[Dict[str, Any]] = None
    enabled: Optional[bool] = None


def _bad(exc: Exception) -> HTTPException:
    return HTTPException(status_code=400, detail=str(exc))


@router.get("/types")
async def event_types(current_token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """The events the platform publishes, with what each carries (for picking a trigger)."""
    return {"types": [{"type": k, **v} for k, v in E.EVENT_TYPES.items()]}


@router.get("/recent")
async def recent_events(type: Optional[str] = Query(None, max_length=80), limit: int = Query(50, ge=1, le=200),
                        current_token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """What happened lately in the organization."""
    caller = await _caller(current_token)
    return {"events": await T.recent_events(caller.organization_id, type, limit)}


@router.get("/triggers")
async def list_triggers(current_token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """The organization's triggers: when an event happens, what is done."""
    caller = await _caller(current_token)
    return {"triggers": await T.list_for(caller.organization_id)}


@router.post("/triggers", status_code=201)
async def create_trigger(body: TriggerIn, current_token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """When an event of this type happens and the conditions hold, start an agent task (as you) or send a message."""
    caller = await _caller(current_token)
    try:
        return await T.create(caller.organization_id, caller.user_id, body.model_dump(), caller.project_id)
    except T.TriggerError as exc:
        raise _bad(exc) from exc


async def _own_or_admin(caller: Any, trigger_id: str) -> Dict[str, Any]:
    try:
        t = await T.get(caller.organization_id, trigger_id)
    except (T.TriggerError, ValueError) as exc:
        raise HTTPException(status_code=404, detail="No such trigger.") from exc
    if t["created_by"] != str(caller.user_id):
        from src.modules.authentication.rbac.guard import require_permission

        await require_permission(caller.user_id, "org:edit", organization_id=caller.organization_id)
    return t


@router.patch("/triggers/{trigger_id}")
async def update_trigger(trigger_id: str, body: TriggerPatch, current_token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """Change a trigger, or turn it on or off (its maker or an organization admin)."""
    caller = await _caller(current_token)
    await _own_or_admin(caller, trigger_id)
    try:
        return await T.update(caller.organization_id, trigger_id, body.model_dump(exclude_none=True))
    except T.TriggerError as exc:
        raise _bad(exc) from exc


@router.delete("/triggers/{trigger_id}")
async def delete_trigger(trigger_id: str, current_token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    caller = await _caller(current_token)
    await _own_or_admin(caller, trigger_id)
    return {"deleted": await T.delete(caller.organization_id, trigger_id)}
