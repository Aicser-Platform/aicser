"""A notice in people's inbox: a title, a message and where to go (a budget nearly used up, a limit reached).

Sent at most once per ``key`` per person, so a daily check can call it every day without repeating itself.
"""

from __future__ import annotations

import json
import logging
import uuid
from typing import Iterable, List, Optional

from sqlalchemy import text

from src.db.session import async_session

logger = logging.getLogger(__name__)

ADMIN_ROLES = ("org_owner", "org_admin")


async def org_admin_ids(organization_id: str) -> List[str]:
    """The organization's owners and admins (users.id)."""
    async with async_session() as db:
        rows = (await db.execute(text("""
            SELECT DISTINCT ur.user_id::text FROM user_roles ur JOIN roles r ON r.id = ur.role_id
            WHERE ur.organization_id = CAST(:o AS uuid) AND ur.project_id IS NULL AND ur.is_active
              AND NOT ur.is_deleted AND r.name = ANY(:roles)"""), {"o": organization_id, "roles": list(ADMIN_ROLES)})).scalars().all()
    return [str(r) for r in rows]


async def org_member_ids(organization_id: str, candidates: Iterable[str]) -> List[str]:
    """Which of these people are active members of the organization (any org-level role)."""
    ids = [str(c) for c in candidates if c]
    if not ids:
        return []
    async with async_session() as db:
        rows = (await db.execute(text("""
            SELECT DISTINCT ur.user_id::text FROM user_roles ur
            WHERE ur.organization_id = CAST(:o AS uuid) AND ur.is_active AND NOT ur.is_deleted
              AND ur.user_id::text = ANY(:ids)"""), {"o": organization_id, "ids": ids})).scalars().all()
    return [str(r) for r in rows]


async def send(recipients: Iterable[str], *, title: str, message: str, href: Optional[str], key: str) -> int:
    """One notice per person for this key (already sent: skipped). Returns how many were sent."""
    sent = 0
    async with async_session() as db:
        for rid in {str(r) for r in recipients if r}:
            seen = (await db.execute(text(
                "SELECT 1 FROM feed_notifications WHERE recipient_id = CAST(:r AS uuid) AND type = 'notice' "
                "AND metadata->>'key' = :k LIMIT 1"), {"r": rid, "k": key})).first()
            if seen:
                continue
            await db.execute(text(
                "INSERT INTO feed_notifications (id, recipient_id, type, metadata, is_read) "
                "VALUES (CAST(:id AS uuid), CAST(:r AS uuid), 'notice', CAST(:m AS jsonb), false)"),
                {"id": str(uuid.uuid4()), "r": rid,
                 "m": json.dumps({"kind": "notice", "key": key, "title": title, "message": message, "href": href})})
            sent += 1
        await db.commit()
    return sent


async def notify_org_admins(organization_id: str, *, title: str, message: str, href: Optional[str], key: str) -> int:
    try:
        return await send(await org_admin_ids(organization_id), title=title, message=message, href=href, key=key)
    except Exception:  # noqa: BLE001 - a notice that can't be sent never breaks the check that sends it
        logger.warning("notice to admins of %s not sent", organization_id, exc_info=True)
        return 0
