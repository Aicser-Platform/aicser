"""Saved views of a dashboard: what a person picked (parameters, filters, page) kept under a name.

A view is the person's own, or shared with everyone who can open the dashboard (sharing needs edit rights there).
Each person may mark one view as theirs to open with. ``clean_state`` is the one shape stored, rendered and sent
in schedules (``view_state``): it never carries anything but values the dashboard checks again when it runs.
"""

from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.modules.dashboards.models import DashboardView

MAX_VIEWS = 50
MAX_NAME = 120
MAX_STATE_BYTES = 20_000
MAX_FILTERS = 50


def clean_state(raw: Any) -> Dict[str, Any]:
    """The parts of a view state that are kept: parameter values, runtime filters and a page id."""
    state = raw if isinstance(raw, dict) else {}
    out: Dict[str, Any] = {}
    params = state.get("parameters")
    if isinstance(params, dict):
        kept = {}
        for key, value in list(params.items())[:100]:
            if not isinstance(key, str) or not key.isidentifier():
                continue
            values = value if isinstance(value, list) else [value]
            values = [v for v in values if isinstance(v, (str, int, float)) and not isinstance(v, bool)][:200]
            kept[key] = values
        if kept:
            out["parameters"] = kept
    filters = state.get("filters")
    if isinstance(filters, list):
        kept_filters = [
            {k: f[k] for k in ("field", "operator", "value", "type") if k in f}
            for f in filters[:MAX_FILTERS]
            if isinstance(f, dict) and isinstance(f.get("field"), str) and isinstance(f.get("operator"), str)
        ]
        if kept_filters:
            out["filters"] = kept_filters
    page = state.get("page_id")
    if isinstance(page, str) and 0 < len(page) <= 64:
        out["page_id"] = page
    if len(json.dumps(out, default=str)) > MAX_STATE_BYTES:
        raise HTTPException(status_code=422, detail="This view holds too many values to save.")
    return out


def _iso(dt: Optional[datetime]) -> Optional[str]:
    return dt.isoformat() if dt else None


def serialize(v: DashboardView, user_id: str) -> Dict[str, Any]:
    return {
        "id": str(v.id),
        "dashboard_id": str(v.dashboard_id),
        "name": v.name,
        "state": v.state or {},
        "shared": bool(v.shared),
        "is_default": bool(v.is_default) and str(v.user_id) == str(user_id),
        "mine": str(v.user_id) == str(user_id),
        "created_at": _iso(v.created_at),
        "updated_at": _iso(v.updated_at),
    }


def _name(raw: Any) -> str:
    name = " ".join(str(raw or "").split())[:MAX_NAME]
    if not name:
        raise HTTPException(status_code=422, detail="Give the view a name.")
    return name


async def list_views(db: AsyncSession, dashboard_id: UUID, user_id: str) -> List[Dict[str, Any]]:
    rows = (await db.execute(
        select(DashboardView)
        .where(DashboardView.dashboard_id == dashboard_id)
        .where((DashboardView.user_id == UUID(str(user_id))) | DashboardView.shared.is_(True))
        .order_by(DashboardView.name)
    )).scalars().all()
    return [serialize(v, user_id) for v in rows]


async def get_view(db: AsyncSession, dashboard_id: UUID, view_id: UUID, user_id: Optional[str]) -> DashboardView:
    """A view the person may open: their own or a shared one (``user_id`` None: system work, any view)."""
    v = await db.get(DashboardView, view_id)
    if not v or str(v.dashboard_id) != str(dashboard_id):
        raise HTTPException(status_code=404, detail="View not found.")
    if user_id is not None and not v.shared and str(v.user_id) != str(user_id):
        raise HTTPException(status_code=404, detail="View not found.")
    return v


async def _unset_default(db: AsyncSession, dashboard_id: UUID, user_id: str) -> None:
    await db.execute(
        update(DashboardView)
        .where(DashboardView.dashboard_id == dashboard_id, DashboardView.user_id == UUID(str(user_id)))
        .values(is_default=False)
    )


async def create_view(
    db: AsyncSession, dashboard_id: UUID, user_id: str, *, name: Any, state: Any, shared: bool, is_default: bool
) -> Dict[str, Any]:
    count = len((await db.execute(
        select(DashboardView.id).where(DashboardView.dashboard_id == dashboard_id,
                                       DashboardView.user_id == UUID(str(user_id)))
    )).all())
    if count >= MAX_VIEWS:
        raise HTTPException(status_code=422, detail=f"A dashboard keeps up to {MAX_VIEWS} views per person.")
    if is_default:
        await _unset_default(db, dashboard_id, user_id)
    v = DashboardView(dashboard_id=dashboard_id, user_id=UUID(str(user_id)), name=_name(name),
                      state=clean_state(state), shared=bool(shared), is_default=bool(is_default))
    db.add(v)
    await db.commit()
    await db.refresh(v)
    return serialize(v, user_id)


async def update_view(
    db: AsyncSession, dashboard_id: UUID, view_id: UUID, user_id: str, changes: Dict[str, Any]
) -> Dict[str, Any]:
    v = await get_view(db, dashboard_id, view_id, user_id)
    if str(v.user_id) != str(user_id):
        # Someone else's shared view: a person can only choose it as theirs to open with (by saving a copy).
        raise HTTPException(status_code=403, detail="Only the person who saved this view can change it.")
    if "name" in changes:
        v.name = _name(changes["name"])
    if "state" in changes:
        v.state = clean_state(changes["state"])
    if "shared" in changes:
        v.shared = bool(changes["shared"])
    if "is_default" in changes:
        if changes["is_default"]:
            await _unset_default(db, dashboard_id, user_id)
        v.is_default = bool(changes["is_default"])
    await db.commit()
    await db.refresh(v)
    return serialize(v, user_id)


async def delete_view(db: AsyncSession, dashboard_id: UUID, view_id: UUID, user_id: str) -> None:
    v = await get_view(db, dashboard_id, view_id, user_id)
    if str(v.user_id) != str(user_id):
        raise HTTPException(status_code=403, detail="Only the person who saved this view can delete it.")
    await db.delete(v)
    await db.commit()
