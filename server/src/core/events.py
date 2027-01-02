"""One event stream for the whole platform: what happened, saved first, then handed to whoever acts on it.

    await publish(org_id, "shop.order.placed", subject=order_id, payload={...}, actor_id=user_id)

An event is written to ``platform_events`` before anything acts on it, so a restart loses nothing. A dispatcher
(right after publishing, and every minute from the worker) takes undelivered events in order, each by one process
at a time (row locks, SKIP LOCKED), and hands it to every subscriber:

- event triggers ("when a new order over 50,000 comes in, start the agent on …"; modules/events),
- Aicser Agent tasks waiting for it (agent/waits.py),
- anything else a module registers with ``subscribe``.

A subscriber that fails doesn't stop the others or the event; each one keeps its own record of what it has done
(a trigger fires once per event) so a re-delivery after a crash is harmless.

Event types are ``<area>.<thing>.<what happened>``; EVENT_TYPES lists the ones the platform publishes, with what
their payload carries, for people picking a trigger and for the agent.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Awaitable, Callable, Dict, List, Optional

logger = logging.getLogger(__name__)

EVENT_TYPES: Dict[str, Dict[str, Any]] = {
    "agent.task.finished": {"label": "A task handed to an AI agent finished", "fields": ["run_id", "status", "answer", "agent"]},
    "shop.order.placed": {"label": "A customer placed an order", "fields": ["app_id", "order_id", "number", "total", "customer", "fulfilment"]},
    "shop.order.status": {"label": "An order moved on", "fields": ["app_id", "order_id", "number", "status", "total"]},
    "shop.payment.received": {"label": "An order was paid", "fields": ["app_id", "order_id", "number", "amount", "reference"]},
    "shop.stock.low": {"label": "A product is running low", "fields": ["app_id", "product", "on_hand", "reorder_level"]},
    "shop.sale.recorded": {"label": "A sale was recorded", "fields": ["app_id", "amount", "product", "paid_by", "customer"]},
    "message.received": {"label": "Someone wrote on WhatsApp, Telegram, Messenger or Instagram",
                         "fields": ["thread_id", "contact_id", "contact", "phone", "provider", "account_id", "text", "kind"]},
    "app.record.created": {"label": "A record was added to an app", "fields": ["app_id", "app", "entity", "record_id", "values"]},
    "app.record.updated": {"label": "A record changed in an app", "fields": ["app_id", "app", "entity", "record_id", "values", "changed"]},
    "app.record.deleted": {"label": "A record was removed from an app", "fields": ["app_id", "app", "entity", "record_id"]},
    "alert.fired": {"label": "An alert fired", "fields": ["rule_id", "name", "value", "message"]},
    "agent.run.finished": {"label": "An Aicser Agent task finished", "fields": ["run_id", "goal", "status", "answer"]},
    "workflow.run.finished": {"label": "A workflow run finished", "fields": ["workflow_id", "run_id", "status", "error"]},
    "incident.opened": {"label": "A new incident opened", "fields": ["incident_id", "cause", "title", "severity", "href"]},
    "agent.exchange.updated": {"label": "A partner company's agent replied, or a message to one moved on",
                               "fields": ["exchange_id", "message_id", "state", "reply"]},
    "agent.commitment.decided": {"label": "The people who decide said yes or no to a commitment to a partner",
                                 "fields": ["commitment_id", "status", "terms"]},
    "agent.colleague.answered": {"label": "A colleague's assistant answered a request, or it was declined or cancelled",
                                 "fields": ["request_id", "status", "colleague", "answer"]},
}


def _with_failures() -> None:
    """Failures and recoveries anywhere on the platform (src/core/ops_signals.py)."""
    from src.core.ops_signals import failure_event_types

    EVENT_TYPES.update(failure_event_types())


_with_failures()

Subscriber = Callable[[Dict[str, Any]], Awaitable[None]]
_SUBSCRIBERS: List[Subscriber] = []
BATCH = 100


# Modules that act on events; loaded by the dispatcher so the server and the worker both have them.
SUBSCRIBER_MODULES = ("src.modules.events.triggers", "src.modules.agent.waits", "src.modules.agent.workflows",
                      "src.modules.catalog.ops_incidents", "src.modules.calendars.push")
_loaded = False


def load_subscribers() -> None:
    global _loaded
    if _loaded:
        return
    import importlib

    for name in SUBSCRIBER_MODULES:
        try:
            importlib.import_module(name)
        except Exception as exc:  # noqa: BLE001 - e.g. the agent isn't in Community Edition
            logger.debug("event subscriber %s not loaded: %s", name, exc)
    _loaded = True


def subscribe(fn: Subscriber) -> Subscriber:
    """Register an async callable that receives every event as {"id", "organization_id", "type", "subject", "payload",
    "actor_id", "created_at"}. Idempotent per function."""
    if fn not in _SUBSCRIBERS:
        _SUBSCRIBERS.append(fn)
    return fn


def _jsonable(payload: Any) -> Any:
    return json.loads(json.dumps(payload or {}, default=str))


async def publish(organization_id: Optional[str], type_: str, *, subject: Optional[str] = None,
                  payload: Optional[Dict[str, Any]] = None, actor_id: Optional[str] = None, dispatch: bool = True) -> Optional[int]:
    """Record an event; deliver it soon. Never raises into the caller: an event that can't be recorded is logged."""
    from sqlalchemy import text

    from src.db.session import async_session

    try:
        async with async_session() as db:
            event_id = (await db.execute(text(
                "INSERT INTO platform_events (organization_id, type, subject, payload, actor_id) "
                "VALUES (CAST(:o AS uuid), :t, :s, CAST(:p AS jsonb), CAST(:a AS uuid)) RETURNING id"),
                {"o": str(organization_id) if organization_id else None, "t": type_[:80], "s": (str(subject)[:200] if subject else None),
                 "p": json.dumps(_jsonable(payload)), "a": str(actor_id) if actor_id else None})).scalar()
            await db.commit()
    except Exception as exc:  # noqa: BLE001 - an event must never break the change that caused it
        logger.warning("event %s not recorded: %s", type_, exc)
        return None
    if dispatch:
        try:
            asyncio.get_running_loop().create_task(_dispatch_soon())
        except RuntimeError:
            pass
    return event_id


async def _dispatch_soon() -> None:
    try:
        await dispatch_pending()
    except Exception as exc:  # noqa: BLE001 - the worker's sweep picks it up
        logger.debug("event dispatch deferred: %s", exc)


async def dispatch_pending(limit: int = BATCH) -> int:
    """Deliver undelivered events in order. Returns how many were delivered."""
    from sqlalchemy import text

    from src.db.session import async_session

    load_subscribers()
    delivered = 0
    async with async_session() as db:
        rows = (await db.execute(text(
            "SELECT id, organization_id, type, subject, payload, actor_id, created_at FROM platform_events "
            "WHERE dispatched_at IS NULL ORDER BY id LIMIT :n FOR UPDATE SKIP LOCKED"), {"n": limit})).mappings().all()
        for row in rows:
            event = {"id": row["id"], "organization_id": str(row["organization_id"]) if row["organization_id"] else None,
                     "type": row["type"], "subject": row["subject"], "payload": row["payload"] or {},
                     "actor_id": str(row["actor_id"]) if row["actor_id"] else None,
                     "created_at": row["created_at"].isoformat() if row["created_at"] else None}
            for fn in list(_SUBSCRIBERS):
                try:
                    await fn(event)
                except Exception as exc:  # noqa: BLE001 - one subscriber never stops the others
                    logger.warning("event %s subscriber %s failed: %s", event["id"], getattr(fn, "__name__", fn), exc)
            await db.execute(text("UPDATE platform_events SET dispatched_at = now() WHERE id = :i"), {"i": row["id"]})
            delivered += 1
        await db.commit()
    return delivered


# ── Matching an event's payload ─────────────────────────────────────────────────────────────

def field(payload: Dict[str, Any], path: str) -> Any:
    value: Any = payload
    for part in str(path or "").split("."):
        if isinstance(value, dict):
            value = value.get(part)
        else:
            return None
    return value


def _num(v: Any) -> Optional[float]:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def matches(conditions: List[Dict[str, Any]], payload: Dict[str, Any]) -> bool:
    """All conditions hold: {"field": "total", "op": "gt", "value": 50000} (ops: eq ne gt gte lt lte contains in
    empty not_empty). Numbers compare as numbers, everything else as text."""
    for c in conditions or []:
        got = field(payload, c.get("field", ""))
        want = c.get("value")
        op = c.get("op", "eq")
        if op == "empty":
            ok = got in (None, "", [], {})
        elif op == "not_empty":
            ok = got not in (None, "", [], {})
        elif op in ("gt", "gte", "lt", "lte"):
            a, b = _num(got), _num(want)
            ok = a is not None and b is not None and {"gt": a > b, "gte": a >= b, "lt": a < b, "lte": a <= b}[op]
        elif op == "contains":
            ok = str(want).casefold() in str(got or "").casefold()
        elif op == "in":
            ok = str(got) in {str(x) for x in (want or [])}
        elif op == "ne":
            ok = str(got) != str(want)
        else:
            a, b = _num(got), _num(want)
            ok = (a == b) if a is not None and b is not None else str(got) == str(want)
        if not ok:
            return False
    return True


def render(template: str, event: Dict[str, Any]) -> str:
    """{field} placeholders in a trigger's words, from the event's payload ({type}, {subject} too)."""
    import re

    data = {"type": event.get("type"), "subject": event.get("subject"), **(event.get("payload") or {})}

    def sub(m):
        value = field(data, m.group(1))
        return "" if value is None else str(value)[:500]

    return re.sub(r"\{([a-zA-Z0-9_.]+)\}", sub, template or "")
