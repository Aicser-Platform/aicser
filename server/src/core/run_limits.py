"""Limits on what runs by itself: how often, how many schedules, how many at once, and a monthly compute budget.

One place for every scheduled kind (assistants, workflows, notebooks, workbooks, pipelines, alerts), so the rule is
the same wherever a person sets a schedule:

- **How often**: the shortest time between two runs, per plan (Free daily, Pro hourly, Team 15 min, Enterprise 1 min).
- **How many**: active schedules per organization, per plan.
- **At once**: scheduled runs of one organization running at the same time; the rest wait their turn.
- **Budget**: run minutes this month against what the plan includes. An admin chooses what happens at the cap:
  tell admins and keep running (billed as overage, up to OVERAGE_CEILING times what's included), or pause scheduled
  runs until next month. Free plans always pause. Runs a person starts by hand go ahead, except on Free,
  where they count toward the same minutes and stop at them too.

Self-hosted and Community installs are not metered: the plan limits don't apply, and an admin can still set the
same controls (env AISER_RUN_*) to protect their own hardware.
"""
from __future__ import annotations

import logging
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import text

logger = logging.getLogger(__name__)

UNLIMITED = -1

# Per plan. run_minutes is what the organization gets per paid seat each month (pooled), as on the price page.
PLAN_RUN_LIMITS: Dict[str, Dict[str, int]] = {
    "free": {"min_interval_minutes": 1440, "active_schedules": 3, "concurrent_runs": 1, "run_minutes_per_seat": 60},
    "pro": {"min_interval_minutes": 60, "active_schedules": 20, "concurrent_runs": 2, "run_minutes_per_seat": 300},
    "team": {"min_interval_minutes": 15, "active_schedules": 200, "concurrent_runs": 5, "run_minutes_per_seat": 300},
    "enterprise": {"min_interval_minutes": 1, "active_schedules": UNLIMITED, "concurrent_runs": 20,
                   "run_minutes_per_seat": 300},
}
_PLAN_RANK = ("free", "pro", "team", "enterprise")
BUDGET_ACTIONS = ("notify", "pause")
WARN_AT = (0.8, 1.0)
OVERAGE_CEILING = 3  # paid plans: scheduled runs stop at this many times the included minutes


class RunLimitError(Exception):
    """A schedule or run the plan doesn't allow. `status` is the HTTP status to answer with."""

    def __init__(self, message: str, *, status: int = 402, code: str = "run_limit"):
        super().__init__(message)
        self.message, self.status, self.code = message, status, code


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, "") or default)
    except ValueError:
        return default


def _metered() -> bool:
    from src.core.deployment_mode import is_self_host_deployment
    from src.core.edition import is_ee_enabled

    return is_ee_enabled() and not is_self_host_deployment()


def _rank(plan: Optional[str]) -> str:
    p = (plan or "free").lower()
    if p in PLAN_RUN_LIMITS:
        return p
    if p.startswith("sandbox"):
        return "team"
    return "free"


async def _plan(db, org: str) -> str:
    from src.modules.pricing.feature_gate import get_organization_plan

    try:
        return _rank(await get_organization_plan(str(org), db))
    except Exception as exc:  # noqa: BLE001 - an unknown plan gets the Free limits, never none
        logger.info("Plan lookup failed for %s: %s", org, exc)
        return "free"


async def _billable(db, org: str) -> bool:
    """Whether overage can be charged: a paid plan, not Free or a sandbox."""
    from src.modules.pricing.feature_gate import get_organization_plan

    try:
        return (await get_organization_plan(str(org), db)) in ("pro", "team", "enterprise", "shop")
    except Exception:  # noqa: BLE001
        return False


async def _settings(db, org: str) -> Dict[str, Any]:
    try:
        async with db.begin_nested():
            row = (await db.execute(text("SELECT settings FROM organizations WHERE id::text = :o"), {"o": str(org)})).first()
        return dict((row[0] if row else None) or {})
    except Exception:  # noqa: BLE001
        return {}


def budget_of(settings: Dict[str, Any]) -> Dict[str, Any]:
    b = dict(settings.get("run_budget") or {})
    action = b.get("at_cap") if b.get("at_cap") in BUDGET_ACTIONS else "notify"
    cap = b.get("cap_minutes")
    try:
        cap = int(cap) if cap not in (None, "") else None
    except (TypeError, ValueError):
        cap = None
    return {"at_cap": action, "cap_minutes": cap if cap and cap > 0 else None}


def _per_seat(plan: str) -> int:
    """Run minutes per paid seat: the price page's figure (PLATFORM_QUOTAS_PER_SEAT) for paid plans."""
    if plan != "free":
        try:
            from src.modules.pricing.plans import PLATFORM_QUOTAS_PER_SEAT

            return int(PLATFORM_QUOTAS_PER_SEAT.get("run_minutes") or PLAN_RUN_LIMITS[plan]["run_minutes_per_seat"])
        except Exception:  # noqa: BLE001 - CE pricing has no seat quotas
            pass
    return PLAN_RUN_LIMITS[plan]["run_minutes_per_seat"]


async def limits_for(db, org: Optional[str]) -> Dict[str, Any]:
    """The limits that apply to this organization now, with the budget an admin set."""
    if not org or not _metered():
        out = {
            "plan": None, "metered": False,
            "min_interval_minutes": _env_int("AISER_RUN_MIN_INTERVAL_MINUTES", 1),
            "active_schedules": _env_int("AISER_RUN_MAX_SCHEDULES", UNLIMITED),
            "concurrent_runs": _env_int("AISER_RUN_CONCURRENCY", 8),
            "included_minutes": UNLIMITED,
        }
        out.update(budget_of(await _settings(db, org)) if org else budget_of({}))
        return out
    plan = await _plan(db, org)
    base = PLAN_RUN_LIMITS[plan]
    seats = 1
    try:
        from src.modules.pricing.seats import seat_counts

        counts = await seat_counts(str(org))
        seats = max(1, int(counts.get("ai", 0)) + int(counts.get("platform", 0)))
    except Exception:  # noqa: BLE001 - CE or no seats table: one seat
        pass
    out = {"plan": plan, "metered": True, "min_interval_minutes": base["min_interval_minutes"],
           "active_schedules": base["active_schedules"], "concurrent_runs": base["concurrent_runs"],
           "included_minutes": _per_seat(plan) * seats, "seats": seats, "billable": await _billable(db, org)}
    out.update(budget_of(await _settings(db, org)))
    return out


def next_plan_for(limit: str, value: float) -> Optional[str]:
    """The cheapest plan that allows this value, for the upgrade line."""
    for plan in _PLAN_RANK:
        allowed = PLAN_RUN_LIMITS[plan][limit]
        if limit == "min_interval_minutes" and allowed <= value:
            return plan
        if limit != "min_interval_minutes" and (allowed == UNLIMITED or allowed >= value):
            return plan
    return None


# ── Counting ────────────────────────────────────────────────────────────────────────────────

# kind -> SQL counting this organization's enabled schedules. Each excludes one row being edited (:skip).
_ACTIVE_SQL: Dict[str, str] = {
    "agent": "SELECT count(*) FROM agent_schedules WHERE organization_id::text = :o AND enabled AND id::text <> :skip",
    "notebook": "SELECT count(*) FROM notebook_schedules s JOIN notebooks n ON n.id = s.notebook_id "
                "WHERE n.organization_id::text = :o AND s.enabled AND NOT COALESCE(n.is_deleted, false) AND n.id::text <> :skip",
    "workbook": "SELECT count(*) FROM workbook_schedules s JOIN workbooks w ON w.id = s.workbook_id "
                "WHERE w.organization_id::text = :o AND s.enabled AND NOT COALESCE(w.is_deleted, false) AND w.id::text <> :skip",
    "pipeline": "SELECT count(*) FROM data_pipelines WHERE organization_id::text = :o AND enabled "
                "AND NOT COALESCE(is_deleted, false) AND (schedule_cron IS NOT NULL OR options ? 'schedule_rule') AND id::text <> :skip",
    "workflow": "SELECT count(*) FROM agent_workflows WHERE organization_id::text = :o AND trigger_type = 'schedule' "
                "AND status = 'on' AND deleted_at IS NULL AND id::text <> :skip",
    "sync": "SELECT count(*) FROM drive_links WHERE organization_id::text = :o AND enabled AND deleted_at IS NULL "
            "AND schedule <> 'manual' AND id::text <> :skip",
    "model": "SELECT count(*) FROM ml_models WHERE organization_id::text = :o AND NOT COALESCE(is_deleted, false) AND id::text <> :skip "
             "AND (COALESCE(settings->'ops'->>'retrain', 'off') <> 'off' OR COALESCE(settings->'ops'->'score'->>'schedule', 'off') <> 'off')",
    "decision": "SELECT count(*) FROM ai_decision_definitions WHERE organization_id::text = :o AND is_active "
                "AND COALESCE(output->>'schedule', 'off') <> 'off' AND id::text <> :skip",
    "refresh": "SELECT count(*) FROM data_source_refresh WHERE organization_id::text = :o AND enabled AND rule IS NOT NULL "
               "AND data_source_id <> :skip",
}

# kind -> SQL summing this organization's run minutes since :since.
_MINUTES_SQL: Dict[str, str] = {
    "pipeline": "SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (finished_at - started_at))), 0) / 60.0 FROM data_ingestion_jobs "
                "WHERE organization_id::text = :o AND started_at >= :since AND started_at < :until AND finished_at IS NOT NULL",
    "notebook": "SELECT COALESCE(SUM(r.duration_ms), 0) / 60000.0 FROM notebook_runs r JOIN notebooks n ON n.id = r.notebook_id "
                "WHERE n.organization_id::text = :o AND r.created_at >= :since AND r.created_at < :until",
    "workbook": "SELECT COALESCE(SUM(r.duration_ms), 0) / 60000.0 FROM workbook_runs r JOIN workbooks w ON w.id = r.workbook_id "
                "WHERE w.organization_id::text = :o AND r.created_at >= :since AND r.created_at < :until",
    "quality": "SELECT COALESCE(SUM(r.duration_ms), 0) / 60000.0 FROM catalog_quality_results r "
               "JOIN catalog_quality_tests t ON t.id = r.test_id WHERE t.organization_id::text = :o AND r.ran_at >= :since AND r.ran_at < :until",
    "model": "SELECT COALESCE(SUM(v.duration_ms), 0) / 60000.0 FROM ml_model_versions v JOIN ml_models m ON m.id = v.model_id "
             "WHERE m.organization_id::text = :o AND v.created_at >= :since AND v.created_at < :until",
}
# Assistant and workflow runs are paid in AI credits, so they count toward "at once" but not run minutes.

# kind -> SQL: how many of this organization's runs are running now.
_RUNNING_SQL: Dict[str, str] = {
    "pipeline": "SELECT count(*) FROM data_ingestion_jobs WHERE organization_id::text = :o AND status IN ('running', 'queued') "
                "AND created_at > now() - interval '6 hours'",
    "notebook": "SELECT count(*) FROM notebook_runs r JOIN notebooks n ON n.id = r.notebook_id WHERE n.organization_id::text = :o "
                "AND r.status IN ('queued', 'running') AND r.created_at > now() - interval '6 hours'",
    "workbook": "SELECT count(*) FROM workbook_runs r JOIN workbooks w ON w.id = r.workbook_id WHERE w.organization_id::text = :o "
                "AND r.status IN ('queued', 'running') AND r.created_at > now() - interval '6 hours'",
    "agent": "SELECT count(*) FROM agent_runs WHERE organization_id::text = :o AND status IN ('running', 'queued') "
             "AND trigger IN ('schedule', 'workflow', 'incident') AND created_at > now() - interval '6 hours'",
}


async def _scalar(db, sql: str, params: Dict[str, Any]) -> float:
    try:
        # A savepoint, so a failed count never rolls back the caller's own pending changes.
        async with db.begin_nested():
            return float((await db.execute(text(sql), params)).scalar() or 0)
    except Exception as exc:  # noqa: BLE001 - a table this edition doesn't have counts as 0
        logger.debug("run_limits query skipped: %s", exc)
        return 0.0


def month_start(now: Optional[datetime] = None) -> datetime:
    now = now or datetime.now(timezone.utc)
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


async def active_schedules(db, org: str, skip: Optional[str] = None) -> Dict[str, int]:
    return {k: int(await _scalar(db, q, {"o": str(org), "skip": str(skip or "")})) for k, q in _ACTIVE_SQL.items()}


async def minutes_used(db, org: str, since: Optional[datetime] = None, until: Optional[datetime] = None) -> Dict[str, float]:
    since = since or month_start()
    until = until or datetime.now(timezone.utc)
    return {k: round(await _scalar(db, q, {"o": str(org), "since": since, "until": until}), 2) for k, q in _MINUTES_SQL.items()}


async def running_now(db, org: str) -> int:
    return int(sum([await _scalar(db, q, {"o": str(org)}) for q in _RUNNING_SQL.values()]))


async def typical_minutes(db, kind: str, subject_id: Optional[str]) -> Optional[float]:
    """Median minutes of this item's last 20 finished runs, to estimate what a schedule will cost."""
    sql = {
        "notebook": "SELECT duration_ms / 60000.0 FROM notebook_runs WHERE notebook_id::text = :s AND duration_ms IS NOT NULL ORDER BY created_at DESC",
        "workbook": "SELECT duration_ms / 60000.0 FROM workbook_runs WHERE workbook_id::text = :s AND duration_ms IS NOT NULL ORDER BY created_at DESC",
        "pipeline": "SELECT EXTRACT(EPOCH FROM (finished_at - started_at)) / 60.0 FROM data_ingestion_jobs "
                    "WHERE pipeline_id::text = :s AND finished_at IS NOT NULL ORDER BY started_at DESC",
        "model": "SELECT duration_ms / 60000.0 FROM ml_model_versions WHERE model_id::text = :s AND duration_ms IS NOT NULL ORDER BY created_at DESC",
    }.get(kind)
    if not sql or not subject_id:
        return None
    try:
        async with db.begin_nested():
            rows = (await db.execute(text(f"{sql} LIMIT 20"), {"s": str(subject_id)})).scalars().all()
    except Exception:  # noqa: BLE001
        return None
    vals = sorted(float(v) for v in rows if v is not None)
    return round(vals[len(vals) // 2], 2) if vals else None


# ── Checks ──────────────────────────────────────────────────────────────────────────────────

def _fmt_minutes(m: float) -> str:
    if m >= 1440 and m % 1440 == 0:
        d = int(m // 1440)
        return "once a day" if d == 1 else f"every {d} days"
    if m >= 60 and m % 60 == 0:
        h = int(m // 60)
        return "every hour" if h == 1 else f"every {h} hours"
    return f"every {int(m)} minutes"


async def check_schedule(db, org: Optional[str], rule: Dict[str, Any], *, kind: str, subject_id: Optional[str] = None,
                         enabled: bool = True) -> Dict[str, Any]:
    """Raise RunLimitError when the plan doesn't allow this schedule; otherwise return the estimate for it."""
    from src.shared.schedule_math import runs_in, shortest_gap_minutes

    limits = await limits_for(db, org)
    gap = shortest_gap_minutes(rule)
    if enabled and gap is not None and gap < limits["min_interval_minutes"]:
        plan = next_plan_for("min_interval_minutes", gap) if limits["metered"] else None
        more = f" Runs this often are on the {plan.title()} plan." if plan else ""
        raise RunLimitError(f"Your plan runs things at most {_fmt_minutes(limits['min_interval_minutes'])}.{more}",
                            code="min_interval")
    if enabled and org and limits["active_schedules"] != UNLIMITED:
        active = sum((await active_schedules(db, org, skip=subject_id)).values())
        if active + 1 > limits["active_schedules"]:
            plan = next_plan_for("active_schedules", active + 1) if limits["metered"] else None
            more = f" The {plan.title()} plan allows more." if plan else ""
            raise RunLimitError(f"Your organization already has {active} schedules, the most your plan allows. "
                                f"Turn one off first.{more}", code="active_schedules")
    per_month = runs_in(rule, 30)
    typical = await typical_minutes(db, kind, subject_id)
    return {"runs_per_month": per_month, "typical_minutes": typical,
            "minutes_per_month": round(per_month * typical, 1) if typical is not None else None,
            "limits": limits}


def stop_at(limits: Dict[str, Any]) -> Optional[int]:
    """The run minutes at which scheduled runs stop until next month, or None for never.

    An admin's "pause" stops at their budget (or the plan's minutes). Without it, hosted organizations still stop: Free
    and sandbox plans, which can't be billed for more, at what's included; paid plans at OVERAGE_CEILING times it, so
    a runaway schedule can't run up an open-ended bill. An admin who sets a higher budget raises that ceiling."""
    included = limits["included_minutes"] if limits.get("metered") else None
    budget = limits.get("cap_minutes")
    if limits.get("at_cap") == "pause":
        stop = budget or included
    elif included is None:
        return None
    else:
        stop = included * OVERAGE_CEILING
        if budget:
            stop = max(stop, budget)
    if included is not None and not limits.get("billable", True):
        stop = min(stop, included) if stop else included
    return stop


async def check_person_run(db, org: Optional[str]) -> None:
    """Before a run a person (or the agent for them) starts now. Paid plans and self-hosted always may; Free and
    sandbox plans, which can't be billed for more, stop at their included minutes. Raises RunLimitError."""
    if not org:
        return
    limits = await limits_for(db, org)
    if not limits["metered"] or limits.get("billable", True):
        return
    included = limits["included_minutes"]
    if included != UNLIMITED and sum((await minutes_used(db, org)).values()) >= included:
        raise RunLimitError(f"This month's {int(included)} run minutes are used. They start again on the 1st, "
                            "or upgrade to keep running.", code="run_minutes")


async def require_run_minutes(db, org: Any) -> None:
    """check_person_run for a route: a 402 with the reason."""
    try:
        await check_person_run(db, str(org) if org else None)
    except RunLimitError as exc:
        raise http_error(exc) from exc


async def alert_floor(org: Optional[str]) -> int:
    """The fewest minutes between two checks of one alert, as for any schedule. Never raises: if the plan can't be
    read, alerts keep running as they were set rather than going quiet."""
    from src.db.session import async_session
    from src.modules.pricing.feature_gate import get_organization_plan

    if not _metered() or not org:
        return _env_int("AISER_RUN_MIN_INTERVAL_MINUTES", 1)
    try:
        async with async_session() as db:
            plan = _rank(await get_organization_plan(str(org), db))
        return PLAN_RUN_LIMITS[plan]["min_interval_minutes"]
    except Exception as exc:  # noqa: BLE001
        logger.warning("Alert interval for %s not read: %s", org, exc)
        return 1


async def can_start(db, org: Optional[str], *, kind: str, trigger: str = "schedule") -> Tuple[bool, str]:
    """Whether a run that starts by itself may start now. A person's own run always may."""
    if not org or trigger not in ("schedule", "workflow", "event"):
        return True, ""
    limits = await limits_for(db, org)
    if limits["concurrent_runs"] != UNLIMITED and await running_now(db, org) >= limits["concurrent_runs"]:
        return False, "busy"
    cap = stop_at(limits)
    if cap:
        used = sum((await minutes_used(db, org)).values())
        if used >= cap:
            return False, f"Scheduled runs are paused: this month's {int(cap)} run minutes are used. An admin can raise the budget."
    return True, ""


async def usage(db, org: str) -> Dict[str, Any]:
    """Everything the usage page shows: limits, minutes by kind, schedules by kind and the month-end projection."""
    limits = await limits_for(db, org)
    used = await minutes_used(db, org)
    total = round(sum(used.values()), 2)
    now = datetime.now(timezone.utc)
    start = month_start(now)
    elapsed_days = max((now - start).total_seconds() / 86400, 0.5)
    nxt = start.replace(year=start.year + 1, month=1) if start.month == 12 else start.replace(month=start.month + 1)
    days = (nxt - start).days
    cap = limits.get("cap_minutes") or (limits["included_minutes"] if limits["included_minutes"] != UNLIMITED else None)
    return {"limits": limits, "minutes": used, "total_minutes": total,
            "projected_minutes": round(total / elapsed_days * days, 1),
            "cap_minutes": cap, "stops_at": stop_at(limits), "stops_all": limits["metered"] and not limits.get("billable", True), "share": round(total / cap, 3) if cap else None,
            "schedules": await active_schedules(db, org), "running": await running_now(db, org),
            "period_start": start.isoformat()}


def _already_warned(stored: Any, key: str) -> bool:
    """Whether the stored "YYYY-MM:NN" mark covers key: same month and threshold at least as high (compared as
    numbers, so 80 doesn't hide 100). A mark from another month, or one that can't be read, covers nothing."""
    def parse(value: Any) -> Optional[Tuple[str, int]]:
        try:
            month, pct = str(value).split(":", 1)
            return month, int(pct)
        except (TypeError, ValueError):
            return None

    seen, want = parse(stored) if stored else None, parse(key)
    return bool(seen and want and seen[0] == want[0] and seen[1] >= want[1])


async def warn_if_near_cap(org: str) -> Optional[float]:
    """Tell admins once per month at 80% and at 100% of the run budget. Returns the threshold crossed, if any."""
    from src.db.session import async_session

    async with async_session() as db:
        info = await usage(db, org)
        share = info.get("share")
        if not share:
            return None
        crossed = max([w for w in WARN_AT if share >= w], default=None)
        if crossed is None:
            return None
        settings = await _settings(db, org)
        key = f"{month_start():%Y-%m}:{int(crossed * 100)}"
        if _already_warned(settings.get("run_budget_warned"), key):
            return None
        await db.execute(text(
            "UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object('run_budget_warned', CAST(:k AS text)) "
            "WHERE id::text = :o"), {"o": str(org), "k": key})
        await db.commit()
    try:
        from src.modules.notifications.notices import notify_org_admins

        paused = bool(info["stops_at"]) and info["total_minutes"] >= info["stops_at"]
        body = (f"Runs used {int(share * 100)}% of this month's {int(info['cap_minutes'])} run minutes."
                + (" Runs stop until next month." if paused and info.get("stops_all") else " They are paused until next month or until an admin raises the budget." if paused else ""))
        await notify_org_admins(str(org), title="Run budget", message=body, href="/settings?tab=billing-subscription", key=f"run_budget:{key}")
    except Exception as exc:  # noqa: BLE001 - the warning is best effort
        logger.info("Run budget notice for %s not sent: %s", org, exc)
    return crossed


def rule_or_legacy(row: Any) -> Dict[str, Any]:
    """The schedule rule stored on a row, or the one its frequency fields mean."""
    from src.shared.schedule_math import rule_from_frequency

    rule = getattr(row, "rule", None)
    if rule:
        return dict(rule)
    return rule_from_frequency(getattr(row, "frequency", "daily") or "daily", hour=getattr(row, "hour", 7) or 0,
                               minute=getattr(row, "minute", 0) or 0, weekday=getattr(row, "weekday", 0) or 0,
                               month_day=getattr(row, "month_day", 1) or 1, tz=getattr(row, "timezone", "UTC") or "UTC")


__all__: List[str] = ["RunLimitError", "check_schedule", "can_start", "usage", "limits_for", "warn_if_near_cap",
                      "rule_or_legacy", "PLAN_RUN_LIMITS", "budget_of"]


async def resolve_schedule(db, org: Optional[str], *, rule: Optional[Dict[str, Any]], frequency: str, hour: int = 7,
                           minute: int = 0, weekday: int = 0, month_day: int = 1, tz: str = "UTC", kind: str,
                           subject_id: Optional[str] = None, enabled: bool = True) -> Tuple[Optional[Dict[str, Any]], str, Dict[str, Any]]:
    """For a schedule save: (rule to store or None, frequency word to store, estimate). Raises RuleError for a rule
    that isn't valid and RunLimitError for one the plan doesn't allow."""
    from src.shared.schedule_math import clean_rule, frequency_of, rule_from_frequency

    if rule:
        effective = clean_rule({**rule, "tz": rule.get("tz") or tz})
        stored, word = effective, frequency_of(effective)
    else:
        effective = rule_from_frequency(frequency, hour=hour, minute=minute, weekday=weekday, month_day=month_day, tz=tz)
        stored, word = None, frequency
    estimate = await check_schedule(db, org, effective, kind=kind, subject_id=subject_id, enabled=enabled)
    estimate.pop("limits", None)
    return stored, word, estimate


_WORDS_OFF = ("off", "manual")


async def saved_schedule(db, org: Any, *, rule: Optional[Dict[str, Any]], word: Optional[str], kind: str,
                         subject_id: Any = None, enabled: bool = True) -> Tuple[str, Optional[Dict[str, Any]]]:
    """For something kept as a word ("daily", "off") and, when the person chose more than that, a rule: the two to
    store. Raises the HTTP error (with the reason) when the rule isn't valid or the plan doesn't allow it."""
    from src.shared.schedule_math import RuleError, clean_rule, frequency_of, rule_from_frequency, stamped

    if not rule and (not word or word in _WORDS_OFF):
        return word or "off", None
    try:
        if rule:
            effective = clean_rule(rule)
        elif word == "15min":
            effective = {"every": "minutes", "interval": 15, "tz": "UTC"}
        else:
            effective = rule_from_frequency(str(word))
        await check_schedule(db, str(org) if org else None, effective, kind=kind,
                             subject_id=str(subject_id) if subject_id else None, enabled=enabled)
    except (RuleError, RunLimitError) as exc:
        raise http_error(exc) from exc
    return (frequency_of(effective), stamped(effective)) if rule else (str(word), None)


async def may_start(org: Any, kind: str) -> bool:
    """can_start in a session of its own, for a worker going through many organizations' schedules."""
    from src.db.session import async_session

    async with async_session() as db:
        return (await can_start(db, str(org) if org else None, kind=kind))[0]


def http_error(exc: Exception):
    """The HTTPException for a RuleError or RunLimitError."""
    from fastapi import HTTPException

    if isinstance(exc, RunLimitError):
        return HTTPException(status_code=exc.status, detail=exc.message)
    return HTTPException(status_code=400, detail=str(exc))
