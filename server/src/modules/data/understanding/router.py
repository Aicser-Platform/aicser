"""What Aicser understood about a connection: read it, run the pass again, accept or dismiss its suggestions.

Mounted at /data/data-sources/{data_source_id}/understanding. Reading takes view access to the connection;
running and accepting take edit access (the same rules as its joins and column meaning). Quality checks are
added through the catalog's own endpoint (its editor rule applies); here they are only cleared from the list.
"""

from __future__ import annotations

import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.data.understanding import service

router = APIRouter()


class AcceptBody(BaseModel):
    descriptions: Optional[List[str]] = Field(default=None, max_length=2000)
    dismiss_descriptions: bool = False
    checks_done: Optional[List[int]] = Field(default=None, max_length=200)
    dismiss_checks: bool = False
    changes_seen: bool = False


async def _access(db: AsyncSession, data_source_id: str, user: dict, write: bool):
    from src.modules.data.model_router import _require_data_source_access

    if not user:
        raise HTTPException(status_code=401, detail="Authentication required")
    return await _require_data_source_access(db, data_source_id, user, write=write)


async def _can_edit(db: AsyncSession, data_source_id: str, user: dict) -> bool:
    try:
        await _access(db, data_source_id, user, True)
        return True
    except HTTPException:
        return False


async def _live_joins(db: AsyncSession, joins: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The joins the pass found, with whether each is on now (someone may have changed it since)."""
    from src.modules.data.models import DataModelRelationship

    ids = []
    for j in joins:
        try:
            ids.append(uuid.UUID(str(j.get("id"))))
        except (TypeError, ValueError):
            continue
    if not ids:
        return []
    rows = (await db.execute(select(DataModelRelationship.id, DataModelRelationship.is_active).where(
        DataModelRelationship.id.in_(ids)))).all()
    on = {str(r[0]): bool(r[1]) for r in rows}
    return [{**j, "active": on[str(j["id"])]} for j in joins if str(j.get("id")) in on]


def _public(u: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in u.items() if k not in ("seen", "error")}


@router.get("")
async def get_understanding(data_source_id: str, db: AsyncSession = Depends(get_async_session),
                            current_user: dict = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    ds = await _access(db, data_source_id, current_user, False)
    u = service.understanding_of(ds.schema)
    if u.get("joins"):
        u["joins"] = await _live_joins(db, u["joins"])
    return {"understanding": _public(u), "can_edit": await _can_edit(db, data_source_id, current_user)}


@router.post("/run", status_code=202)
async def run_again(data_source_id: str, db: AsyncSession = Depends(get_async_session),
                    current_user: dict = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    await _access(db, data_source_id, current_user, True)
    await service.queue_understanding(data_source_id, "manual", defer_seconds=0, inline_fallback=True)
    return {"queued": True}


@router.post("/accept")
async def accept(data_source_id: str, body: AcceptBody, db: AsyncSession = Depends(get_async_session),
                 current_user: dict = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    await _access(db, data_source_id, current_user, True)
    out = await service.accept(data_source_id, descriptions=body.descriptions,
                               dismiss_descriptions=body.dismiss_descriptions, checks_done=body.checks_done,
                               dismiss_checks=body.dismiss_checks, changes_seen=body.changes_seen)
    if not out:
        raise HTTPException(status_code=404, detail="Data source not found")
    return {"accepted": out["accepted"], "understanding": _public(out["understanding"])}
