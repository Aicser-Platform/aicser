"""Event triggers: when an event of a type arrives and its conditions hold, do something — start an Aicser Agent
task with the event in hand, or send a message. A trigger acts as the person who made it, with their access and
the organization's autonomy rules, so it can never do more than they can. Each fires once per event.
"""

from __future__ import annotations

import json
import logging
import uuid
from typing import Any, Dict, List, Optional

from sqlalchemy import text

from src.core import events as E
from src.db.session import async_session

logger = logging.getLogger(__name__)

ACTIONS = ("agent", "notify")
MAX_TRIGGERS_PER_ORG = 200


class TriggerError(ValueError):
    pass


def clean(body: Dict[str, Any]) -> Dict[str, Any]:
    """A trigger as stored, or TriggerError saying what's wrong."""
    event_type = str(body.get("event_type") or "").strip()
    if event_type not in E.EVENT_TYPES:
        raise TriggerError(f"Pick one of these events: {', '.join(sorted(E.EVENT_TYPES))}.")
    conditions = []
    for c in body.get("conditions") or []:
        if not isinstance(c, dict) or not str(c.get("field") or "").strip():
            raise TriggerError("Each condition needs a field, an op and a value.")
        op = str(c.get("op") or "eq")
        if op not in ("eq", "ne", "gt", "gte", "lt", "lte", "contains", "in", "empty", "not_empty"):
            raise TriggerError(f"Unknown condition op {op}.")
        conditions.append({"field": str(c["field"])[:80], "op": op, "value": c.get("value")})
    action = body.get("action") or {}
    kind = action.get("kind")
    if kind not in ACTIONS:
        raise TriggerError("The action is either an agent task (kind \"agent\" with a goal) or a message (kind \"notify\").")
    if kind == "agent":
        goal = str(action.get("goal") or "").strip()
        if len(goal) < 5:
            raise TriggerError("Say what the agent should do when it happens.")
        # agent_id: one of the organization's assistants does it, with its own instructions, tools and rules.
        action = {"kind": "agent", "goal": goal[:2000], "skill_id": action.get("skill_id"),
                  **({"agent_id": str(action["agent_id"])[:64]} if action.get("agent_id") else {})}
    else:
        words = str(action.get("text") or "").strip()
        if not words:
            raise TriggerError("Say what the message should say.")
        channels = [c for c in (action.get("channels") or []) if isinstance(c, dict)][:5]
        action = {"kind": "notify", "text": words[:2000], "channels": channels, "telegram_me": bool(action.get("telegram_me", not channels))}
    name = str(body.get("name") or "").strip() or E.EVENT_TYPES[event_type]["label"]
    return {"name": name[:200], "event_type": event_type, "conditions": conditions, "action": action,
            "enabled": bool(body.get("enabled", True))}


def _row(r: Any) -> Dict[str, Any]:
    return {"id": str(r["id"]), "name": r["name"], "event_type": r["event_type"], "conditions": r["conditions"] or [],
            "action": r["action"] or {}, "enabled": r["enabled"], "created_by": str(r["created_by"]),
            "created_at": r["created_at"].isoformat() if r["created_at"] else None,
            "last_fired_at": r["last_fired_at"].isoformat() if r["last_fired_at"] else None, "fires": r["fires"]}


async def create(organization_id: str, user_id: str, body: Dict[str, Any], project_id: Optional[str] = None) -> Dict[str, Any]:
    t = clean(body)
    async with async_session() as db:
        n = (await db.execute(text("SELECT count(*) FROM event_triggers WHERE organization_id = CAST(:o AS uuid)"),
                              {"o": organization_id})).scalar()
        if int(n or 0) >= MAX_TRIGGERS_PER_ORG:
            raise TriggerError(f"An organization can keep up to {MAX_TRIGGERS_PER_ORG} triggers.")
        row = (await db.execute(text(
            "INSERT INTO event_triggers (organization_id, project_id, name, event_type, conditions, action, enabled, created_by) "
            "VALUES (CAST(:o AS uuid), CAST(:p AS uuid), :n, :t, CAST(:c AS jsonb), CAST(:a AS jsonb), :e, CAST(:u AS uuid)) RETURNING *"),
            {"o": organization_id, "p": project_id, "n": t["name"], "t": t["event_type"], "c": json.dumps(t["conditions"]),
             "a": json.dumps(t["action"]), "e": t["enabled"], "u": user_id})).mappings().first()
        await db.commit()
    return _row(row)


async def list_for(organization_id: str) -> List[Dict[str, Any]]:
    async with async_session() as db:
        rows = (await db.execute(text("SELECT * FROM event_triggers WHERE organization_id = CAST(:o AS uuid) "
                                      "ORDER BY created_at DESC"), {"o": organization_id})).mappings().all()
    return [_row(r) for r in rows]


async def get(organization_id: str, trigger_id: str) -> Dict[str, Any]:
    async with async_session() as db:
        row = (await db.execute(text("SELECT * FROM event_triggers WHERE id = CAST(:i AS uuid) AND organization_id = CAST(:o AS uuid)"),
                                {"i": str(uuid.UUID(trigger_id)), "o": organization_id})).mappings().first()
    if not row:
        raise TriggerError("No such trigger.")
    return _row(row)


async def update(organization_id: str, trigger_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
    current = await get(organization_id, trigger_id)
    if set(body) <= {"enabled"}:
        merged = {**current, "enabled": bool(body.get("enabled"))}
    else:
        merged = clean({**current, **body})
    async with async_session() as db:
        row = (await db.execute(text(
            "UPDATE event_triggers SET name = :n, event_type = :t, conditions = CAST(:c AS jsonb), action = CAST(:a AS jsonb), "
            "enabled = :e WHERE id = CAST(:i AS uuid) AND organization_id = CAST(:o AS uuid) RETURNING *"),
            {"n": merged["name"], "t": merged["event_type"], "c": json.dumps(merged["conditions"]), "a": json.dumps(merged["action"]),
             "e": merged["enabled"], "i": trigger_id, "o": organization_id})).mappings().first()
        await db.commit()
    return _row(row)


async def delete(organization_id: str, trigger_id: str) -> bool:
    async with async_session() as db:
        gone = (await db.execute(text("DELETE FROM event_triggers WHERE id = CAST(:i AS uuid) AND organization_id = CAST(:o AS uuid) "
                                      "RETURNING id"), {"i": trigger_id, "o": organization_id})).scalar()
        await db.commit()
    return bool(gone)


async def recent_events(organization_id: str, event_type: Optional[str] = None, limit: int = 50) -> List[Dict[str, Any]]:
    async with async_session() as db:
        rows = (await db.execute(text(
            "SELECT id, type, subject, payload, created_at FROM platform_events WHERE organization_id = CAST(:o AS uuid) "
            + ("AND type = :t " if event_type else "") + "ORDER BY id DESC LIMIT :n"),
            {"o": organization_id, "t": event_type, "n": max(1, min(200, limit))})).mappings().all()
    return [{"id": r["id"], "type": r["type"], "subject": r["subject"], "payload": r["payload"],
             "created_at": r["created_at"].isoformat() if r["created_at"] else None} for r in rows]


# ── Firing ──────────────────────────────────────────────────────────────────────────────────

async def _claim(trigger_id: str, event_id: int) -> bool:
    async with async_session() as db:
        got = (await db.execute(text("INSERT INTO event_trigger_fires (trigger_id, event_id) VALUES (CAST(:t AS uuid), :e) "
                                     "ON CONFLICT DO NOTHING RETURNING trigger_id"), {"t": trigger_id, "e": event_id})).scalar()
        await db.commit()
    return bool(got)


async def _record(trigger_id: str, event_id: int, outcome: str, detail: str = "") -> None:
    async with async_session() as db:
        await db.execute(text("UPDATE event_trigger_fires SET outcome = :o, detail = :d WHERE trigger_id = CAST(:t AS uuid) AND event_id = :e"),
                         {"o": outcome[:40], "d": detail[:1000], "t": trigger_id, "e": event_id})
        await db.execute(text("UPDATE event_triggers SET last_fired_at = now(), fires = fires + 1 WHERE id = CAST(:t AS uuid)"),
                         {"t": trigger_id})
        await db.commit()


async def _assistant_context(agent_id: str, user_id: str, organization_id: str) -> Optional[Dict[str, Any]]:
    """The assistant's task settings, as the trigger's maker may use it; None when they no longer may."""
    from fastapi import HTTPException

    try:
        from src.enterprise.modules.embed import agents as A
    except Exception:  # noqa: BLE001 - Community Edition: no assistants
        return None
    try:
        async with async_session() as db:
            scope = await A.run_scope(db, agent_id, user_id, organization_id)
    except HTTPException:
        return None
    if not (scope.get("abilities") or {}).get("actions"):
        return None  # an assistant that only answers can't take on a task
    return {**A.agent_task_context(scope), "_project_id": scope.get("project_id")}


async def _act(trigger: Dict[str, Any], event: Dict[str, Any]) -> tuple:
    action = trigger["action"]
    if action.get("kind") == "agent":
        try:
            from src.modules.agent import service as AS
        except Exception:  # noqa: BLE001 - Community Edition: no agent
            return "skipped", "Aicser Agent isn't part of this edition."
        facts = json.dumps(event.get("payload") or {}, default=str)[:3000]
        goal = E.render(action["goal"], event) + f"\n\nWhat happened ({event['type']}): {facts}"
        context: Dict[str, Any] = {"event_id": event["id"], "trigger_id": trigger["id"]}
        try:
            async with async_session() as db:
                linked = (await db.execute(text("SELECT telegram_chat_id FROM users WHERE id::text = :u"),
                                           {"u": trigger["created_by"]})).scalar()
            if linked:
                context["reply_on"] = "telegram"  # they hear back where they chat
            if action.get("agent_id"):
                assistant = await _assistant_context(action["agent_id"], trigger["created_by"], event["organization_id"])
                if assistant is None:
                    return "skipped", "That assistant isn't available to whoever made this trigger."
                context.update(assistant)
            project_id = context.pop("_project_id", None)
            run = await AS.start_task(user_id=trigger["created_by"], organization_id=event["organization_id"], goal=goal,
                                      trigger="event", title=trigger["name"][:80], extra_context=context,
                                      project_id=project_id)
            return "started", str(run.get("id"))
        except Exception as exc:  # noqa: BLE001 - not entitled, a bad goal…: recorded on the firing
            return "failed", str(exc)[:500]
    from src.shared.deliver import deliver, telegram_to_user

    words = E.render(action.get("text") or "", event)
    sent = 0
    if action.get("channels"):
        sent += (await deliver(action["channels"], trigger["name"], words, organization_id=event["organization_id"])).get("sent", 0)
    if action.get("telegram_me"):
        sent += int(await telegram_to_user(trigger["created_by"], f"🔔 {trigger['name']}\n{words}"))
    return ("sent" if sent else "not_sent"), f"{sent} sent"


async def on_event(event: Dict[str, Any]) -> None:
    """Subscriber: fire the organization's enabled triggers for this event whose conditions hold."""
    if not event.get("organization_id"):
        return
    async with async_session() as db:
        rows = (await db.execute(text(
            "SELECT * FROM event_triggers WHERE organization_id = CAST(:o AS uuid) AND event_type = :t AND enabled"),
            {"o": event["organization_id"], "t": event["type"]})).mappings().all()
    for row in rows:
        trigger = _row(row)
        if not E.matches(trigger["conditions"], event.get("payload") or {}):
            continue
        if trigger["action"].get("kind") == "agent" and (event.get("payload") or {}).get("from_event"):
            continue  # a task a trigger started never starts another task this way (no loops)
        if not await _claim(trigger["id"], event["id"]):
            continue  # already fired for this event
        outcome, detail = await _act(trigger, event)
        await _record(trigger["id"], event["id"], outcome, detail)


E.subscribe(on_event)
