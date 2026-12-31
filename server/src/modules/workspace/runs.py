"""One run history for everything that runs on its own: scheduled agent tasks, AI decisions, notebooks,
sheets, pipelines, alerts and app automations — newest first, one row shape, each linking to its page.

Who sees what: organization owners and admins see the organization's runs; everyone else sees the runs
of what they own (or started). Each source is optional (``to_regclass``), so a Community install without
the enterprise tables simply shows fewer kinds.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import text

logger = logging.getLogger(__name__)

OK = {"completed", "complete", "succeeded", "success", "done", "ok", "approved"}
FAILED = {"failed", "error", "errored", "cancelled", "canceled", "timeout", "rejected"}
RUNNING = {"running", "queued", "pending", "started", "in_progress", "waiting", "waiting_event"}
MAX_PER_KIND = 200

# kind → (table that must exist, SQL). Every query returns: id, name, status, started, finished, detail, owner, ref.
SOURCES: Dict[str, tuple] = {
    "task": ("agent_runs", """
        SELECT CAST(r.id AS text) id, coalesce(r.context->>'title', left(split_part(r.goal, E'\n', 1), 140)) name, r.status, coalesce(r.started_at, r.created_at) started,
               r.finished_at finished, left(r.error, 300) detail, CAST(r.user_id AS text) owner, CAST(r.id AS text) ref
        FROM agent_runs r WHERE CAST(r.organization_id AS text) = :o AND r.context ? 'schedule_id'
          AND r.created_at > :since"""),
    # Agent tasks a trigger started (an event happened) or that waited for one.
    "trigger": ("agent_runs", """
        SELECT CAST(r.id AS text) id, coalesce(r.context->>'title', left(split_part(r.goal, E'\n', 1), 140)) name, r.status, coalesce(r.started_at, r.created_at) started,
               r.finished_at finished, left(r.error, 300) detail, CAST(r.user_id AS text) owner, CAST(r.id AS text) ref
        FROM agent_runs r WHERE CAST(r.organization_id AS text) = :o AND (r.context ? 'event_id' OR r.status = 'waiting_event')
          AND NOT (r.context ? 'schedule_id') AND r.created_at > :since"""),
    "decision": ("ai_decision_runs", """
        SELECT CAST(r.id AS text) id, coalesce(d.name, 'AI decision') name, r.status, coalesce(r.started_at, r.created_at) started,
               r.finished_at finished, left(r.error, 300) detail, CAST(r.created_by AS text) owner, CAST(r.definition_id AS text) ref
        FROM ai_decision_runs r LEFT JOIN ai_decision_definitions d ON d.id = r.definition_id
        WHERE CAST(r.organization_id AS text) = :o AND r.created_at > :since"""),
    "notebook": ("notebook_runs", """
        SELECT CAST(r.id AS text) id, n.title name, r.status, coalesce(r.started_at, r.created_at) started, r.finished_at finished,
               left(r.error, 300) detail, CAST(n.user_id AS text) owner, CAST(n.id AS text) ref
        FROM notebook_runs r JOIN notebooks n ON n.id = r.notebook_id
        WHERE CAST(n.organization_id AS text) = :o AND r.trigger <> 'manual' AND r.created_at > :since"""),
    "sheet": ("workbook_runs", """
        SELECT CAST(r.id AS text) id, w.title name, r.status, coalesce(r.started_at, r.created_at) started, r.finished_at finished,
               left(r.error, 300) detail, CAST(w.user_id AS text) owner, CAST(w.id AS text) ref
        FROM workbook_runs r JOIN workbooks w ON w.id = r.workbook_id
        WHERE CAST(w.organization_id AS text) = :o AND r.trigger <> 'manual' AND r.created_at > :since"""),
    "pipeline": ("data_ingestion_jobs", """
        SELECT CAST(j.id AS text) id, coalesce(p.name, CAST(j.source_kind AS text), 'Data load') name, CAST(j.status AS text) status,
               coalesce(j.started_at, j.created_at) started, j.finished_at finished, left(j.error_message, 300) detail,
               CAST(coalesce(p.created_by, j.created_by) AS text) owner, CAST(coalesce(p.id, j.id) AS text) ref
        FROM data_ingestion_jobs j LEFT JOIN data_pipelines p ON p.id = j.pipeline_id
        WHERE CAST(j.organization_id AS text) = :o AND j.created_at > :since AND NOT coalesce(j.is_deleted, false)"""),
    "alert": ("alert_events", """
        SELECT CAST(e.id AS text) id, a.name, CASE WHEN e.resolved_at IS NULL THEN 'fired' ELSE 'resolved' END status,
               e.triggered_at started, e.resolved_at finished, left(e.message, 300) detail, CAST(a.created_by AS text) owner,
               CAST(a.id AS text) ref
        FROM alert_events e JOIN alert_rules a ON a.id = e.rule_id
        WHERE CAST(a.org_id AS text) = :o AND e.triggered_at > :since"""),
}
HREF = {"task": "/my-work?tab=tasks&task={ref}", "trigger": "/my-work?tab=tasks&task={ref}", "decision": "/ai-decisions/{ref}", "notebook": "/notebooks/{ref}", "sheet": "/sheets/{ref}",
        "pipeline": "/pipelines/{ref}", "alert": "/alerts?rule={ref}", "app_automation": "/apps?app={ref}&settings=automations"}


def status_of(raw: Any) -> str:
    s = str(raw or "").strip().lower()
    if s in OK:
        return "ok"
    if s in FAILED:
        return "failed"
    if s in RUNNING:
        return "running"
    return s or "unknown"


async def _is_admin(db: Any, user_id: str, organization_id: str) -> bool:
    return bool((await db.execute(text(
        "SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE CAST(ur.user_id AS text) = :u "
        "AND ur.organization_id = CAST(:o AS uuid) AND ur.is_active AND NOT coalesce(ur.is_deleted, false) "
        "AND r.name IN ('org_owner', 'org_admin') LIMIT 1"), {"u": user_id, "o": organization_id})).scalar())


async def _app_runs(db: Any, organization_id: str, user_id: str, admin: bool, since: datetime) -> List[Dict[str, Any]]:
    """App automations log their runs in each app's own schema."""
    try:
        from src.modules.apps import automations as A
        from src.modules.apps.models import AppDefinition
    except Exception:  # noqa: BLE001 - Community edition: no apps module
        return []
    from sqlalchemy import select

    q = select(AppDefinition).where(AppDefinition.organization_id == organization_id, AppDefinition.deleted_at.is_(None))
    out: List[Dict[str, Any]] = []
    for app in (await db.execute(q.limit(60))).scalars().all():
        if not app.automations or (not admin and str(app.created_by) != user_id):
            continue
        names = {str(a.get("id")): a.get("name") for a in app.automations or []}
        try:
            rows = await A.runs(app, limit=40)
        except Exception:  # noqa: BLE001 - one app's storage being away doesn't hide the rest
            logger.debug("runs of app %s unavailable", app.id, exc_info=True)
            continue
        for r in rows:
            at = datetime.fromisoformat(r["at"])
            if at.replace(tzinfo=None) < since.replace(tzinfo=None):
                continue
            out.append({"kind": "app_automation", "id": f"{app.id}:{r['automation_id']}:{r['at']}",
                        "name": f"{app.name} · {names.get(str(r['automation_id']), 'Automation')}",
                        "status": status_of(r["status"]), "started_at": r["at"], "finished_at": r["at"],
                        "detail": (r.get("detail") or "")[:300] or None, "href": HREF["app_automation"].format(ref=app.id)})
    return out


async def history(user_id: str, organization_id: Optional[str], *, days: int = 7, kinds: Optional[List[str]] = None,
                  status: Optional[str] = None, limit: int = 200) -> Dict[str, Any]:
    from datetime import timedelta, timezone

    from src.db.session import async_session

    if not organization_id:
        return {"runs": [], "admin": False}
    since = datetime.now(timezone.utc) - timedelta(days=max(1, min(90, days)))
    rows: List[Dict[str, Any]] = []
    async with async_session() as db:
        admin = await _is_admin(db, user_id, str(organization_id))
        for kind, (table, sql) in SOURCES.items():
            if kinds and kind not in kinds:
                continue
            try:
                if not (await db.execute(text("SELECT to_regclass(:t)"), {"t": table})).scalar():
                    continue
                scoped = f"SELECT * FROM ({sql}) x" + ("" if admin else " WHERE x.owner = :u") + \
                    f" ORDER BY started DESC NULLS LAST LIMIT {MAX_PER_KIND}"
                found = (await db.execute(text(scoped), {"o": str(organization_id), "u": user_id, "since": since})).mappings().all()
            except Exception:  # noqa: BLE001 - one source failing leaves the others
                logger.debug("run history: %s unavailable", kind, exc_info=True)
                await db.rollback()
                continue
            for r in found:
                rows.append({"kind": kind, "id": r["id"], "name": r["name"] or kind, "status": status_of(r["status"]),
                             "started_at": r["started"].isoformat() if r["started"] else None,
                             "finished_at": r["finished"].isoformat() if r["finished"] else None,
                             "detail": r["detail"], "href": HREF[kind].format(ref=r["ref"])})
        if not kinds or "app_automation" in kinds:
            rows += await _app_runs(db, str(organization_id), user_id, admin, since)
    if status:
        rows = [r for r in rows if r["status"] == status]
    rows.sort(key=lambda r: r["started_at"] or "", reverse=True)
    counts = {s: sum(1 for r in rows if r["status"] == s) for s in ("ok", "failed", "running")}
    return {"runs": rows[: max(1, min(500, limit))], "counts": counts, "admin": admin, "days": days}
