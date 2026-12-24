"""Everything that runs without anyone asking, in one list: workflows, agent schedules, email briefings, alerts,
app automations, pipelines, scheduled notebooks and sheets, folder syncs, model retraining and scoring,
and scheduled AI decisions.

Each kind keeps its own engine and its own editor; this module only lists them in one row shape and
switches them on or off. Like the Drive (sources.py), every list comes from the module's own route,
called as the person, so what shows here — and what may be switched — is exactly what that person
may see and change on the module's own page. A kind this edition doesn't serve contributes nothing.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional, Tuple

from src.core.route_invoker import invoke_route
from src.core.tool_registry import ToolCaller, ToolError

logger = logging.getLogger(__name__)

Item = Dict[str, Any]
Row = Dict[str, Any]
TIMEOUT_SECONDS = 15.0

# What a run's own words mean in one vocabulary: ok · failed · firing · acknowledged · skipped · sent ·
# running · None (hasn't run yet).
_OUTCOME = {
    "completed": "ok", "success": "ok", "succeeded": "ok", "ok": "ok", "done": "ok",
    "failed": "failed", "error": "failed", "timeout": "failed", "cancelled": "failed",
    "running": "running", "queued": "running", "started": "running",
    "firing": "firing", "acknowledged": "acknowledged", "pending": None, "paused": None, "sent": "sent",
}


def outcome(value: Any) -> Optional[str]:
    if not value:
        return None
    text = str(value).lower()
    if text.startswith("skipped"):
        return "skipped"
    return _OUTCOME.get(text, "failed" if "fail" in text or "error" in text else None)


def _rows(key: Optional[str]) -> Callable[[Any], List[Item]]:
    def pick(body: Any) -> List[Item]:
        rows = body if key is None else (body or {}).get(key) if isinstance(body, dict) else None
        return [r for r in rows or [] if isinstance(r, dict) and r.get("id") is not None]
    return pick


def _row(kind: str, item: Item, *, name: Any, on: Any, when: Dict[str, Any], href: str, result: Any = None,
         last_at: Any = None, next_at: Any = None, id: Optional[str] = None, can_toggle: bool = True) -> Row:
    return {
        "kind": kind, "id": str(id or item["id"]), "name": str(name or "Untitled")[:200], "on": bool(on),
        # How it is started, for the client to put in words: {"every": "daily", "hour": 7, …},
        # {"cron": "0 7 * * *"}, {"check_minutes": 15} or {"events": ["create"]}.
        "when": {k: v for k, v in when.items() if v not in (None, "", [])},
        "outcome": outcome(result), "last_at": last_at, "next_at": next_at if on else None,
        "href": href, "can_toggle": can_toggle,
    }


# ── Each kind: its list route, how a list item becomes rows, and how it is switched ──────────────────

def _tasks(item: Item) -> List[Row]:
    return [_row("task", item, name=item.get("name"), on=item.get("enabled"),
                 when={"every": item.get("frequency"), "hour": item.get("hour"), "minute": item.get("minute"),
                       "weekday": item.get("weekday"), "timezone": item.get("timezone"), "rule": item.get("rule")},
                 result=item.get("last_status"), last_at=item.get("last_run_at"), next_at=item.get("next_run_at"),
                 href="/agent?tab=schedules&kind=task")]


def _briefings(item: Item) -> List[Row]:
    return [_row("briefing", item, name=item.get("subject") or item.get("name"), on=item.get("enabled"),
                 when={"every": str(item.get("schedule_type") or "").lower() or None, "hour": item.get("hour"),
                       "minute": item.get("minute"), "weekday": item.get("day_of_week"), "timezone": item.get("timezone")},
                 result="sent" if item.get("last_send_at") else None, last_at=item.get("last_send_at"),
                 next_at=item.get("next_send_at"), href="/agent?tab=schedules&kind=briefing", can_toggle=False)]


def _alerts(item: Item) -> List[Row]:
    return [_row("alert", item, name=item.get("name"), on=item.get("is_active"),
                 when={"check_minutes": item.get("check_minutes") or (item.get("source") or {}).get("check_every_minutes") or 1},
                 result=item.get("state"), last_at=item.get("last_evaluated_at"), href=f"/alerts?rule={item['id']}")]


def _app_automations(app: Item) -> List[Row]:
    out = []
    for a in app.get("automations") or []:
        if not isinstance(a, dict) or not a.get("id"):
            continue
        events = [e for e in a.get("on") or [] if e != "schedule"]
        sched = a.get("schedule") or {}
        out.append(_row("app_automation", a, id=f"{app['id']}:{a['id']}", name=f"{app.get('name')} · {a.get('name')}",
                        on=a.get("enabled", True),
                        when={"events": events, "entity": a.get("entity"), "date_field": sched.get("field"),
                              "offset_days": sched.get("offset_days")},
                        href=f"/apps?app={app['id']}&settings=automations"))
    return out


def _pipelines(item: Item) -> List[Row]:
    if not item.get("schedule_cron") and not item.get("schedule_rule"):
        return []  # runs only when someone starts it: not something that runs on its own
    return [_row("pipeline", item, name=item.get("name"), on=item.get("enabled"),
                 when={"cron": item.get("schedule_cron"), "rule": item.get("schedule_rule")},
                 result=item.get("last_run_status"), last_at=item.get("last_run_at"), next_at=item.get("next_run_at"),
                 href=f"/pipelines/{item['id']}")]


def _run_schedule(kind: str, href: str) -> Callable[[Item], List[Row]]:
    def rows(item: Item) -> List[Row]:
        return [_row(kind, item, name=item.get("name"), on=item.get("enabled"),
                     when={"every": item.get("frequency"), "hour": item.get("hour"), "minute": item.get("minute"),
                           "weekday": item.get("weekday"), "timezone": item.get("timezone"), "rule": item.get("rule")},
                     result=item.get("last_status"), last_at=item.get("last_run_at"), next_at=item.get("next_run_at"),
                     href=href.format(id=item["id"]))]
    return rows


def _syncs(item: Item) -> List[Row]:
    if (item.get("schedule") or "manual") == "manual":
        return []
    return [_row("sync", item, name=item.get("name"), on=item.get("enabled"), when={"every": item.get("schedule"), "rule": item.get("rule")},
                 result=item.get("last_status"), last_at=item.get("last_run_at"), next_at=item.get("next_run_at"),
                 href="/drive?view=sync", can_toggle=False)]


def _models(item: Item) -> List[Row]:
    ops = item.get("ops") or {}
    out = []
    for job, label in (("retrain", "retrain"), ("score", "score")):
        cfg = ops.get(job) or {}
        if not isinstance(cfg, dict):  # retraining is kept as a word
            cfg = {"schedule": cfg, "rule": ops.get("retrain_rule")}
        if cfg.get("schedule") in (None, "", "off", "manual"):
            continue
        out.append(_row("model", item, id=f"{item['id']}:{job}", name=item.get("name"), on=True,
                        when={"every": cfg.get("schedule"), "rule": cfg.get("rule"), "job": label}, result=cfg.get("last_status"),
                        last_at=cfg.get("last_run_at"), href=f"/models/{item['id']}", can_toggle=False))
    return out


def _decisions(item: Item) -> List[Row]:
    out = item.get("output") or {}
    if out.get("schedule") in (None, "", "off", "manual"):
        return []
    return [_row("decision", item, name=item.get("name"), on=True, when={"every": out.get("schedule"), "rule": out.get("rule")},
                 result=out.get("last_status"), last_at=out.get("last_run_at"), href=f"/ai-decisions/{item['id']}",
                 can_toggle=False)]


def _triggers(item: Item) -> List[Row]:
    action = item.get("action") or {}
    return [_row("trigger", item, name=item.get("name"), on=item.get("enabled"),
                 when={"event": item.get("event_type"), "conditions": len(item.get("conditions") or []) or None,
                       "does": action.get("kind")},
                 result="ran" if item.get("last_fired_at") else None, last_at=item.get("last_fired_at"),
                 href="/agent?tab=triggers")]


def _workflows(item: Item) -> List[Row]:
    trig = item.get("trigger") or {}
    kind = trig.get("kind") or "manual"
    when = ({"every": trig.get("frequency"), "hour": trig.get("hour"), "minute": trig.get("minute"),
             "weekday": trig.get("weekday"), "timezone": trig.get("timezone")} if kind == "schedule"
            else {"event": trig.get("event_type"), "does": "workflow"} if kind == "event" else {"start": kind})
    return [_row("workflow", item, name=item.get("name"), on=item.get("status") == "on", when=when,
                 result=item.get("last_status"), last_at=item.get("last_run_at"), next_at=item.get("next_run_at"),
                 href=f"/agent/workflows/{item['id']}", can_toggle=item.get("status") != "draft")]


@dataclass(frozen=True)
class Kind:
    kind: str
    route: str
    items: Callable[[Any], List[Item]]
    rows: Callable[[Item], List[Row]]
    project_scoped: bool = True


KINDS: List[Kind] = [
    Kind("workflow", "agent.list_workflows", _rows("workflows"), _workflows),
    Kind("task", "agent.list_schedules", _rows("schedules"), _tasks),
    Kind("briefing", "schedule_email.list_scheduled_emails", _rows("items"), _briefings),
    Kind("alert", "alerts.list_rules", _rows("rules"), _alerts),
    Kind("app_automation", "apps.list_apps", _rows("apps"), _app_automations),
    Kind("pipeline", "pipeline.list_pipelines", _rows(None), _pipelines, project_scoped=False),
    Kind("notebook", "notebook_runs.list_schedules", _rows("items"), _run_schedule("notebook", "/notebooks/{id}")),
    Kind("sheet", "workbook_runs.list_schedules", _rows("items"), _run_schedule("sheet", "/sheets/{id}")),
    Kind("sync", "drives.list_links", _rows(None), _syncs),
    Kind("model", "mlops.list_models", _rows("items"), _models),
    Kind("decision", "ai.decisions.list_definitions", _rows("definitions"), _decisions),
    Kind("trigger", "events.list_triggers", _rows("triggers"), _triggers, project_scoped=False),
]
KIND_NAMES = [k.kind for k in KINDS]


# ── Calling the modules' routes ───────────────────────────────────────────────────────────────────────

def _entry(app, route_id: str):
    from src.modules.workspace.service import _entry as entry

    return entry(app, route_id)


async def _call(app, caller: ToolCaller, route_id: str, args: Dict[str, Any]) -> Any:
    entry = _entry(app, route_id)
    if entry is None:
        raise ToolError(f"{route_id} isn't served here.")
    allowed = set(entry.query_params) | set(entry.path_params) | set(getattr(entry, "body_fields", ()) or ()) | {"body"}
    result = await invoke_route(caller, entry, {k: v for k, v in args.items() if k in allowed}, app=app,
                                timeout=TIMEOUT_SECONDS)
    return result.get("data")


async def _list_kind(app, caller: ToolCaller, kind: Kind) -> Tuple[str, List[Row], bool]:
    args = {"project_id": caller.project_id} if kind.project_scoped and caller.project_id else {}
    try:
        body = await _call(app, caller, kind.route, args)
    except ToolError as exc:
        logger.debug("Automations: %s not listed (%s)", kind.kind, exc)
        return kind.kind, [], False
    except Exception:
        logger.warning("Automations: listing %s failed", kind.kind, exc_info=True)
        return kind.kind, [], False
    rows: List[Row] = []
    for item in kind.items(body):
        try:
            rows.extend(kind.rows(item))
        except Exception:
            logger.debug("Automations: skipped a %s row", kind.kind, exc_info=True)
    return kind.kind, rows, True


def _urgency(row: Row) -> int:
    if not row["on"]:
        return 2
    return 0 if row["outcome"] in ("firing", "failed") else 1


async def _ai_usage(organization_id: Optional[str]) -> Dict[str, Dict[str, Dict[str, float]]]:
    """What each workflow spent on AI in the last 30 days, from what was logged — never estimated:
    scheduled agent tasks (runs, credits, tokens from each run's usage), apps (AI calls and tokens logged as
    ``app:<id>``: AI fields and AI actions) and AI decisions (runs and their recorded cost). Money (``cost``,
    USD) is the sum of each call's logged list-price cost; ``unpriced`` counts calls whose model has no known
    price, so a total is never shown as complete when it isn't."""
    if not organization_id:
        return {}
    from sqlalchemy import text

    from src.db.session import async_session

    out: Dict[str, Dict[str, Dict[str, float]]] = {"task": {}, "task_cost": {}, "app": {}, "decision": {}}
    queries = {
        "task": ("agent_runs", """SELECT context->>'schedule_id' AS k, count(*) AS runs,
                    coalesce(sum(CAST(usage->>'credits' AS numeric)), 0) AS credits,
                    coalesce(sum(CAST(coalesce(usage->>'tokens_in', '0') AS numeric) + CAST(coalesce(usage->>'tokens_out', '0') AS numeric)), 0) AS tokens
                 FROM agent_runs WHERE CAST(organization_id AS text) = :o AND created_at > now() - interval '30 days'
                   AND context ? 'schedule_id' GROUP BY 1"""),
        "task_cost": ("llm_audit_log", """SELECT r.context->>'schedule_id' AS k, coalesce(sum(l.cost_usd), 0) AS cost,
                    count(*) FILTER (WHERE l.cost_usd IS NULL) AS unpriced
                 FROM agent_runs r JOIN llm_audit_log l ON l.request_id = 'agent:' || CAST(r.id AS text)
                 WHERE CAST(r.organization_id AS text) = :o AND r.created_at > now() - interval '30 days'
                   AND r.context ? 'schedule_id' GROUP BY 1"""),
        "app": ("llm_audit_log", """SELECT split_part(request_id, ':', 2) AS k, count(*) AS calls,
                    coalesce(sum(total_tokens), 0) AS tokens, coalesce(sum(cost_usd), 0) AS cost,
                    count(*) FILTER (WHERE cost_usd IS NULL) AS unpriced
                 FROM llm_audit_log WHERE CAST(organization_id AS text) = :o AND request_id LIKE 'app:%'
                   AND created_at > now() - interval '30 days' GROUP BY 1"""),
        "decision": ("ai_decision_runs", """SELECT CAST(definition_id AS text) AS k, count(*) AS runs, coalesce(sum(cost), 0) AS cost
                 FROM ai_decision_runs WHERE CAST(organization_id AS text) = :o AND created_at > now() - interval '30 days'
                 GROUP BY 1"""),
    }
    try:
        async with async_session() as db:
            for kind, (table, sql) in queries.items():
                if not (await db.execute(text("SELECT to_regclass(:t)"), {"t": table})).scalar():
                    continue
                for r in (await db.execute(text(sql), {"o": str(organization_id)})).mappings().all():
                    if r["k"]:
                        out[kind][str(r["k"])] = {k: float(v) for k, v in r.items() if k != "k" and v is not None}
    except Exception:  # noqa: BLE001 - usage is extra; the list stands without it
        logger.debug("automation AI usage unavailable", exc_info=True)
    for k, money in out.pop("task_cost", {}).items():
        out["task"].setdefault(k, {}).update(money)
    return out


def _attach_usage(rows: List[Row], usage: Dict[str, Dict[str, Dict[str, float]]]) -> None:
    for r in rows:
        if r["kind"] == "task":
            r["ai_30d"] = usage.get("task", {}).get(r["id"])
        elif r["kind"] == "decision":
            r["ai_30d"] = usage.get("decision", {}).get(r["id"])
        elif r["kind"] == "app_automation":
            # Logged per app (its AI fields and AI actions together), so the figure is the app's.
            r["ai_30d"] = usage.get("app", {}).get(r["id"].split(":", 1)[0])
            if r["ai_30d"]:
                r["ai_30d"] = {**r["ai_30d"], "scope": "app"}


async def list_automations(app, caller: ToolCaller, kinds: Optional[List[str]] = None) -> Dict[str, Any]:
    chosen = [k for k in KINDS if not kinds or k.kind in kinds]
    results = await asyncio.gather(*(_list_kind(app, caller, k) for k in chosen))
    rows = [r for _, kind_rows, _ in results for r in kind_rows]
    _attach_usage(rows, await _ai_usage(caller.organization_id))
    # Needs attention first (firing, failed), then what's on by most recent activity, then what's off.
    rows.sort(key=lambda r: str(r.get("last_at") or r.get("next_at") or ""), reverse=True)
    rows.sort(key=_urgency)
    return {"items": rows, "available": {kind: ok for kind, _, ok in results},
            "attention": sum(1 for r in rows if _urgency(r) == 0)}


# ── Switching on or off, through each module's own update route ──────────────────────────────────────

async def set_on(app, caller: ToolCaller, kind: str, row_id: str, on: bool) -> Dict[str, Any]:
    """Switch one automation on or off. Raises ValueError when this kind is switched in its own editor."""
    if kind == "task":
        await _call(app, caller, "agent.edit_schedule", {"schedule_id": row_id, "enabled": on})
    elif kind == "workflow":
        await _call(app, caller, "agent.set_workflow_status", {"workflow_id": row_id, "on": on})
    elif kind == "alert":
        await _call(app, caller, "alerts.update_rule", {"rule_id": row_id, "is_active": on})
    elif kind == "pipeline":
        await _call(app, caller, "pipeline.update_pipeline", {"pipeline_id": row_id, "enabled": on})
    elif kind in ("notebook", "sheet"):
        prefix, param = ("notebook_runs", "notebook_id") if kind == "notebook" else ("workbook_runs", "workbook_id")
        current = ((await _call(app, caller, f"{prefix}.get_schedule", {param: row_id})) or {}).get("schedule")
        if not current:
            raise LookupError("That schedule no longer exists.")
        keep = {k: current[k] for k in ("frequency", "hour", "minute", "weekday", "timezone", "notify", "timeout_s",
                                         "run_parameters") if k in current}
        await _call(app, caller, f"{prefix}.save_schedule", {param: row_id, **keep, "enabled": on})
    elif kind == "trigger":
        await _call(app, caller, "events.update_trigger", {"trigger_id": row_id, "body": {"enabled": on}})
    elif kind == "app_automation":
        app_id, _, automation_id = row_id.partition(":")
        detail = await _call(app, caller, "apps.get_app", {"app_id": app_id}) or {}
        automations = [dict(a) for a in detail.get("automations") or []]
        if not any(str(a.get("id")) == automation_id for a in automations):
            raise LookupError("That automation no longer exists.")
        for a in automations:
            if str(a.get("id")) == automation_id:
                a["enabled"] = on
        await _call(app, caller, "apps.set_automations", {"app_id": app_id, "body": automations})
    else:
        raise ValueError("This one is switched on or off in its own editor.")
    return {"kind": kind, "id": row_id, "on": on}
