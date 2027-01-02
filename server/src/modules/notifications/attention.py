"""Whether a reminder, digest or routine result is worth a person's attention right now.

Everything that reaches a person unasked (the morning digest, a routine's result, a failure, a shop's tips) asks here
first, so the rules are one and the same everywhere:

- **New, or nothing.** The same thing said again (same ``fingerprint`` for the same ``topic``) stays quiet until it
  changes, or until ``again_after`` has passed for something still open (a reminder of a waiting approval may come back
  after a day; the same routine answer never does).
- **What matters goes through.** ``value="high"`` (it blocks someone, money, security, a first failure) is never held
  back by the daily allowance or quiet hours. ``"normal"`` respects quiet hours; ``"low"`` (tips, suggestions) also
  shares a small daily allowance (``LOW_PER_DAY``).
- **Their hours.** Quiet hours are in the person's own timezone (``users.timezone``), 21:00 to 07:00 unless they set
  others (``quiet_hours`` setting: ``[start, end]``).
- **Their choice.** A topic family they muted (``muted_topics`` setting) is never sent, whatever its value.
- **What they act on.** Each family counts what was sent since the person last opened it (:func:`acted`, called
  where they open My work, a routine's task, …). After ``UNREAD_BEFORE_BACKOFF`` unopened, the next waits 2, 4, 8…
  days (at most ``MAX_BACKOFF_DAYS``); opening one brings the usual pace back. High value is never slowed.

State lives in the person's own settings (``attention_state``): only topic names, short fingerprints and times.
Nothing here sends anything; callers send and then call :func:`noted`.
"""

from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional, Tuple

logger = logging.getLogger(__name__)

STATE_KEY = "attention_state"
QUIET_KEY = "quiet_hours"
MUTED_KEY = "muted_topics"
DEFAULT_QUIET: Tuple[int, int] = (21, 7)
LOW_PER_DAY = 2
MAX_TOPICS = 300  # the oldest are forgotten first
VALUES = ("high", "normal", "low")
UNREAD_BEFORE_BACKOFF = 3
MAX_BACKOFF_DAYS = 14
# The families a person may mute (Settings › Notifications), as the settings page names them.
MUTABLE = ("digest", "routine", "routine_idle", "shop_tips", "app_changes")

# Why each kind of note came, said at its end with where to get fewer: no note arrives without a reason or a way out.
WHY = {
    "digest": "You get this because the morning summary of your work is on.",
    "routine": "You get this because this routine tells you what it finds.",
    "routine_idle": "You get this because you own this routine.",
    "shop_tips": "Tips come with your shop's daily report.",
    "app_changes": "You get this because you work in this app.",
}


def why_line(family: str, base: str = "") -> str:
    """The closing line of a note sent unasked: why it came, and where to turn that kind off."""
    where = f"{base.rstrip('/')}/settings/notifications" if base else "Settings › Notifications"
    return f"{WHY.get(family, 'You get this because of your notification settings.')} Fewer like this: {where}"


def fingerprint(*parts: Any) -> str:
    """A short, stable summary of what would be said: equal when nothing new would be said."""
    text = json.dumps(parts, sort_keys=True, default=str, ensure_ascii=False)
    return hashlib.sha256(" ".join(text.lower().split()).encode()).hexdigest()[:16]


def _family(topic: str) -> str:
    return topic.split(":", 1)[0]


def in_quiet_hours(local: datetime, quiet: Tuple[int, int] = DEFAULT_QUIET) -> bool:
    start, end = quiet
    h = local.hour
    return (start <= h or h < end) if start > end else (start <= h < end)


def decide(state: Dict[str, Any], topic: str, fp: str, *, value: str = "normal", now: Optional[datetime] = None,
           local: Optional[datetime] = None, quiet: Tuple[int, int] = DEFAULT_QUIET, muted: Any = (),
           again_after: Optional[timedelta] = None) -> Tuple[bool, str]:
    """(send?, why). Pure: the same state and inputs always give the same answer."""
    now = now or datetime.now(timezone.utc)
    value = value if value in VALUES else "normal"
    if _family(topic) in set(muted or ()) or topic in set(muted or ()):
        return False, "muted"
    last = (state.get("topics") or {}).get(topic) or {}
    if last.get("fp") == fp:
        at = _parse(last.get("at"))
        if again_after is None or at is None or now - at < again_after:
            return False, "nothing_new"
    unread = int((state.get("unread") or {}).get(_family(topic)) or 0)
    if value != "high" and unread >= UNREAD_BEFORE_BACKOFF:
        wait = timedelta(days=min(MAX_BACKOFF_DAYS, 2 ** (unread - UNREAD_BEFORE_BACKOFF + 1)))
        at = _parse((state.get("family_at") or {}).get(_family(topic)))
        if at is not None and now - at < wait:
            return False, "not_read"
    if value != "high" and local is not None and in_quiet_hours(local, quiet):
        return False, "quiet_hours"
    if value == "low":
        day = (local or now).date().isoformat()
        used = state.get("low", {})
        if used.get("day") == day and int(used.get("n") or 0) >= LOW_PER_DAY:
            return False, "enough_today"
    return True, "send"


def record(state: Dict[str, Any], topic: str, fp: str, *, value: str = "normal", now: Optional[datetime] = None,
           local: Optional[datetime] = None) -> Dict[str, Any]:
    """The state after sending ``topic``: what was said, when, and today's low-value count."""
    now = now or datetime.now(timezone.utc)
    topics = dict(state.get("topics") or {})
    topics[topic] = {"fp": fp, "at": now.isoformat()}
    if len(topics) > MAX_TOPICS:
        for old in sorted(topics, key=lambda k: topics[k].get("at") or "")[: len(topics) - MAX_TOPICS]:
            topics.pop(old, None)
    out = {**state, "topics": topics}
    fam = _family(topic)
    out["family_at"] = {**(state.get("family_at") or {}), fam: now.isoformat()}
    if value != "high":
        unread = dict(state.get("unread") or {})
        unread[fam] = int(unread.get(fam) or 0) + 1
        out["unread"] = unread
    if value == "low":
        day = (local or now).date().isoformat()
        used = state.get("low", {})
        out["low"] = {"day": day, "n": (int(used.get("n") or 0) if used.get("day") == day else 0) + 1}
    return out


def opened(state: Dict[str, Any], family: str) -> Dict[str, Any]:
    """The state after the person opened what ``family`` sends: back to the usual pace."""
    unread = dict(state.get("unread") or {})
    if not unread.get(family):
        return state
    unread[family] = 0
    return {**state, "unread": unread}


def _parse(value: Any) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(str(value)) if value else None
    except ValueError:
        return None


def _quiet(raw: Any) -> Tuple[int, int]:
    try:
        start, end = (json.loads(raw) if isinstance(raw, str) else raw) or DEFAULT_QUIET
        return int(start) % 24, int(end) % 24
    except (TypeError, ValueError):
        return DEFAULT_QUIET


async def _load(user_id: str) -> Tuple[Dict[str, Any], Tuple[int, int], list, Optional[str]]:
    import sqlalchemy as sa

    from src.db.session import async_session
    from src.modules.user.user_setting_repository import UserSettingRepository

    repo = UserSettingRepository()
    state_row, quiet_row, muted_row = (await repo.get_setting(user_id, STATE_KEY), await repo.get_setting(user_id, QUIET_KEY),
                                       await repo.get_setting(user_id, MUTED_KEY))
    try:
        state = json.loads(state_row.value) if state_row and state_row.value else {}
    except (TypeError, ValueError):
        state = {}
    try:
        muted = json.loads(muted_row.value) if muted_row and muted_row.value else []
    except (TypeError, ValueError):
        muted = []
    async with async_session() as db:
        tz = (await db.execute(sa.text("SELECT timezone FROM users WHERE id::text = :u"), {"u": str(user_id)})).scalar()
    return state, _quiet(quiet_row.value if quiet_row else None), muted if isinstance(muted, list) else [], tz


def _local(now: datetime, tz: Optional[str]) -> datetime:
    try:
        from zoneinfo import ZoneInfo

        return now.astimezone(ZoneInfo((tz or "UTC").replace(" ", "_")))
    except Exception:  # noqa: BLE001 - an unknown zone counts as UTC
        return now


async def worth_it(user_id: Optional[str], topic: str, fp: str, *, value: str = "normal",
                   again_after: Optional[timedelta] = None, now: Optional[datetime] = None) -> bool:
    """Whether to tell ``user_id`` about ``topic`` now. Unknown people (no id) are always told; a failure to read the
    state never hides something high-value."""
    if not user_id:
        return True
    now = now or datetime.now(timezone.utc)
    try:
        state, quiet, muted, tz = await _load(str(user_id))
    except Exception:  # noqa: BLE001
        logger.debug("attention state unreadable for a user", exc_info=True)
        return value == "high"
    ok, why = decide(state, topic, fp, value=value, now=now, local=_local(now, tz), quiet=quiet, muted=muted,
                     again_after=again_after)
    if not ok:
        logger.debug("held back %s: %s", topic, why)
    return ok


async def noted(user_id: Optional[str], topic: str, fp: str, *, value: str = "normal", now: Optional[datetime] = None) -> None:
    """Remember that ``topic`` was said, so the same thing isn't said again."""
    if not user_id:
        return
    now = now or datetime.now(timezone.utc)
    try:
        from src.modules.user.user_setting_repository import UserSettingRepository

        state, _, _, tz = await _load(str(user_id))
        new = record(state, topic, fp, value=value, now=now, local=_local(now, tz))
        await UserSettingRepository().set_setting(str(user_id), STATE_KEY, json.dumps(new))
    except Exception:  # noqa: BLE001 - at worst the same thing is said once more
        logger.debug("attention state not saved", exc_info=True)


async def acted(user_id: Optional[str], family: str) -> None:
    """The person opened what ``family`` sends (My work for the digest, a routine's task, …)."""
    if not user_id:
        return
    try:
        from src.modules.user.user_setting_repository import UserSettingRepository

        state, _, _, _ = await _load(str(user_id))
        new = opened(state, family)
        if new is not state:
            await UserSettingRepository().set_setting(str(user_id), STATE_KEY, json.dumps(new))
    except Exception:  # noqa: BLE001
        logger.debug("attention state not updated", exc_info=True)


async def get_settings(user_id: str) -> Dict[str, Any]:
    _, quiet, muted, tz = await _load(str(user_id))
    return {"quiet_hours": list(quiet), "muted": [m for m in muted if m in MUTABLE], "mutable": list(MUTABLE),
            "timezone": tz}


async def save_settings(user_id: str, quiet_hours: Optional[Any] = None, muted: Optional[Any] = None) -> Dict[str, Any]:
    from src.modules.user.user_setting_repository import UserSettingRepository

    repo = UserSettingRepository()
    if quiet_hours is not None:
        start, end = _quiet(quiet_hours)
        await repo.set_setting(str(user_id), QUIET_KEY, json.dumps([start, end]))
    if muted is not None:
        await repo.set_setting(str(user_id), MUTED_KEY, json.dumps(sorted({m for m in muted if m in MUTABLE})))
    return await get_settings(user_id)
