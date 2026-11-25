"""Workbook load / id helpers shared by routers (avoids circular imports)."""
from __future__ import annotations

import uuid
from typing import Any, Optional, Union

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from src.modules.authentication.rbac.guard import require_permission
from src.modules.data.services.governed_sql import Caller
from src.shared.coediting import has_schedule
from src.modules.workbooks.models import Workbook


def workbook_uuid(value: Optional[str]) -> Optional[uuid.UUID]:
    if not value:
        return None
    try:
        return uuid.UUID(str(value))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid id") from exc


async def can_read_project_workbook(caller: Caller, project_id: Optional[uuid.UUID]) -> bool:
    try:
        await require_permission(
            caller.user_id,
            "query:execute",
            organization_id=caller.organization_id,
            project_id=str(project_id) if project_id else None,
        )
        return True
    except HTTPException:
        return False


async def load_workbook(
    db: AsyncSession,
    workbook_id: str,
    caller: Caller,
    *,
    write: Union[bool, str],
) -> Workbook:
    """``write=True``: the owner only; ``write="content"``: whoever may edit what is in it (may_edit)."""
    wb = await db.get(Workbook, workbook_uuid(workbook_id))
    if not wb or wb.is_deleted:
        raise HTTPException(status_code=404, detail="Workbook not found")
    if str(wb.user_id) == caller.user_id:
        return wb
    shared = wb.visibility in ("project", "project_edit") and (
        (wb.organization_id and caller.organization_id and str(wb.organization_id) == caller.organization_id)
        or (not wb.organization_id and not caller.organization_id)
    )
    if not shared or not await can_read_project_workbook(caller, wb.project_id):
        raise HTTPException(status_code=404, detail="Workbook not found")
    if write and (write != "content" or not await may_edit(db, wb, caller)):
        raise HTTPException(status_code=403, detail="Only the owner can change this workbook. Make a copy to edit it.")
    return wb


async def may_edit(db: AsyncSession, wb: Any, caller: Caller) -> bool:
    """The owner; and, when it is shared for editing, whoever may save work in its project."""
    if str(wb.user_id) == caller.user_id:
        return True
    if wb.visibility != "project_edit" or await has_schedule(db, "workbook", wb.id):
        return False  # a schedule runs it with the owner's access (src/shared/coediting.py)
    try:
        await require_permission(caller.user_id, "query:save", organization_id=caller.organization_id,
                                 project_id=str(wb.project_id) if wb.project_id else None)
        return True
    except HTTPException:
        return False
