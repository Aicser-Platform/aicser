"""Drive storage against the plan: every upload and new version (from the web, Aicser Desktop, a file manager or an
inbox) counts, files in the bin included (as Google Drive and OneDrive count theirs), until they are deleted for good.
Free 5 GB, Pro 100 GB, Team 500 GB, Enterprise and self-hosted servers unlimited (``storage_limit_gb`` in the plans)."""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

_GB = 1024 ** 3


async def storage(db: AsyncSession, organization_id: Optional[str]) -> Dict[str, Any]:
    """Bytes used by the organization's Drive files and its plan's limit (``limit_bytes`` None: unlimited)."""
    if not organization_id:
        return {"used_bytes": 0, "limit_bytes": None, "plan": None}
    from src.modules.pricing.feature_gate import get_organization_plan
    from src.modules.pricing.plans import get_plan_config

    plan = (await get_organization_plan(str(organization_id), db)) or "free"
    limit_gb = get_plan_config(plan).get("storage_limit_gb")
    used = (await db.execute(text(
        "SELECT COALESCE(SUM(size), 0) FROM workspace_files WHERE organization_id = CAST(:o AS uuid)"),
        {"o": str(organization_id)})).scalar() or 0
    limit = None if limit_gb is None or float(limit_gb) < 0 else int(float(limit_gb) * _GB)
    return {"used_bytes": int(used), "limit_bytes": limit, "plan": plan}


def _size(n: float) -> str:
    return f"{n / _GB:.1f} GB" if n >= _GB else f"{n / 1024 ** 2:.0f} MB"


async def ensure_room(db: AsyncSession, organization_id: Optional[str], extra_bytes: int) -> None:
    """Refuse (507) what would take the organization past its plan's storage."""
    s = await storage(db, organization_id)
    if s["limit_bytes"] is not None and s["used_bytes"] + max(0, extra_bytes) > s["limit_bytes"]:
        raise HTTPException(status_code=507, detail=(
            f"Your Aicser storage is full ({_size(s['used_bytes'])} of {_size(s['limit_bytes'])} on the "
            f"{str(s['plan']).capitalize()} plan). Empty the bin, delete files, or move to a bigger plan."))
