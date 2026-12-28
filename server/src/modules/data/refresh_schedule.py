"""Each data source's own refresh: a schedule, a moving date window, and how the last run went.

A run re-reads the source's structure, refreshes its materialized views and re-runs the dashboards that use it. Its
widgets can read the moving window as two marks: ``{{window_start}}`` (first day, inclusive) and ``{{window_end}}``
(the day after today, exclusive), e.g. ``[[ AND ordered_at >= {{window_start}} AND ordered_at < {{window_end}} ]]``.
A dashboard parameter with the same id wins. When a run fails, the organization's admins (and whoever set the
schedule) get one notice a day until it works again.
"""

from __future__ import annotations

import logging
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.modules.data.models import DataSource, DataSourceRefresh

logger = logging.getLogger(__name__)

MAX_WINDOW_DAYS = 3650
# A run that hasn't finished in this long is treated as lost (a worker that stopped) and may start again.
RUN_TIMEOUT = timedelta(hours=2)
# Behind by more than this many schedule gaps (or failed): the dashboard says the data may be out of date.
STALE_GAPS = 2
WINDOW_IDS = ("window_start", "window_end")


class RefreshSettingsError(ValueError):
    """A setting a person can fix; the message says how."""


def _zone(rule: Optional[Dict[str, Any]]):
    try:
        return ZoneInfo(str((rule or {}).get("tz") or "UTC"))
    except Exception:  # noqa: BLE001 - an unknown zone counts as UTC
        return timezone.utc


def window(window_days: Optional[int], rule: Optional[Dict[str, Any]] = None,
           now: Optional[datetime] = None) -> Optional[Dict[str, str]]:
    """The moving window as ISO dates: start (inclusive) and end (exclusive), in the schedule's time zone."""
    if not window_days or window_days <= 0:
        return None
    today: date = (now or datetime.now(timezone.utc)).astimezone(_zone(rule)).date()
    return {"start": (today - timedelta(days=int(window_days))).isoformat(),
            "end": (today + timedelta(days=1)).isoformat()}


def window_values(window_days: Optional[int], rule: Optional[Dict[str, Any]] = None,
                  now: Optional[datetime] = None) -> Dict[str, List[str]]:
    """The window as parameter values for widget SQL marks (empty when the source has none)."""
    w = window(window_days, rule, now)
    return {"window_start": [w["start"]], "window_end": [w["end"]]} if w else {}


def _gap_minutes(rule: Optional[Dict[str, Any]]) -> Optional[float]:
    if not rule:
        return None
    from src.shared.schedule_math import shortest_gap_minutes

    try:
        return shortest_gap_minutes(rule)
    except Exception:  # noqa: BLE001
        return None


def is_stale(row: Optional[DataSourceRefresh], now: Optional[datetime] = None) -> bool:
    """Whether the data may be out of date: the last run failed, or the schedule is well behind."""
    if row is None or not row.enabled or not row.rule:
        return False
    if row.status == "failed":
        return True
    gap = _gap_minutes(row.rule)
    if gap is None:
        return False
    if row.last_success_at is None:
        return False  # never ran yet: nothing to call stale
    now = now or datetime.now(timezone.utc)
    return now - row.last_success_at > timedelta(minutes=gap * STALE_GAPS)


def _iso(v: Optional[datetime]) -> Optional[str]:
    return v.isoformat() if v else None


def serialize(row: Optional[DataSourceRefresh], data_source_id: str, now: Optional[datetime] = None) -> Dict[str, Any]:
    if row is None:
        return {"data_source_id": data_source_id, "rule": None, "window_days": None, "window": None, "notify": True,
                "enabled": False, "next_run_at": None, "last_run_at": None, "last_success_at": None,
                "status": "idle", "failures": 0, "stale": False}
    return {
        "data_source_id": data_source_id,
        "rule": row.rule,
        "window_days": row.window_days,
        "window": window(row.window_days, row.rule, now),
        "notify": bool(row.notify),
        "enabled": bool(row.enabled),
        "next_run_at": _iso(row.next_run_at) if row.enabled and row.rule else None,
        "last_run_at": _iso(row.last_run_at),
        "last_success_at": _iso(row.last_success_at),
        "status": row.status or "idle",
        "failures": int(row.failures or 0),
        "stale": is_stale(row, now),
    }


async def get(db: AsyncSession, data_source_id: str) -> Optional[DataSourceRefresh]:
    return (await db.execute(select(DataSourceRefresh).where(
        DataSourceRefresh.data_source_id == str(data_source_id)))).scalars().first()


def clean_window(value: Any) -> Optional[int]:
    if value in (None, "", 0):
        return None
    try:
        days = int(value)
    except (TypeError, ValueError):
        raise RefreshSettingsError("The date window is a number of days.")
    if not 1 <= days <= MAX_WINDOW_DAYS:
        raise RefreshSettingsError(f"The date window is 1 to {MAX_WINDOW_DAYS} days.")
    return days


async def save(db: AsyncSession, source: DataSource, *, rule: Optional[Dict[str, Any]], window_days: Any,
               notify: bool = True, enabled: bool = True, user_id: Optional[str] = None,
               now: Optional[datetime] = None) -> DataSourceRefresh:
    """Set a source's refresh. A rule of None (or every: manual) means it refreshes only when someone asks.
    Raises RefreshSettingsError, RuleError or RunLimitError with a sentence a person can act on."""
    from src.core.run_limits import check_schedule
    from src.shared.schedule_math import clean_rule, next_from_rule

    now = now or datetime.now(timezone.utc)
    days = clean_window(window_days)
    effective = clean_rule(rule) if rule and rule.get("every") not in (None, "", "manual") else None
    org = str(source.organization_id) if source.organization_id else None
    if effective:
        await check_schedule(db, org, effective, kind="refresh", subject_id=str(source.id), enabled=enabled)
    row = await get(db, str(source.id))
    if row is None:
        row = DataSourceRefresh(data_source_id=str(source.id), status="idle", failures=0)
        db.add(row)
    row.organization_id = source.organization_id
    row.rule = effective
    row.window_days = days
    row.notify = bool(notify)
    row.enabled = bool(enabled)
    row.next_run_at = next_from_rule(effective, now) if effective and enabled else None
    if user_id:
        try:
            row.updated_by = uuid.UUID(str(user_id))
        except ValueError:
            pass
    row.updated_at = now
    await db.commit()
    await db.refresh(row)
    return row


async def rows_for(db: AsyncSession, source_ids: Iterable[Any]) -> Dict[str, DataSourceRefresh]:
    ids = sorted({str(s) for s in source_ids if s})
    if not ids:
        return {}
    try:
        rows = (await db.execute(select(DataSourceRefresh).where(DataSourceRefresh.data_source_id.in_(ids)))).scalars()
        return {r.data_source_id: r for r in rows}
    except Exception:  # noqa: BLE001 - before the table exists widgets still run, without a window
        logger.debug("data_source_refresh read skipped", exc_info=True)
        return {}


def run_values(row: Optional[DataSourceRefresh], now: Optional[datetime] = None) -> Dict[str, List[str]]:
    """What a widget on this source gets for its window marks."""
    return window_values(row.window_days, row.rule, now) if row is not None else {}


def stamp(row: Optional[DataSourceRefresh]) -> Optional[str]:
    """Changes with every successful refresh, so cached widget data from before it isn't served after it."""
    return _iso(row.last_success_at) if row is not None else None


async def freshness(db: AsyncSession, source_ids: Iterable[Any], now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """For a dashboard's badge: each of its sources' last refresh, next refresh and whether it may be out of date."""
    ids = sorted({str(s) for s in source_ids if s})
    if not ids:
        return []
    rows = await rows_for(db, ids)
    names = {str(i): n for i, n in (await db.execute(
        select(DataSource.id, DataSource.name).where(DataSource.id.in_(ids)))).all()}
    out = []
    for sid in ids:
        if sid not in names:
            continue
        info = serialize(rows.get(sid), sid, now)
        out.append({"data_source_id": sid, "name": names[sid], "last_success_at": info["last_success_at"],
                    "next_run_at": info["next_run_at"], "status": info["status"], "stale": info["stale"],
                    "scheduled": bool(info["enabled"] and info["rule"]), "window": info["window"]})
    return out


async def dispatch_due(db: AsyncSession, now: Optional[datetime] = None) -> List[str]:
    """Enqueue a run for every scheduled source whose time has come (one at a time per source)."""
    from sqlalchemy import or_

    from src.core.run_limits import can_start
    from src.shared.jobs.client import enqueue_job
    from src.shared.schedule_math import next_from_rule

    now = now or datetime.now(timezone.utc)
    due = (await db.execute(select(DataSourceRefresh).where(
        DataSourceRefresh.enabled.is_(True),
        DataSourceRefresh.rule.isnot(None),
        DataSourceRefresh.next_run_at.isnot(None),
        DataSourceRefresh.next_run_at <= now,
        or_(DataSourceRefresh.status != "running", DataSourceRefresh.last_run_at < now - RUN_TIMEOUT,
            DataSourceRefresh.last_run_at.is_(None)),
    ))).scalars().all()
    started: List[str] = []
    for row in due:
        try:
            row.next_run_at = next_from_rule(row.rule, now)
        except Exception:  # noqa: BLE001 - a rule that can't run any more turns the schedule off
            row.enabled, row.next_run_at = False, None
            await db.commit()
            continue
        ok, why = await can_start(db, str(row.organization_id) if row.organization_id else None, kind="refresh")
        if not ok:
            if why == "busy":
                row.next_run_at = now + timedelta(minutes=1)  # try again on the next tick
            await db.commit()
            continue
        row.status, row.last_run_at = "running", now
        await db.commit()
        if await enqueue_job("refresh_data_source_job", data_source_id=row.data_source_id):
            started.append(row.data_source_id)
        else:  # no queue (Redis down): give the slot back so the next tick tries again
            row.status, row.next_run_at = "idle", now + timedelta(minutes=1)
            await db.commit()
    return started


async def _steps(data_source_id: str) -> Dict[str, Any]:
    """Re-read the structure, refresh materialized views, re-run dependent dashboards. Raises on a failed step."""
    import importlib

    from src.modules.data.services.data_connectivity_service import DataConnectivityService
    from src.modules.data.services.materialized_view_refresh_service import refresh_all_materialized_views
    from src.shared.jobs.tasks import _fetch_fresh_schema, sync_artifacts_after_schema_change

    svc = DataConnectivityService()
    before = await svc.get_source_schema(data_source_id)
    old_schema = before.get("schema") if before.get("success") else None
    after = await _fetch_fresh_schema(svc, data_source_id)
    if not after.get("success"):
        raise RuntimeError("structure")
    changed = old_schema is not None and old_schema != after.get("schema")
    if changed:
        await sync_artifacts_after_schema_change({}, data_source_id, old_schema=old_schema,
                                                 new_schema=after.get("schema"))
    views = await refresh_all_materialized_views(data_source_id)
    if views.get("failed"):
        raise RuntimeError("views")
    dashboards: Dict[str, Any] = {}
    try:
        automation = importlib.import_module("src.modules.ai.services.artifact_automation_service")
        dashboards = await automation.refresh_all_dashboards_for_data_source(data_source_id)
    except ImportError:
        pass  # this edition re-runs widgets when they're opened
    return {"structure_changed": bool(changed), "views_refreshed": int(views.get("refreshed") or 0),
            "dashboards": int(dashboards.get("dashboards_found") or 0)}


STEP_WORDS = {"structure": "Couldn't reach the source to read its tables.",
              "views": "Some saved views on the source didn't refresh.",
              "other": "The refresh didn't finish."}


async def run(data_source_id: str, *, now: Optional[datetime] = None, steps=None) -> Dict[str, Any]:
    """Refresh one source now and record how it went; on failure tell the admins (once a day)."""
    from src.db.session import async_session

    fixed = now
    now = now or datetime.now(timezone.utc)
    async with async_session() as db:
        source = (await db.execute(select(DataSource).where(DataSource.id == str(data_source_id)))).scalars().first()
        if source is None or source.is_active is False:
            return {"success": False}
        row = await get(db, str(data_source_id))
        if row is None:
            row = DataSourceRefresh(data_source_id=str(data_source_id), organization_id=source.organization_id,
                                    status="idle", failures=0)
            db.add(row)
        row.status, row.last_run_at = "running", now
        await db.commit()
        name, org, owner = source.name, source.organization_id, row.updated_by
        notify = bool(row.notify)

    try:
        result = await (steps or _steps)(str(data_source_id))
        failed, reason = False, None
    except Exception as exc:  # noqa: BLE001 - recorded on the source and told to the admins below
        logger.warning("data source refresh failed for %s: %s", data_source_id, exc)
        result, failed = {}, True
        reason = STEP_WORDS.get(str(exc), STEP_WORDS["other"])

    finished = fixed or datetime.now(timezone.utc)
    async with async_session() as db:
        row = await get(db, str(data_source_id))
        if row is not None:
            row.status = "failed" if failed else "ok"
            row.failures = (int(row.failures or 0) + 1) if failed else 0
            if not failed:
                row.last_success_at = finished
            row.last_result = {**result, **({"reason": reason} if reason else {}),
                               "finished_at": finished.isoformat()}
            await db.commit()

    if failed and notify and org:
        await _tell_failure(str(org), str(data_source_id), name, reason, owner, now)
    return {"success": not failed, "data_source_id": str(data_source_id), **result,
            **({"reason": reason} if reason else {})}


async def _tell_failure(org: str, source_id: str, name: str, reason: Optional[str], owner: Any,
                        now: datetime) -> None:
    from src.modules.notifications import notices

    try:
        people = set(await notices.org_admin_ids(org))
        if owner:
            people.update(await notices.org_member_ids(org, [str(owner)]))
        await notices.send(
            people, title=f"{name} didn't refresh",
            message=f"{reason or STEP_WORDS['other']} Dashboards on it show the last data that loaded.",
            href=f"/data/sources/{source_id}",
            key=f"source-refresh:{source_id}:{now.date().isoformat()}",
        )
    except Exception:  # noqa: BLE001 - a notice that can't be sent never breaks the refresh record
        logger.warning("refresh failure notice for %s not sent", source_id, exc_info=True)
