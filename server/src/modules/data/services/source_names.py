"""A name for a new data source that doesn't repeat one already in its place."""

from __future__ import annotations

import re
import uuid
from typing import Any, Optional

from sqlalchemy import func, select

from src.db.session import async_session
from src.modules.data.models import DataSource


def next_free(name: str, taken: set) -> str:
    """``name``, or ``name (2)``, ``name (3)``… against names already taken (lower case)."""
    if name.lower() not in taken:
        return name
    base = re.sub(r" \(\d+\)$", "", name.strip()) or name
    n = 2
    while f"{base} ({n})".lower() in taken:
        n += 1
    return f"{base} ({n})"


async def unique_source_name(name: str, *, project_id: Optional[Any], user_id: Optional[Any]) -> str:
    """Unique among active sources in the same project, or among the person's own sources without a project."""
    base = re.sub(r" \(\d+\)$", "", name.strip()) or name
    if project_id:
        scope = DataSource.project_id == uuid.UUID(str(project_id))
    elif user_id:
        scope = DataSource.project_id.is_(None) & (DataSource.user_id == uuid.UUID(str(user_id)))
    else:
        return name
    async with async_session() as db:
        rows = (await db.execute(select(DataSource.name).where(
            scope, DataSource.is_active.isnot(False), func.lower(DataSource.name).startswith(base.lower(), autoescape=True)))).scalars().all()
    return next_free(name, {r.lower() for r in rows if r})
