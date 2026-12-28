"""A data source's refresh — /data/data-sources/{data_source_id}/refresh (see refresh_schedule.py)."""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.data import refresh_schedule as svc
from src.modules.data.model_router import _require_data_source_access, _user_id_from_payload
from src.shared.middleware.rate_limiter import rate_limit

router = APIRouter()


class RefreshSettings(BaseModel):
    rule: Optional[Dict[str, Any]] = None
    window_days: Optional[int] = None
    notify: bool = True
    enabled: bool = True


@router.get("")
async def get_refresh(
    data_source_id: str,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    from src.modules.data.services.data_source_access_service import (
        DATA_SOURCE_PERMISSION_EDIT,
        DataSourceAccessService,
    )

    source = await _require_data_source_access(db, data_source_id, current_user)
    can_edit = await DataSourceAccessService.can_access(
        _user_id_from_payload(current_user), data_source_id, DATA_SOURCE_PERMISSION_EDIT,
        project_id=str(source.project_id) if source.project_id else None, session=db,
    )
    return {**svc.serialize(await svc.get(db, data_source_id), data_source_id), "can_edit": bool(can_edit)}


@router.put("")
@rate_limit(requests_per_minute=30, bucket="data_source_refresh")
async def set_refresh(
    data_source_id: str,
    payload: RefreshSettings,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    from src.core.run_limits import RunLimitError, http_error
    from src.shared.schedule_math import RuleError

    source = await _require_data_source_access(db, data_source_id, current_user, write=True)
    try:
        row = await svc.save(db, source, rule=payload.rule, window_days=payload.window_days, notify=payload.notify,
                             enabled=payload.enabled, user_id=_user_id_from_payload(current_user))
    except svc.RefreshSettingsError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (RuleError, RunLimitError) as exc:
        raise http_error(exc) from exc
    return {**svc.serialize(row, data_source_id), "can_edit": True}


@router.post("/run", status_code=202)
@rate_limit(requests_per_minute=6, bucket="data_source_refresh_run")
async def run_refresh(
    data_source_id: str,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    """Refresh now: queued for the worker, or run here when there's no queue."""
    from src.shared.jobs.client import enqueue_job

    await _require_data_source_access(db, data_source_id, current_user, write=True)
    row = await svc.get(db, data_source_id)
    if row is not None and row.status == "running":
        return {"queued": False, "running": True}
    if await enqueue_job("refresh_data_source_job", data_source_id=data_source_id):
        return {"queued": True, "running": False}
    result = await svc.run(data_source_id)
    return {"queued": False, "running": False, "success": bool(result.get("success")),
            **({"reason": result["reason"]} if result.get("reason") else {})}
