"""One permanent record for a request someone has to decide: what an outside AI client (MCP) wants to change today,
and any other kind that registers here later. It survives restarts, shows in the decider's My work while it waits,
and keeps who decided what and when.

A request has one decider (``decider_id``: the sign-in id the caller carries). ``decide`` is atomic: only the decider,
only while pending and not expired, and only once.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Dict, List, Optional

from sqlalchemy import Column, DateTime, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB, UUID

from src.db.base import Base
from src.db.session import async_session

logger = logging.getLogger(__name__)


class ApprovalRequest(Base):
    __tablename__ = "approval_requests"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    organization_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    kind = Column(String(40), nullable=False)                 # e.g. mcp_change
    decider_id = Column(String(64), nullable=False, index=True)
    requested_by = Column(String(64), nullable=True)
    title = Column(String(300), nullable=False)
    summary = Column(Text, nullable=True)
    href = Column(String(500), nullable=True)
    payload = Column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    status = Column(String(12), nullable=False, server_default="pending")  # pending | approved | declined | withdrawn
    decided_at = Column(DateTime(timezone=True), nullable=True)
    expires_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=text("now()"))


def _now() -> datetime:
    return datetime.now(timezone.utc)


def to_dict(r: ApprovalRequest) -> Dict[str, Any]:
    expired = r.status == "pending" and r.expires_at is not None and r.expires_at < _now()
    return {"id": r.id.hex, "organization_id": str(r.organization_id or ""), "kind": r.kind, "decider_id": r.decider_id,
            "requested_by": r.requested_by, "title": r.title, "summary": r.summary, "href": r.href,
            "payload": dict(r.payload or {}), "status": "expired" if expired else r.status,
            "created_at": int(r.created_at.timestamp()) if r.created_at else None,
            "decided_at": int(r.decided_at.timestamp()) if r.decided_at else None,
            "expires_at": int(r.expires_at.timestamp()) if r.expires_at else None}


def _uuid(value: Any) -> Optional[uuid.UUID]:
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError):
        return None


async def create(kind: str, *, decider_id: str, title: str, summary: Optional[str] = None, href: Optional[str] = None,
                 organization_id: Any = None, requested_by: Optional[str] = None, payload: Optional[Dict[str, Any]] = None,
                 ttl_seconds: Optional[int] = None, request_id: Optional[uuid.UUID] = None) -> Dict[str, Any]:
    """Open a request. ``href`` may contain ``{id}``."""
    rid = request_id or uuid.uuid4()
    row = ApprovalRequest(id=rid, organization_id=_uuid(organization_id), kind=kind, decider_id=str(decider_id),
                          requested_by=requested_by, title=title[:300], summary=summary,
                          href=href.replace("{id}", rid.hex) if href else None, payload=payload or {},
                          expires_at=_now() + timedelta(seconds=ttl_seconds) if ttl_seconds else None)
    async with async_session() as db:
        db.add(row)
        await db.commit()
        await db.refresh(row)
        return to_dict(row)


async def get(request_id: str) -> Optional[Dict[str, Any]]:
    rid = _uuid(request_id)
    if rid is None:
        return None
    async with async_session() as db:
        row = await db.get(ApprovalRequest, rid)
        return to_dict(row) if row is not None else None


async def decide(request_id: str, user_id: str, approve: bool) -> Optional[Dict[str, Any]]:
    """Approve or decline, once, by the decider, before it expires. None when that isn't possible."""
    rid = _uuid(request_id)
    if rid is None:
        return None
    async with async_session() as db:
        done = (await db.execute(text(
            "UPDATE approval_requests SET status = :s, decided_at = now() WHERE id = :id AND decider_id = :u "
            "AND status = 'pending' AND (expires_at IS NULL OR expires_at > now()) RETURNING id"),
            {"s": "approved" if approve else "declined", "id": rid, "u": str(user_id)})).first()
        await db.commit()
        if not done:
            return None
        return to_dict(await db.get(ApprovalRequest, rid, populate_existing=True))


async def waiting_for(db: Any, user_id: str, limit: int = 30) -> List[Dict[str, Any]]:
    """Requests this person still has to decide (for My work)."""
    rows = (await db.execute(text(
        "SELECT id FROM approval_requests WHERE decider_id = :u AND status = 'pending' "
        "AND (expires_at IS NULL OR expires_at > now()) ORDER BY created_at DESC LIMIT :n"),
        {"u": str(user_id), "n": limit})).scalars().all()
    out = []
    for rid in rows:
        row = await db.get(ApprovalRequest, rid)
        if row is not None:
            out.append(to_dict(row))
    return out


# What happens after a decision belongs to the module that opened the request: it registers a handler for its kind
# (an assistant's task resumes, an app step moves on). The handler gets the decided request.
Handler = Callable[[Dict[str, Any]], Awaitable[None]]
_handlers: Dict[str, Handler] = {}


def on_decided(kind: str, handler: Handler) -> None:
    _handlers[kind] = handler


async def decide_and_follow(request_id: str, user_id: str, approve: bool) -> Optional[Dict[str, Any]]:
    """``decide``, then the kind's handler. The decision stands even when the handler fails (it is logged)."""
    done = await decide(request_id, user_id, approve)
    if done is None:
        return None
    handler = _handlers.get(done["kind"])
    if handler is not None:
        try:
            await handler(done)
        except Exception:  # noqa: BLE001
            logger.exception("approval follow-up failed for %s", done["id"])
    return done


async def siblings(group_key: str) -> List[Dict[str, Any]]:
    """Every request opened together for one decision (payload ``group_key``)."""
    async with async_session() as db:
        rows = (await db.execute(text("SELECT id FROM approval_requests WHERE payload->>'group_key' = :k "
                                      "ORDER BY created_at"), {"k": group_key})).scalars().all()
        return [to_dict(await db.get(ApprovalRequest, rid)) for rid in rows]


async def withdraw(ids: List[str]) -> None:
    """Close requests nobody needs to decide any more (another approver already did, or the decision fell)."""
    uids = [u for u in (_uuid(i) for i in ids) if u is not None]
    if not uids:
        return
    async with async_session() as db:
        await db.execute(text("UPDATE approval_requests SET status = 'withdrawn', decided_at = now() "
                              "WHERE id = ANY(:ids) AND status = 'pending'"), {"ids": uids})
        await db.commit()


def handles(kind: str) -> bool:
    return kind in _handlers
