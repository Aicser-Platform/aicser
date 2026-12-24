"""Wall-clock schedule math (timezone-aware), shared by every scheduled feature (notebooks, workbooks, agent schedules)."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo


def next_run(
    frequency: str,
    *,
    hour: int = 7,
    minute: int = 0,
    weekday: int = 0,
    month_day: int = 1,
    tz: str = "UTC",
    after: datetime | None = None,
    rule: Optional[Dict[str, Any]] = None,
) -> datetime:
    if rule:
        # A rule wins over the frequency fields; a rule that never fires again (a past one-off) gives a far-off date.
        nxt = next_from_rule(rule, after)
        return nxt or datetime(9999, 1, 1, tzinfo=timezone.utc)
    now = after or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    try:
        zone = ZoneInfo(tz)
    except Exception:
        zone = timezone.utc
    local = now.astimezone(zone)
    candidate = local.replace(second=0, microsecond=0)

    def bump(**kwargs):
        nonlocal candidate
        candidate = candidate.replace(**kwargs)

    if frequency == "hourly":
        bump(minute=minute)
        if candidate <= local:
            candidate += timedelta(hours=1)
            candidate = candidate.replace(minute=minute)
    elif frequency == "daily":
        bump(hour=hour, minute=minute)
        if candidate <= local:
            candidate += timedelta(days=1)
    elif frequency == "weekdays":
        bump(hour=hour, minute=minute)
        while candidate.weekday() >= 5 or candidate <= local:
            candidate += timedelta(days=1)
            candidate = candidate.replace(hour=hour, minute=minute)
    elif frequency == "monthly":
        # Days 1-28 exist in every month, so a monthly run never skips February.
        day = max(1, min(int(month_day or 1), 28))
        bump(day=day, hour=hour, minute=minute)
        if candidate <= local:
            year, month = (candidate.year + 1, 1) if candidate.month == 12 else (candidate.year, candidate.month + 1)
            candidate = candidate.replace(year=year, month=month)
    elif frequency == "weekly":
        bump(hour=hour, minute=minute)
        while candidate.weekday() != weekday % 7 or candidate <= local:
            candidate += timedelta(days=1)
            candidate = candidate.replace(hour=hour, minute=minute)
    else:
        bump(hour=hour, minute=minute)
        if candidate <= local:
            candidate += timedelta(days=1)
    return candidate.astimezone(timezone.utc)


# ── Schedule rules ────────────────────────────────────────────────────────────────────────────
# One shape for every scheduled thing (notebooks, workbooks, assistants, workflows, pipelines), richer than a
# frequency word and easier to read than cron:
#   {"every": "minutes", "interval": 15, "between": ["08:00", "18:00"], "days": [0, 1, 2, 3, 4], "tz": "Asia/Bangkok"}
#   {"every": "hours", "interval": 2, "minute": 30, "between": [...], "days": [...]}
#   {"every": "day", "times": ["08:00", "17:30"], "days": [0, 2, 4]}          days: Monday=0 … Sunday=6
#   {"every": "month", "month_days": [1, 15, -1], "times": ["06:00"]}         -1 is the last day of the month
#   {"every": "cron", "cron": "0 6 * * 1-5"}                                   for anything else
#   {"every": "once", "at": "2026-12-24T09:00"}
# A rule always carries its time zone, so "08:00" stays 08:00 through daylight saving.

RULE_KINDS = ("minutes", "hours", "day", "month", "cron", "once")
_SCAN_DAYS = 400


class RuleError(ValueError):
    pass


def _hm(value: Any, field: str) -> tuple[int, int]:
    try:
        h, m = str(value).split(":")[:2]
        h, m = int(h), int(m)
    except (TypeError, ValueError):
        raise RuleError(f"{field} is a time like 08:00.")
    if not (0 <= h <= 23 and 0 <= m <= 59):
        raise RuleError(f"{field} is a time like 08:00.")
    return h, m


def _zone(tz: Any):
    try:
        return ZoneInfo(str(tz or "UTC"))
    except Exception:
        raise RuleError("Unknown time zone.")


def clean_rule(rule: Any) -> Dict[str, Any]:
    """Validate a rule and return it in canonical form. Raises RuleError with a sentence a person can act on."""
    if not isinstance(rule, dict):
        raise RuleError("A schedule rule is an object.")
    kind = str(rule.get("every") or "")
    if kind not in RULE_KINDS:
        raise RuleError("every is minutes, hours, day, month, cron or once.")
    tz = str(rule.get("tz") or "UTC")[:64]
    _zone(tz)
    out: Dict[str, Any] = {"every": kind, "tz": tz}
    days = rule.get("days")
    if days is not None:
        try:
            days = sorted({int(d) for d in days})
        except (TypeError, ValueError):
            raise RuleError("days are numbers, Monday=0 to Sunday=6.")
        if not days or any(d < 0 or d > 6 for d in days):
            raise RuleError("Pick at least one day.")
        if len(days) < 7:
            out["days"] = days
    if kind in ("minutes", "hours"):
        try:
            interval = int(rule.get("interval") or 0)
        except (TypeError, ValueError):
            raise RuleError("interval is a number.")
        top = 720 if kind == "minutes" else 24
        if not 1 <= interval <= top:
            raise RuleError(f"Every 1 to {top} {kind}.")
        out["interval"] = interval
        if kind == "hours":
            try:
                minute = int(rule.get("minute") or 0)
            except (TypeError, ValueError):
                raise RuleError("minute is 0 to 59.")
            if not 0 <= minute <= 59:
                raise RuleError("minute is 0 to 59.")
            out["minute"] = minute
        between = rule.get("between")
        if between:
            if not isinstance(between, (list, tuple)) or len(between) != 2:
                raise RuleError("between is a start and an end time.")
            start, end = _hm(between[0], "Start"), _hm(between[1], "End")
            if end <= start:
                raise RuleError("The end time comes after the start time.")
            out["between"] = [f"{start[0]:02d}:{start[1]:02d}", f"{end[0]:02d}:{end[1]:02d}"]
    elif kind in ("day", "month"):
        times = rule.get("times") or ["08:00"]
        if not isinstance(times, (list, tuple)) or not 1 <= len(times) <= 12:
            raise RuleError("Give 1 to 12 times of day.")
        out["times"] = sorted({"%02d:%02d" % _hm(t, "Time") for t in times})
        if kind == "month":
            try:
                md = sorted({int(d) for d in (rule.get("month_days") or [1])})
            except (TypeError, ValueError):
                raise RuleError("month_days are numbers.")
            if not md or any(d == 0 or d < -1 or d > 31 for d in md):
                raise RuleError("Days of the month are 1 to 31, or -1 for the last day.")
            out["month_days"] = md
            out.pop("days", None)
    elif kind == "cron":
        expr = str(rule.get("cron") or "").strip()
        try:
            from croniter import croniter

            if not croniter.is_valid(expr):
                raise ValueError
        except Exception:
            raise RuleError("That cron expression isn't valid (five fields, like 0 6 * * 1-5).")
        out["cron"] = expr[:120]
        out.pop("days", None)
    else:  # once
        try:
            at = datetime.fromisoformat(str(rule.get("at")))
        except (TypeError, ValueError):
            raise RuleError("at is a date and time.")
        out["at"] = at.replace(tzinfo=None).isoformat(timespec="minutes")
        out.pop("days", None)
    return out


def _last_day(year: int, month: int) -> int:
    nxt = datetime(year + (month == 12), (month % 12) + 1, 1)
    return (nxt - timedelta(days=1)).day


def _day_slots(rule: Dict[str, Any], day: datetime) -> List[tuple[int, int]]:
    """Local (hour, minute) slots on one calendar day, in order."""
    kind = rule["every"]
    days = rule.get("days")
    if kind != "month" and days is not None and day.weekday() not in days:
        return []
    if kind in ("minutes", "hours"):
        start, end = (_hm(rule["between"][0], "Start"), _hm(rule["between"][1], "End")) if rule.get("between") else ((0, 0), (23, 59))
        lo, hi = start[0] * 60 + start[1], end[0] * 60 + end[1]
        if kind == "minutes":
            step, first = int(rule["interval"]), lo
        else:
            step = int(rule["interval"]) * 60
            first = start[0] * 60 + int(rule.get("minute") or 0)
            if first < lo:
                first += 60
        return [(m // 60, m % 60) for m in range(first, hi + 1, step)]
    times = [_hm(t, "Time") for t in rule.get("times") or ["08:00"]]
    if kind == "day":
        return times
    if kind == "month":
        last = _last_day(day.year, day.month)
        wanted = {last if d == -1 else d for d in rule.get("month_days") or [1] if d == -1 or d <= last}
        return times if day.day in wanted else []
    return []


def next_from_rule(rule: Dict[str, Any], after: Optional[datetime] = None) -> Optional[datetime]:
    """The first run strictly after `after` (UTC), or None when a one-off is past or nothing ever matches."""
    now = after or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    zone = _zone(rule.get("tz"))
    kind = rule.get("every")
    if kind == "once":
        at = datetime.fromisoformat(str(rule["at"])).replace(tzinfo=zone).astimezone(timezone.utc)
        return at if at > now else None
    if kind == "cron":
        from croniter import croniter

        # Walk cron in naive local time and attach the zone after: croniter's own zone handling slips an hour
        # around daylight-saving changes.
        it = croniter(rule["cron"], now.astimezone(zone).replace(tzinfo=None))
        for _ in range(3):
            cand = it.get_next(datetime).replace(tzinfo=zone).astimezone(timezone.utc)
            if cand > now:
                return cand
        return None
    local = now.astimezone(zone)
    day = local.replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)
    for _ in range(_SCAN_DAYS):
        for h, m in _day_slots(rule, day):
            cand = day.replace(hour=h, minute=m).replace(tzinfo=zone).astimezone(timezone.utc)
            if cand > now:
                return cand
        day += timedelta(days=1)
    return None


def upcoming(rule: Dict[str, Any], count: int = 5, after: Optional[datetime] = None) -> List[datetime]:
    out: List[datetime] = []
    at = after
    while len(out) < count:
        nxt = next_from_rule(rule, at)
        if nxt is None:
            break
        out.append(nxt)
        at = nxt
    return out


def runs_in(rule: Dict[str, Any], days: int = 30, after: Optional[datetime] = None, cap: int = 50_000) -> int:
    """How many times the rule fires in the next `days` days (to estimate runs and compute per month)."""
    start = after or datetime.now(timezone.utc)
    end = start + timedelta(days=days)
    if rule.get("every") in ("minutes", "hours"):
        # Count by day, without walking every slot through next_from_rule.
        zone = _zone(rule.get("tz"))
        day = start.astimezone(zone).replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)
        total = 0
        for _ in range(days + 1):
            for h, m in _day_slots(rule, day):
                cand = day.replace(hour=h, minute=m).replace(tzinfo=zone).astimezone(timezone.utc)
                if start < cand <= end:
                    total += 1
            day += timedelta(days=1)
        return min(total, cap)
    total, at = 0, start
    while total < cap:
        nxt = next_from_rule(rule, at)
        if nxt is None or nxt > end:
            break
        total += 1
        at = nxt
    return total


def shortest_gap_minutes(rule: Dict[str, Any], after: Optional[datetime] = None) -> Optional[float]:
    """The smallest time between two runs (minutes), from the next 200 runs. None for a single run."""
    if rule.get("every") == "minutes":
        return float(rule["interval"])
    if rule.get("every") == "hours":
        return float(rule["interval"]) * 60
    runs = upcoming(rule, 200, after)
    gaps = [(b - a).total_seconds() / 60 for a, b in zip(runs, runs[1:])]
    return min(gaps) if gaps else None


def rule_from_frequency(frequency: str, *, hour: int = 7, minute: int = 0, weekday: int = 0, month_day: int = 1,
                        tz: str = "UTC") -> Dict[str, Any]:
    """The rule an older frequency/hour/minute schedule means, so both kinds read the same."""
    at = f"{int(hour):02d}:{int(minute):02d}"
    if frequency == "hourly":
        return {"every": "hours", "interval": 1, "minute": int(minute), "tz": tz}
    if frequency == "weekdays":
        return {"every": "day", "times": [at], "days": [0, 1, 2, 3, 4], "tz": tz}
    if frequency == "weekly":
        return {"every": "day", "times": [at], "days": [int(weekday) % 7], "tz": tz}
    if frequency == "monthly":
        return {"every": "month", "times": [at], "month_days": [max(1, min(int(month_day or 1), 28))], "tz": tz}
    return {"every": "day", "times": [at], "tz": tz}


def frequency_of(rule: Dict[str, Any]) -> str:
    """The closest older frequency word, kept in the frequency column for lists and older clients."""
    kind = rule.get("every")
    if kind in ("minutes", "hours"):
        return "hourly"
    if kind == "month":
        return "monthly"
    if kind == "day":
        days = rule.get("days")
        if days == [0, 1, 2, 3, 4]:
            return "weekdays"
        if days and len(days) == 1:
            return "weekly"
        return "daily"
    return "custom"


def stamped(rule: Dict[str, Any], now: Optional[datetime] = None) -> Dict[str, Any]:
    """A rule as it's kept on something that only remembers when it last ran: with when the rule was set, so a new
    rule waits for its first time instead of running at once for the time already past."""
    return {**rule, "since": (now or datetime.now(timezone.utc)).isoformat()}


def is_due(rule: Dict[str, Any], last_run: Any = None, now: Optional[datetime] = None) -> bool:
    """Whether a time of this rule has come since it last ran (or since the rule was set, if that's later)."""
    now = now or datetime.now(timezone.utc)
    anchors = []
    for v in (last_run, rule.get("since")):
        if isinstance(v, str):
            try:
                v = datetime.fromisoformat(v)
            except ValueError:
                v = None
        if v is not None:
            anchors.append(v if v.tzinfo else v.replace(tzinfo=timezone.utc))
    if not anchors:
        return True
    nxt = next_from_rule(rule, max(anchors))
    return nxt is not None and nxt <= now
