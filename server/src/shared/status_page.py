"""The service's own status: is it up, has it been up, and what went wrong when it wasn't.

Every minute the worker probes what people depend on (the API, the database, the cache and background jobs) and
keeps the result. A component that fails two probes in a row opens an incident and the people who run the
installation (AISER_OPERATOR_EMAILS) are emailed; its recovery closes the incident and says so. Probes are kept for
a week and folded into daily uptime, kept for 400 days, which /api/status and the public /status page show.

Nothing about customers or their data is in any of it: only component names, states, timings and incident times.
"""

from __future__ import annotations

import logging
import os
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import text

logger = logging.getLogger(__name__)

COMPONENTS = ("api", "database", "cache", "jobs")
DOWN_AFTER = 2  # failed probes in a row before an incident opens
PROBE_DAYS = 7
DAILY_DAYS = 400


def _operator_emails() -> List[str]:
    return sorted({e.strip().lower() for e in os.getenv("AISER_OPERATOR_EMAILS", "").split(",") if e.strip()})


async def _timed(coro) -> tuple:
    start = time.monotonic()
    try:
        ok = await coro
        return ("up" if ok else "down"), int((time.monotonic() - start) * 1000)
    except Exception:  # noqa: BLE001 - a failed probe is the answer
        return "down", int((time.monotonic() - start) * 1000)


async def probe() -> Dict[str, Dict[str, Any]]:
    """One probe of each component: up, degraded or down, and how long it took."""
    import asyncio

    import httpx

    from src.db.session import async_session

    async def db_ok() -> bool:
        async with async_session() as db:
            return (await db.execute(text("SELECT 1"))).scalar() == 1

    async def cache_ok() -> bool:
        from src.shared.middleware.rate_limiter import _get_redis

        r = _get_redis()
        return bool(r and await r.ping())

    async def api_ok() -> bool:
        base = (os.getenv("STATUS_API_URL") or os.getenv("INTERNAL_API_URL") or "http://server:8000").rstrip("/")
        async with httpx.AsyncClient(timeout=5) as c:
            return (await c.get(f"{base}/health")).status_code == 200

    async def jobs_ok() -> bool:
        from src.shared.health import worker_state  # the same heartbeat /health reads

        return (await worker_state()) == "up"

    checks = {"api": api_ok(), "database": db_ok(), "cache": cache_ok(), "jobs": jobs_ok()}
    results = await asyncio.gather(*(_timed(asyncio.wait_for(c, timeout=8)) for c in checks.values()))
    out = {}
    for name, (state, ms) in zip(checks, results):
        if state == "up" and ms > 3000:
            state = "degraded"  # it answered, slowly
        out[name] = {"state": state, "ms": ms}
    return out


async def record(now: Optional[datetime] = None) -> Dict[str, Any]:
    """Probe, keep the result, open or close incidents, and tell the operators. Run by the worker every minute."""
    from src.db.session import async_session

    now = now or datetime.now(timezone.utc)
    states = await probe()
    opened, closed = [], []
    async with async_session() as db:
        for name, s in states.items():
            await db.execute(text("INSERT INTO status_probes (at, component, state, ms) VALUES (:at, :c, :s, :ms)"),
                             {"at": now, "c": name, "s": s["state"], "ms": s["ms"]})
            recent = (await db.execute(text(
                "SELECT state FROM status_probes WHERE component = :c ORDER BY at DESC LIMIT :n"),
                {"c": name, "n": DOWN_AFTER})).scalars().all()
            open_incident = (await db.execute(text(
                "SELECT id FROM status_incidents WHERE component = :c AND resolved_at IS NULL ORDER BY started_at DESC LIMIT 1"),
                {"c": name})).scalar()
            if not open_incident and len(recent) >= DOWN_AFTER and all(r == "down" for r in recent):
                await db.execute(text("INSERT INTO status_incidents (component, started_at, state) VALUES (:c, :at, 'down')"),
                                 {"c": name, "at": now - timedelta(minutes=DOWN_AFTER - 1)})
                opened.append(name)
            elif open_incident and s["state"] == "up":
                await db.execute(text("UPDATE status_incidents SET resolved_at = :at WHERE id = :i"), {"at": now, "i": open_incident})
                closed.append(name)
        await _roll_up(db, now)
        await db.commit()
    for names, subject, body in ((opened, "Aicser is down: {names}", "{names} failed {n} checks in a row at {at} UTC."),
                                 (closed, "Aicser recovered: {names}", "{names} answered normally again at {at} UTC.")):
        if names and _operator_emails():
            try:
                from src.shared.transactional_email import send_transactional_email

                said = ", ".join(names)
                await send_transactional_email(_operator_emails(), subject.format(names=said),
                                               body.format(names=said, n=DOWN_AFTER, at=now.strftime("%Y-%m-%d %H:%M")))
            except Exception as exc:  # noqa: BLE001
                logger.warning("Status email not sent: %s", exc)
    return {"states": states, "opened": opened, "closed": closed}


async def _roll_up(db: Any, now: datetime) -> None:
    """Today's uptime per component (up or degraded counts as up), and probes older than a week leave."""
    await db.execute(text("""
        INSERT INTO status_daily (day, component, probes, up, avg_ms)
        SELECT CAST(:d AS date), component, count(*), count(*) FILTER (WHERE state <> 'down'), avg(ms)::int
        FROM status_probes WHERE at >= CAST(:d AS date) AND at < CAST(:d AS date) + 1 GROUP BY component
        ON CONFLICT (day, component) DO UPDATE SET probes = EXCLUDED.probes, up = EXCLUDED.up, avg_ms = EXCLUDED.avg_ms"""),
        {"d": now.date()})
    if now.minute == 0:
        await db.execute(text("DELETE FROM status_probes WHERE at < :t"), {"t": now - timedelta(days=PROBE_DAYS)})
        await db.execute(text("DELETE FROM status_daily WHERE day < :d"), {"d": (now - timedelta(days=DAILY_DAYS)).date()})


async def summary(days: int = 90) -> Dict[str, Any]:
    """What the status page shows: each component now, its daily uptime, and recent incidents."""
    from src.db.session import async_session

    days = max(1, min(DAILY_DAYS, days))
    async with async_session() as db:
        if not (await db.execute(text("SELECT to_regclass('status_probes')"))).scalar():
            return {"overall": "unknown", "components": [], "incidents": []}
        latest = (await db.execute(text("""
            SELECT DISTINCT ON (component) component, state, ms, at FROM status_probes
            WHERE at > now() - interval '10 minutes' ORDER BY component, at DESC"""))).mappings().all()
        daily = (await db.execute(text("""
            SELECT component, day, probes, up FROM status_daily WHERE day > CURRENT_DATE - CAST(:n AS int) ORDER BY day"""),
            {"n": days})).mappings().all()
        incidents = (await db.execute(text("""
            SELECT component, started_at, resolved_at FROM status_incidents
            WHERE started_at > now() - make_interval(days => :n) ORDER BY started_at DESC LIMIT 50"""), {"n": days})).mappings().all()
    now = {r["component"]: r for r in latest}
    comps = []
    for name in COMPONENTS:
        rows = [r for r in daily if r["component"] == name]
        probes, up = sum(r["probes"] for r in rows), sum(r["up"] for r in rows)
        comps.append({"name": name, "state": now[name]["state"] if name in now else "unknown",
                      "ms": now[name]["ms"] if name in now else None,
                      "uptime": round(100 * up / probes, 3) if probes else None,
                      "days": [{"day": r["day"].isoformat(), "uptime": round(100 * r["up"] / r["probes"], 2) if r["probes"] else None}
                               for r in rows]})
    states = [c["state"] for c in comps]
    overall = ("down" if "down" in states else "degraded" if "degraded" in states else
               "up" if states and all(s == "up" for s in states) else "unknown")
    checked = max((r["at"] for r in latest), default=None)
    return {"overall": overall, "components": comps, "checked_at": checked.isoformat() if checked else None,
            "incidents": [{"component": i["component"], "started_at": i["started_at"].isoformat(),
                           "resolved_at": i["resolved_at"].isoformat() if i["resolved_at"] else None,
                           "minutes": int(((i["resolved_at"] or datetime.now(timezone.utc)) - i["started_at"]).total_seconds() // 60)}
                          for i in incidents]}
