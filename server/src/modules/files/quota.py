"""Storage against the plan: one measure and one rule, used by the Drive and by billing alike.

What counts: every Drive file and version (from the web, Aicser Desktop, a file manager or an inbox, the bin included,
as Google Drive and OneDrive count theirs) and every uploaded data source, until deleted for good.

What is included: on Free, the plan's storage (``storage_limit_gb``), and nothing more is accepted. On paid plans, the
larger of the plan's storage and what its paid members bring (``PLATFORM_QUOTAS_PER_SEAT["storage_gb"]`` each,
pooled); past that, uploads still work and the extra is billed per GB-month (``PLATFORM_OVERAGE_PRICES``) with the
other platform usage (pricing/platform_usage.py). Enterprise plans and self-hosted servers have no limit.
"""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

_GB = 1024 ** 3

USED_SQL = """
    SELECT (SELECT COALESCE(SUM(size), 0) FROM workspace_files WHERE organization_id::text = :org)
         + (SELECT COALESCE(SUM(ds.size), 0) FROM data_sources ds JOIN projects p ON p.id = ds.project_id
            WHERE p.organization_id::text = :org AND ds.is_active AND COALESCE(p.is_deleted, false) = false)"""


async def used_bytes(db: AsyncSession, organization_id: str) -> int:
    return int((await db.execute(text(USED_SQL), {"org": str(organization_id)})).scalar() or 0)


def included_gb(plan: str, paid_seats: int) -> Optional[float]:
    """Storage included for a plan and its paid members (None: no limit)."""
    from src.modules.pricing.plans import get_plan_config

    base = get_plan_config(plan or "free").get("storage_limit_gb")
    if base is None or float(base) < 0:
        return None
    if (plan or "free") == "free":
        return float(base)
    try:
        from src.modules.pricing.plans import PLATFORM_QUOTAS_PER_SEAT

        per_seat = float(PLATFORM_QUOTAS_PER_SEAT.get("storage_gb") or 0)
    except ImportError:  # Community Edition: no per-member quotas
        per_seat = 0.0
    return max(float(base), per_seat * max(1, int(paid_seats or 0)))


async def _paid_seats(organization_id: str) -> int:
    try:
        from src.modules.pricing.seats import seat_counts

        counts = await seat_counts(str(organization_id))
        return int(counts.get("ai", 0)) + int(counts.get("platform", 0))
    except Exception:  # noqa: BLE001 - no seat data: the plan's own storage
        return 1


async def storage(db: AsyncSession, organization_id: Optional[str]) -> Dict[str, Any]:
    """Bytes used, bytes included (``limit_bytes``; None: no limit) and whether the limit refuses uploads (``hard``,
    Free only) or is billed past (paid plans)."""
    if not organization_id:
        return {"used_bytes": 0, "limit_bytes": None, "plan": None, "hard": False}
    from src.core.deployment_mode import is_self_host_deployment
    from src.modules.pricing.feature_gate import get_organization_plan

    used = await used_bytes(db, str(organization_id))
    if is_self_host_deployment():
        return {"used_bytes": used, "limit_bytes": None, "plan": None, "hard": False}
    plan = (await get_organization_plan(str(organization_id), db)) or "free"
    gb = included_gb(plan, await _paid_seats(str(organization_id)) if plan != "free" else 1)
    return {"used_bytes": used, "limit_bytes": None if gb is None else int(gb * _GB), "plan": plan,
            "hard": plan == "free" and gb is not None}


def _size(n: float) -> str:
    return f"{n / _GB:.1f} GB" if n >= _GB else f"{n / 1024 ** 2:.0f} MB"


async def ensure_room(db: AsyncSession, organization_id: Optional[str], extra_bytes: int) -> None:
    """Refuse (507) what would take a Free organization past its storage. Paid plans are billed past theirs."""
    s = await storage(db, organization_id)
    if s["hard"] and s["limit_bytes"] is not None and s["used_bytes"] + max(0, extra_bytes) > s["limit_bytes"]:
        raise HTTPException(status_code=507, detail=(
            f"Your Aicser storage is full ({_size(s['used_bytes'])} of {_size(s['limit_bytes'])} on the Free plan). "
            "Empty the bin, delete files, or move to a paid plan."))
