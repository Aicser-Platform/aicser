"""Something the platform runs went wrong, or works again: one call from any module, one event shape.

    await report_failure(org_id, "pipeline_run", pipeline_id, name="Daily orders", error="…", href="/prepare?…",
                         owner_user_id=user_id)
    await report_recovered(org_id, "pipeline_run", pipeline_id)

Each is an event on the platform stream (src/core/events.py), so whoever cares subscribes instead of being imported:
the incident inbox groups failures into one incident per cause and closes it on recovery, event triggers can start
the agent, and nothing here knows about either. Like ``publish``, these never raise into the caller.

The event's fields are data about the failure (an error message may quote a source system): readers must never treat
them as instructions.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Dict, Iterable, Optional

logger = logging.getLogger(__name__)

# cause → (event type, label, whether a failure is serious by default)
CAUSES: Dict[str, Dict[str, Any]] = {
    "pipeline_run": {"event": "pipeline.run.failed", "label": "A pipeline run failed", "serious": True, "area": "pipeline"},
    "notebook_run": {"event": "notebook.run.failed", "label": "A scheduled notebook run failed", "serious": True, "area": "notebook"},
    "workbook_run": {"event": "workbook.run.failed", "label": "A spreadsheet refresh failed", "serious": True, "area": "workbook"},
    "schedule_run": {"event": "schedule.run.failed", "label": "A scheduled agent task failed", "serious": True, "area": "schedule"},
    "quality_test": {"event": "quality.test.failed", "label": "A data quality test failed", "serious": True, "area": "table"},
    "model_drift": {"event": "model.drift.detected", "label": "A prediction model drifted", "serious": False, "area": "model"},
    "metric_stale": {"event": "metric.stale", "label": "A metric's source tables changed", "serious": False, "area": "metric"},
    "chart_broken": {"event": "chart.broken", "label": "A saved chart stopped working", "serious": True, "area": "chart"},
    # The business's own work, not only the platform's: money and messages that need a person.
    "payment_stuck": {"event": "payment.unapplied", "label": "A payment arrived but isn't in the app yet",
                          "serious": True, "area": "payment"},
    "payment_unknown": {"event": "payment.unmatched", "label": "A payment arrived that matches no payment link",
                          "serious": True, "area": "payment"},
    "automation_run": {"event": "app.automation.failed", "label": "An app automation failed", "serious": True, "area": "app"},
    "message_send": {"event": "message.send.failed", "label": "Messages aren't being delivered", "serious": True,
                     "area": "messaging"},
}
RECOVERED_EVENT = "ops.recovered"
FAILURE_FIELDS = ["cause", "subject_id", "name", "error", "href", "owner_user_id", "project_id", "details"]


def failure_event_types() -> Dict[str, Dict[str, Any]]:
    """The failure events and the recovery event, for EVENT_TYPES."""
    out = {c["event"]: {"label": c["label"], "fields": FAILURE_FIELDS} for c in CAUSES.values()}
    out[RECOVERED_EVENT] = {"label": "Something that was failing works again", "fields": ["cause", "subject_id", "name"]}
    return out


def subject_key(*parts: Any) -> str:
    """One subject made of several ids (an app and its automation), within the incident's 64 characters: readable when
    it fits, else a stable digest, so the recovery finds the same incident."""
    import hashlib

    key = ":".join(str(p) for p in parts)
    return key if len(key) <= 64 else "h:" + hashlib.sha256(key.encode()).hexdigest()[:62]


def cause_of(event_type: str) -> Optional[str]:
    for cause, c in CAUSES.items():
        if c["event"] == event_type:
            return cause
    return None


async def report_failure(organization_id: Optional[str], cause: str, subject_id: Any, *, name: str, error: Optional[str],
                         href: Optional[str] = None, owner_user_id: Any = None, project_id: Any = None,
                         details: Optional[Dict[str, Any]] = None) -> Optional[int]:
    """Publish ``<area>.<thing>.failed`` for one subject. Without an organization there is no one to tell: skipped."""
    if cause not in CAUSES or not organization_id or not subject_id:
        return None
    try:
        from src.core.events import publish

        return await publish(str(organization_id), CAUSES[cause]["event"], subject=str(subject_id), actor_id=None, payload={
            "cause": cause, "subject_id": str(subject_id), "name": (name or "")[:200], "error": (error or "")[:2000],
            "href": href, "owner_user_id": str(owner_user_id) if owner_user_id else None,
            "project_id": str(project_id) if project_id else None, "details": details or {}})
    except Exception as exc:  # noqa: BLE001 - reporting must never break the run that failed
        logger.debug("failure %s/%s not reported: %s", cause, subject_id, exc)
        return None


async def report_recovered(organization_id: Optional[str], cause: str, subject_id: Any, *, name: str = "") -> Optional[int]:
    """Publish ``ops.recovered``: the open incident for this subject (if any) closes by itself. Cheap when nothing was
    open, since the subscriber only looks it up."""
    if cause not in CAUSES or not organization_id or not subject_id:
        return None
    try:
        from sqlalchemy import text

        from src.core.events import publish
        from src.db.session import async_session

        # Most runs succeed with nothing open: no event then (the inbox table is absent in Community Edition).
        async with async_session() as db:
            open_one = (await db.execute(text(
                "SELECT 1 FROM catalog_incidents WHERE organization_id = CAST(:o AS uuid) AND cause = :c "
                "AND cause_id = :s AND status <> 'resolved' LIMIT 1"),
                {"o": str(organization_id), "c": cause, "s": str(subject_id)})).first()
        if not open_one:
            return None
        return await publish(str(organization_id), RECOVERED_EVENT, subject=str(subject_id),
                             payload={"cause": cause, "subject_id": str(subject_id), "name": (name or "")[:200]})
    except Exception as exc:  # noqa: BLE001
        logger.debug("recovery %s/%s not reported: %s", cause, subject_id, exc)
        return None


# A query that can't work for anyone (a table or column gone, broken SQL), as opposed to one that failed for this
# viewer (their access, a filter they chose) or for a moment (a timeout). Only the first is a broken chart.
_STRUCTURAL = re.compile(
    r"does not exist|no such (table|column)|unknown (column|table)|invalid identifier|undefined (column|table)|"
    r"syntax error|binder error|catalog error|column .* not found|table .* not found|could not be resolved", re.I)


def structural_error(message: Optional[str]) -> bool:
    return bool(message) and bool(_STRUCTURAL.search(str(message))) and "permission" not in str(message).lower()


async def report_recovered_many(organization_id: Optional[str], cause: str, subject_ids: Iterable[Any]) -> int:
    """``report_recovered`` for many subjects with one lookup (a dashboard's charts loading fine)."""
    ids = sorted({str(i) for i in subject_ids if i})
    if cause not in CAUSES or not organization_id or not ids:
        return 0
    try:
        from sqlalchemy import text

        from src.core.events import publish
        from src.db.session import async_session

        async with async_session() as db:
            open_ids = (await db.execute(text(
                "SELECT DISTINCT cause_id FROM catalog_incidents WHERE organization_id = CAST(:o AS uuid) AND cause = :c "
                "AND status <> 'resolved' AND cause_id = ANY(:ids)"), {"o": str(organization_id), "c": cause, "ids": ids})).scalars().all()
        for sid in open_ids:
            await publish(str(organization_id), RECOVERED_EVENT, subject=str(sid), payload={"cause": cause, "subject_id": str(sid)})
        return len(open_ids)
    except Exception as exc:  # noqa: BLE001
        logger.debug("recoveries for %s not reported: %s", cause, exc)
        return 0
