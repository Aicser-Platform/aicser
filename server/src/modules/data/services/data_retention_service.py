"""A plan's history window (data_history_days): uploaded files and AI conversations nobody used for that long are put
away, not deleted.

- What counts is the last use, not the day something was made.
- For GRACE_DAYS after a trial or a paid plan ends nothing is put away, so nobody loses work the night a trial ends.
- What was put away is remembered (retention_hidden) and comes back as soon as the plan's window reaches it again.
- Files leave storage only after KEEP_HIDDEN_DAYS put away. Conversations are never deleted here.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import sqlalchemy as sa
from sqlalchemy.ext.asyncio import AsyncSession

from src.modules.data.services.upload_datasource_storage_service import UploadDatasourceStorageService
from src.modules.pricing.feature_gate import get_organization_plan
from src.modules.pricing.plans import get_plan_limits
from src.shared.trial_grant import TRIAL_DAYS

logger = logging.getLogger(__name__)

GRACE_DAYS = 30
KEEP_HIDDEN_DAYS = 90

_USED = {
    "file": "GREATEST(x.created_at, COALESCE(x.updated_at, x.created_at), COALESCE(x.last_accessed, x.created_at))",
    "conversation": "GREATEST(x.created_at, COALESCE(x.updated_at, x.created_at))",
}
_TABLE = {"file": "data_sources", "conversation": "conversation"}
_ONLY = {"file": "AND x.type = 'file'", "conversation": "AND COALESCE(x.is_deleted, FALSE) = FALSE"}


class DataRetentionService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.storage = UploadDatasourceStorageService()

    async def cleanup_expired_file_sources(self, organization_id: Optional[str] = None) -> int:
        hidden = await self._run("file", organization_id)
        await self._remove_long_hidden_files()
        return hidden

    async def cleanup_expired_conversations(self, organization_id: Optional[str] = None) -> int:
        return await self._run("conversation", organization_id)

    async def restore_for(self, organization_id: Any) -> int:
        """Bring back what the organization's plan now covers (after an upgrade or a trial start)."""
        days = await self._window(str(organization_id))
        total = 0
        for kind in _TABLE:
            total += await self._restore(kind, str(organization_id), days)
        await self.db.commit()
        return total

    # ── one kind ─────────────────────────────────────────────────────────────

    async def _run(self, kind: str, organization_id: Optional[str]) -> int:
        try:
            query = "SELECT id FROM organizations" + (" WHERE id = :o" if organization_id else "")
            orgs = [str(r.id) for r in (await self.db.execute(sa.text(query), {"o": organization_id} if organization_id else {})).fetchall()]
            total = 0
            for org in orgs:
                days = await self._window(org)
                await self._restore(kind, org, days)
                if not days or await self._in_grace(org):
                    continue
                total += await self._hide(kind, org, datetime.now(timezone.utc) - timedelta(days=days))
            await self.db.commit()
            if total:
                logger.info("Retention: %s %s put away", total, kind)
            return total
        except Exception as exc:  # noqa: BLE001 - retried tomorrow; never half-applied
            logger.error("Retention (%s) failed: %s", kind, exc, exc_info=True)
            await self.db.rollback()
            return 0

    async def _window(self, org: str) -> Optional[int]:
        # The subscription decides the plan (organizations.plan_type isn't kept up to date).
        days = get_plan_limits(await get_organization_plan(org, self.db) or "free").get("data_history_days")
        return int(days) if days and int(days) > 0 else None

    async def _in_grace(self, org: str) -> bool:
        row = (await self.db.execute(sa.text(
            "SELECT trial_used_at, trial_ends_at, ends_at FROM organization_subscriptions WHERE organization_id = CAST(:o AS uuid) LIMIT 1"),
            {"o": org})).mappings().first()
        if not row:
            return False
        ended: List[datetime] = [row[k] for k in ("trial_ends_at", "ends_at") if row[k]]
        if row["trial_used_at"]:
            ended.append(row["trial_used_at"] + timedelta(days=TRIAL_DAYS))
        now = datetime.now(timezone.utc)
        return any((e if e.tzinfo else e.replace(tzinfo=timezone.utc)) + timedelta(days=GRACE_DAYS) > now for e in ended)

    async def _hide(self, kind: str, org: str, cutoff: datetime) -> int:
        result = await self.db.execute(sa.text(f"""
            WITH old AS (
                SELECT x.id, {_USED[kind]} AS used FROM {_TABLE[kind]} x JOIN projects p ON p.id = x.project_id
                WHERE CAST(p.organization_id AS text) = :o AND COALESCE(x.is_active, TRUE) {_ONLY[kind]}
            ), put AS (
                INSERT INTO retention_hidden (kind, item_id, organization_id, last_used)
                SELECT :k, CAST(id AS text), CAST(:o AS uuid), used FROM old WHERE used < :cutoff
                ON CONFLICT (kind, item_id) DO UPDATE SET hidden_at = now(), last_used = EXCLUDED.last_used
                RETURNING item_id
            )
            UPDATE {_TABLE[kind]} SET is_active = FALSE WHERE CAST(id AS text) IN (SELECT item_id FROM put)
        """), {"o": org, "k": kind, "cutoff": cutoff})
        return result.rowcount or 0

    async def _restore(self, kind: str, org: str, days: Optional[int]) -> int:
        since = datetime.now(timezone.utc) - timedelta(days=days) if days else None
        result = await self.db.execute(sa.text(f"""
            WITH back AS (
                DELETE FROM retention_hidden WHERE kind = :k AND organization_id = CAST(:o AS uuid)
                AND (CAST(:since AS timestamptz) IS NULL OR last_used >= :since) RETURNING item_id
            )
            UPDATE {_TABLE[kind]} SET is_active = TRUE WHERE CAST(id AS text) IN (SELECT item_id FROM back)
        """), {"o": org, "k": kind, "since": since})
        return result.rowcount or 0

    async def _remove_long_hidden_files(self) -> None:
        rows = (await self.db.execute(sa.text("""
            SELECT h.item_id, d.file_path, d.project_id FROM retention_hidden h LEFT JOIN data_sources d ON CAST(d.id AS text) = h.item_id
            WHERE h.kind = 'file' AND h.hidden_at < :before LIMIT 500
        """), {"before": datetime.now(timezone.utc) - timedelta(days=KEEP_HIDDEN_DAYS)})).fetchall()
        for row in rows:
            if row.file_path and row.project_id:
                try:
                    await self.storage.delete_file(row.file_path, str(row.project_id))
                except Exception as exc:  # noqa: BLE001 - tried again tomorrow
                    logger.warning("Retention: file of %s not removed: %s", row.item_id, exc)
                    continue
            await self.db.execute(sa.text("DELETE FROM retention_hidden WHERE kind = 'file' AND item_id = :i"), {"i": row.item_id})
        await self.db.commit()


async def hidden_counts(db: AsyncSession, organization_id: Any) -> Dict[str, int]:
    """What a longer history window would bring back."""
    rows = (await db.execute(sa.text("SELECT kind, count(*) AS n FROM retention_hidden WHERE organization_id = CAST(:o AS uuid) GROUP BY kind"),
                             {"o": str(organization_id)})).fetchall()
    return {r.kind: int(r.n) for r in rows}
