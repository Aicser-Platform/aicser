"""Notebooks and sheets that others may edit: whose access their code and queries run with.

Scheduled runs, and runs people start on a shared file, use the owner's access. Once somebody else can write what
runs, that would hand them the owner's access, so:

- a file that runs on a schedule can't be shared for editing, and one shared for editing can't be scheduled;
- from the first time it is shared for editing, a run someone starts uses that person's own access (a run the owner
  starts stays the owner's). This stays so after editing is taken back: what others wrote may still be in it. The
  owner may schedule it again then, which is their decision to run what is in it.
"""

from __future__ import annotations

import uuid
from typing import Any, Optional

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

SHARED_FOR_EDITING = "shared_for_editing"  # the audit event, and the mark
_TABLES = {"notebook": ("notebook_schedules", "notebook_audit_events", "notebook_id"),
           "workbook": ("workbook_schedules", "workbook_audit_events", "workbook_id")}


async def has_schedule(db: AsyncSession, kind: str, item_id: Any) -> bool:
    table, _, column = _TABLES[kind]
    if not await db.scalar(text("SELECT to_regclass(:t) IS NOT NULL"), {"t": table}):
        return False  # Community edition
    return bool(await db.scalar(text(f"SELECT 1 FROM {table} WHERE {column} = :i AND enabled LIMIT 1"), {"i": item_id}))


async def ever_shared_for_editing(db: AsyncSession, kind: str, item: Any) -> bool:
    if item.visibility == "project_edit":
        return True
    _, table, column = _TABLES[kind]
    return bool(await db.scalar(text(f"SELECT 1 FROM {table} WHERE {column} = :i AND action = :a LIMIT 1"),
                                {"i": item.id, "a": SHARED_FOR_EDITING}))


async def runs_as(db: AsyncSession, kind: str, item: Any, trigger: str, actor_id: Optional[uuid.UUID]) -> Any:
    """Whose access a run uses: the owner's, or whoever started it when others may have written what runs."""
    if trigger == "schedule" or actor_id is None or str(actor_id) == str(item.user_id):
        return item.user_id
    return actor_id if await ever_shared_for_editing(db, kind, item) else item.user_id
