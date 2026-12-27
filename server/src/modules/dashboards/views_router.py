"""Saved views API — /api/dashboards/{dashboard_id}/views (see views.py)."""

from __future__ import annotations

from typing import Any, Dict, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.authentication.helpers import extract_user_payload
from src.modules.authentication.rbac.guard import user_id_from_payload
from src.modules.dashboards import views as svc
from src.modules.dashboards.comments import authorize
from src.shared.middleware.rate_limiter import rate_limit

router = APIRouter()


class ViewCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=svc.MAX_NAME)
    state: Dict[str, Any] = Field(default_factory=dict)
    shared: bool = False
    is_default: bool = False


class ViewUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=svc.MAX_NAME)
    state: Optional[Dict[str, Any]] = None
    shared: Optional[bool] = None
    is_default: Optional[bool] = None


def _uid(current_token: dict) -> str:
    uid = user_id_from_payload(extract_user_payload(current_token))
    if not uid:
        raise HTTPException(status_code=401, detail="Sign in to save views.")
    return uid


@router.get("")
async def list_views(
    dashboard_id: UUID,
    db: AsyncSession = Depends(get_async_session),
    current_token: dict = Depends(JWTCookieBearer()),
):
    uid = _uid(current_token)
    await authorize(db, uid, dashboard_id)
    return {"views": await svc.list_views(db, dashboard_id, uid)}


@router.post("", status_code=201)
@rate_limit(requests_per_minute=30, bucket="dashboard_views")
async def create_view(
    dashboard_id: UUID,
    payload: ViewCreate,
    db: AsyncSession = Depends(get_async_session),
    current_token: dict = Depends(JWTCookieBearer()),
):
    uid = _uid(current_token)
    await authorize(db, uid, dashboard_id)
    if payload.shared:
        await authorize(db, uid, dashboard_id, "dashboard:edit")
    return await svc.create_view(db, dashboard_id, uid, name=payload.name, state=payload.state,
                                 shared=payload.shared, is_default=payload.is_default)


@router.patch("/{view_id}")
@rate_limit(requests_per_minute=30, bucket="dashboard_views")
async def update_view(
    dashboard_id: UUID,
    view_id: UUID,
    payload: ViewUpdate,
    db: AsyncSession = Depends(get_async_session),
    current_token: dict = Depends(JWTCookieBearer()),
):
    uid = _uid(current_token)
    await authorize(db, uid, dashboard_id)
    changes = payload.model_dump(exclude_none=True)
    if not changes:
        raise HTTPException(status_code=400, detail="Nothing to change.")
    if changes.get("shared"):
        await authorize(db, uid, dashboard_id, "dashboard:edit")
    return await svc.update_view(db, dashboard_id, view_id, uid, changes)


@router.delete("/{view_id}", status_code=204)
@rate_limit(requests_per_minute=30, bucket="dashboard_views")
async def delete_view(
    dashboard_id: UUID,
    view_id: UUID,
    db: AsyncSession = Depends(get_async_session),
    current_token: dict = Depends(JWTCookieBearer()),
):
    uid = _uid(current_token)
    await authorize(db, uid, dashboard_id)
    await svc.delete_view(db, dashboard_id, view_id, uid)
