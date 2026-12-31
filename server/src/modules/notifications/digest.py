"""The morning digest: what waits for a person in My work (approvals, reviews, agents' questions, mentions,
reminders), for people who turned it on: by email, and on the chat apps they chose (Telegram first) where the
edition has them, at 08:00 in each person's own timezone. Nothing is sent when nothing waits, and nothing when what
waits is what they were already told (notifications.attention): a new item, or one that became due, sends it again;
what still waits after a week is said once more. Past due and due first."""

from __future__ import annotations

import logging
from typing import Any, Dict

import sqlalchemy as sa

from src.db.session import async_session

logger = logging.getLogger(__name__)
MAX_LINES = 12
DIGEST_HOUR = 8


async def send_digests(now: Any = None) -> Dict[str, Any]:
    from datetime import datetime, timedelta, timezone

    from src.core.config import settings
    from src.modules.notifications.inbox_service import build_inbox
    from src.modules.notifications.inbox_state import get_dismissed_tip_keys
    from src.modules.notifications.preferences import NOTIFICATION_PREFS_KEY, load_notification_prefs_merged
    from src.modules.pricing.feature_gate import get_user_organization_id
    from src.shared.transactional_email import send_transactional_email
    from src.modules.notifications import attention as A

    base = str(getattr(settings, "FRONTEND_URL", "") or "").rstrip("/")
    async with async_session() as db:
        # Preferences live in users.settings (JSON) under notification_preferences, itself a JSON string.
        rows = (await db.execute(sa.text(
            "SELECT CAST(id AS text), email, timezone FROM users WHERE settings ->> :k LIKE '%\"daily_digest\": true%'"),
            {"k": NOTIFICATION_PREFS_KEY})).all()
    now = now or datetime.now(timezone.utc)
    sent = 0
    for user_id, email, tz in rows:
        try:
            if A._local(now, tz).hour != DIGEST_HOUR:
                continue
            prefs = await load_notification_prefs_merged(str(user_id))
            if not prefs.get("daily_digest"):
                continue
            async with async_session() as db:
                org = await get_user_organization_id(str(user_id), db)
                items = await build_inbox(db, org_id=org, user_id=str(user_id), email=email,
                                          dismissed_tips=await get_dismissed_tip_keys(str(user_id)), prefs=prefs)
            needs = [i for i in items if i.needs_me]
            if not needs:
                continue
            today = A._local(now, tz).date().isoformat()
            needs.sort(key=lambda i: (0 if i.due_at and i.due_at[:10] <= today else 1, i.due_at or "9999"))
            fp = A.fingerprint(sorted((i.id, bool(i.due_at and i.due_at[:10] <= today)) for i in needs))
            if not await A.worth_it(user_id, "digest:daily", fp, again_after=timedelta(days=7), now=now):
                continue
            lines = [f"• {i.title}" + (f" (due {i.due_at[:10]})" if i.due_at else "") for i in needs[:MAX_LINES]]
            more = f"\n…and {len(needs) - MAX_LINES} more." if len(needs) > MAX_LINES else ""
            reached = False
            if email and prefs.get("email_notifications", True):
                await send_transactional_email([email], f"{_things(len(needs))} for you in Aicser",
                                               "\n".join(lines) + more + f"\n\nOpen My work: {base}/my-work\n\n"
                                               + A.why_line("digest", base))
                reached = True
            reached = await _to_chat_apps(user_id, len(needs), "\n".join(lines) + more, f"{base}/my-work",
                                          A.why_line("digest", base)) or reached
            if reached:
                sent += 1
                await A.noted(user_id, "digest:daily", fp, now=now)
        except Exception:  # noqa: BLE001 - one person's digest doesn't stop the rest
            logger.warning("digest failed for a user", exc_info=True)
    return {"sent": sent}


def _things(count: int) -> str:
    return "1 thing waits" if count == 1 else f"{count} things wait"


async def _to_chat_apps(user_id: str, count: int, lines: str, link: str, why: str = "") -> bool:
    """The same digest on the chat apps the person chose (EE). False when there are none or the edition has none."""
    try:
        from src.modules.agent.channel_chat import to_person
    except ImportError:
        return False
    try:
        tail = f"\n\n{why}" if why else ""
        return bool(await to_person(user_id, f"{_things(count)} for you today:\n{lines}\n\nMy work: {link}{tail}"))
    except Exception:  # noqa: BLE001 - the email still went
        logger.warning("digest not sent to chat apps", exc_info=True)
        return False
