"""Asking named parties to sign one frozen version, then keeping each mark with that version.

A member is identified by their sign-in. A guest is identified by a private link plus a code
sent to the invited address. Agents never send, sign, or decline for someone.
"""

from __future__ import annotations

import copy
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Union

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.config import settings
from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.data.services.governed_sql import caller_from_token
from src.modules.feed.publish_policy import notify_people
from src.modules.office_files.models import OfficeFileSeal, OfficeFileVersion, OfficeSigningParty, OfficeSigningRequest
from src.modules.office_files.seals import (
    accept_statement,
    ceremony_payload,
    clean_mark,
    document_hash,
    sign_payload,
    with_field,
)
from src.modules.office_files.fields import accept_field, for_guest, undecided
from src.modules.office_files.signing import (
    CODE_FAIL_LIMIT,
    CODE_SEND_LIMIT,
    accept_disclosure,
    clean_party,
    code_matches,
    finish,
    guest_link,
    mask_email,
    new_code,
    new_token,
    open_turns,
    plain_text,
    token_hash,
)
from src.modules.pricing.feature_gate import require_plan_feature
from src.modules.user.models import User
from src.shared.middleware.audit_logger import log_audit_event
from src.shared.transactional_email import send_transactional_email

router = APIRouter()


class PartyIn(BaseModel):
    name: str = Field(..., max_length=200)
    email: str = Field(..., max_length=200)
    mark: str = Field("sign", max_length=10)
    field_id: Optional[str] = Field(None, max_length=64)


class SendIn(BaseModel):
    parties: List[PartyIn] = Field(..., min_length=1, max_length=12)
    order: str = Field("sequential", max_length=20)
    disclosure: str = Field(..., max_length=2000)


class ActIn(BaseModel):
    party_id: str
    decline: bool = False
    reason: str = Field("", max_length=500)
    mark_image: str = ""
    statement: str = Field("", max_length=400)
    disclosure: str = Field("", max_length=2000)
    keep: bool = False


class GuestActIn(BaseModel):
    code: str = Field(..., max_length=12)
    decline: bool = False
    reason: str = Field("", max_length=500)
    mark_image: str = ""
    statement: str = Field("", max_length=400)
    disclosure: str = Field("", max_length=2000)


def _ip(request: Request) -> str:
    from src.shared import abuse

    return abuse.address(request)[:64]


def _party_view(party: OfficeSigningParty, *, reveal_email: bool, is_you: bool) -> Dict[str, Any]:
    return {
        "id": str(party.id),
        "position": party.position,
        "name": party.name,
        "email": party.email if reveal_email else mask_email(party.email),
        "kind": party.kind,
        "mark": party.mark,
        "field_id": party.field_id,
        "status": party.status,
        "is_you": is_you,
        "declined_reason": party.declined_reason or "",
        "acted_at": party.acted_at.isoformat() if party.acted_at else None,
    }


def _request_view(
    request_row: OfficeSigningRequest,
    parties: list,
    *,
    caller_ids: set,
    current_hash: str,
    reveal_all: bool,
) -> Dict[str, Any]:
    you = next((p for p in parties if p.user_id and p.user_id in caller_ids), None)
    return {
        "id": str(request_row.id),
        "status": request_row.status,
        "order": request_row.order_mode,
        "version": request_row.version,
        "hash_short": request_row.content_hash[:12],
        "matches_current": request_row.content_hash == current_hash,
        "sender_name": request_row.sender_name,
        "disclosure": request_row.disclosure,
        "sent_at": request_row.sent_at.isoformat() if request_row.sent_at else None,
        "completed_at": request_row.completed_at.isoformat() if request_row.completed_at else None,
        "parties": [
            _party_view(
                party,
                reveal_email=reveal_all or (you is not None and party.id == you.id),
                is_you=you is not None and party.id == you.id,
            )
            for party in parties
        ],
        "you": None if you is None else {
            "party_id": str(you.id),
            "can_act": request_row.status == "sent" and you.status == "current",
            "mark": you.mark,
            "field_id": you.field_id,
        },
    }


async def _parties(db: AsyncSession, request_id) -> list:
    return list((await db.execute(
        select(OfficeSigningParty)
        .where(OfficeSigningParty.request_id == request_id)
        .order_by(OfficeSigningParty.position.asc())
    )).scalars().all())


async def _latest(db: AsyncSession, file_id) -> Optional[OfficeSigningRequest]:
    return (await db.execute(
        select(OfficeSigningRequest)
        .where(OfficeSigningRequest.file_id == file_id)
        .order_by(OfficeSigningRequest.sent_at.desc())
        .limit(1)
    )).scalar_one_or_none()


async def _open_request(db: AsyncSession, file_id) -> Optional[OfficeSigningRequest]:
    return (await db.execute(
        select(OfficeSigningRequest).where(
            OfficeSigningRequest.file_id == file_id,
            OfficeSigningRequest.status == "sent",
        )
    )).scalar_one_or_none()


async def supersede_open(db: AsyncSession, file_id) -> None:
    """A new version ends a request that is still out, or one a party declined."""
    rows = (await db.execute(
        select(OfficeSigningRequest).where(
            OfficeSigningRequest.file_id == file_id,
            OfficeSigningRequest.status.in_(("sent", "declined")),
        )
    )).scalars().all()
    for row in rows:
        row.status = "superseded"


def _states(parties: list) -> list:
    return [{"position": p.position, "status": p.status} for p in parties]


def _apply_states(parties: list, states: list) -> None:
    by_pos = {item["position"]: item["status"] for item in states}
    for party in parties:
        party.status = by_pos[party.position]


async def _member_by_email(db: AsyncSession, email: str) -> Optional[User]:
    return (await db.execute(
        select(User).where(func.lower(User.email) == email)
    )).scalars().first()


async def _email_ready() -> bool:
    try:
        from src.core.system_settings.runtime_config import get_effective_email_config

        config = await get_effective_email_config()
        return bool(config.get("enabled"))
    except Exception:
        return False


def _invite_text(sender: str, title: str, link: str, *, waiting: bool) -> str:
    if waiting:
        return (
            f"{sender} will ask you to sign \"{title}\" after an earlier party.\n\n"
            "Keep this link. When it is your turn, open it and ask for a code. "
            "The code arrives in a second email and works for 10 minutes. Your mark applies only to this version.\n\n"
            f"{link}\n"
        )
    return (
        f"{sender} asked you to sign \"{title}\".\n\n"
        "Open this link and ask for a code. The code arrives in a second email and works for 10 minutes. "
        "Your mark applies only to this version.\n\n"
        f"{link}\n"
    )


def _code_text(title: str, code: str) -> str:
    return (
        f"Your code for \"{title}\" is {code}. It works for 10 minutes. "
        "If you did not ask for it, ignore this email.\n"
    )


async def _notify_member(db: AsyncSession, user_id: str, *, actor_id: str, title: str, file_id: str) -> None:
    await notify_people(
        db,
        [user_id],
        actor_id=actor_id,
        metadata={"kind": "document_signing", "title": title, "href": f"/docs/{file_id}", "status": "pending"},
    )


@router.get("/{file_id}/signing")
async def get_signing(
    file_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """The latest signing request on this document, for anyone who can open it."""
    from src.modules.office_files.router import load
    from src.modules.office_files.sharing import user_ids

    caller = caller_from_token(current_token)
    f, _role = await load(db, file_id, caller, write=False)
    if f.kind != "document":
        raise HTTPException(status_code=404, detail="Only a document can be signed.")
    row = await _latest(db, f.id)
    if row is None:
        return {"request": None}
    parties = await _parties(db, row.id)
    ids = await user_ids(db, caller.user_id)
    reveal = row.created_by in ids
    return {"request": _request_view(row, parties, caller_ids=ids, current_hash=document_hash(f.title or "", f.body or {}), reveal_all=reveal)}


@router.post("/{file_id}/signing", dependencies=[Depends(require_plan_feature("govern"))])
async def send_signing(
    file_id: str,
    body: SendIn,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Freeze this version and ask each party to put their mark on it."""
    from src.modules.office_files.router import load
    from src.modules.office_files.seals_router import _signer_name
    from src.modules.office_files.sharing import my_role, user_ids

    disclosure = accept_disclosure(body.disclosure)
    if not disclosure:
        raise HTTPException(status_code=400, detail="Confirm the electronic-signature notice before sending.")
    if body.order not in ("sequential", "parallel"):
        raise HTTPException(status_code=400, detail="Choose in order, or all at once.")
    named = []
    seen = set()
    fields_used: set = set()
    for raw in body.parties:
        party = clean_party(raw.model_dump())
        if party is None:
            raise HTTPException(status_code=400, detail="Each party needs a name, an email, and a mark.")
        if party["email"] in seen:
            raise HTTPException(status_code=400, detail="Each party needs their own email.")
        seen.add(party["email"])
        if party["field_id"] and party["field_id"] in fields_used:
            raise HTTPException(status_code=400, detail="Two people can't sign in the same place.")
        fields_used.add(party["field_id"])
        named.append(party)
    if len(named) > 12:
        raise HTTPException(status_code=400, detail="Ask at most 12 parties.")

    caller = caller_from_token(current_token)
    f, _role = await load(db, file_id, caller, write=True)
    if f.kind != "document":
        raise HTTPException(status_code=404, detail="Only a document can be signed.")
    if await _open_request(db, f.id):
        raise HTTPException(status_code=409, detail="This document is already out for signature.")
    if undecided(f.body or {}):
        raise HTTPException(status_code=409, detail="Accept or reject the suggestions first: people sign a finished document.")
    for party in named:
        try:
            accept_field(f.body, party["field_id"], party["mark"])
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    resolved = []
    for party in named:
        member = await _member_by_email(db, party["email"])
        if member is not None:
            role = await my_role(db, f, await user_ids(db, str(member.id)))
            if role is None:
                raise HTTPException(
                    status_code=400,
                    detail=f"Share the document with {party['name']} before asking them to sign.",
                )
            resolved.append({**party, "kind": "member", "user_id": str(member.id), "token": None})
        else:
            token, hashed = new_token()
            resolved.append({**party, "kind": "guest", "user_id": None, "token": token, "token_hash": hashed})

    if any(party["kind"] == "guest" for party in resolved) and not await _email_ready():
        raise HTTPException(
            status_code=400,
            detail="Add an outbound email provider before inviting someone who is not a member.",
        )

    now = datetime.now(timezone.utc)
    content_hash = document_hash(f.title or "", f.body or {})
    request_row = OfficeSigningRequest(
        file_id=f.id,
        organization_id=uuid.UUID(caller.organization_id) if _is_uuid(caller.organization_id) else None,
        version=f.version,
        content_hash=content_hash,
        status="sent",
        order_mode=body.order,
        created_by=caller.user_id,
        sender_name=(await _signer_name(db, caller.user_id))[:200],
        disclosure=disclosure,
        sent_at=now,
    )
    db.add(request_row)
    await db.flush()
    rows = []
    for index, party in enumerate(resolved):
        row = OfficeSigningParty(
            request_id=request_row.id,
            position=index,
            kind=party["kind"],
            user_id=party["user_id"],
            email=party["email"],
            name=party["name"],
            mark=party["mark"],
            field_id=party["field_id"],
            status="pending",
            token_hash=party.get("token_hash"),
            code_sent_count=0,
            code_fails=0,
        )
        rows.append(row)
        db.add(row)
    states = _states(rows)
    open_turns(states, body.order)
    _apply_states(rows, states)
    f.frozen = True
    if _is_uuid(caller.user_id):
        db.add(OfficeFileVersion(
            file_id=f.id,
            version=f.version,
            title=f.title,
            body=copy.deepcopy(f.body or {}),
            meta=dict(f.meta or {}),
            changed_by=uuid.UUID(caller.user_id),
            source="signing",
            summary="Sent for signature.",
        ))

    for party, row in zip(resolved, rows):
        if party["kind"] != "guest":
            continue
        sent = await send_transactional_email(
            [party["email"]],
            f"Please sign \"{f.title or 'Document'}\"",
            _invite_text(
                request_row.sender_name,
                f.title or "Document",
                guest_link(settings.FRONTEND_URL, party["token"]),
                waiting=row.status != "current",
            ),
        )
        if not sent:
            raise HTTPException(status_code=400, detail=f"The invitation to {party['email']} could not be sent.")
    for row in rows:
        if row.status == "current" and row.kind == "member" and row.user_id:
            await _notify_member(db, row.user_id, actor_id=caller.user_id, title=f.title or "Document", file_id=str(f.id))

    await db.commit()
    await log_audit_event(
        "document_signing_sent",
        category="governance",
        user_id=caller.user_id,
        org_id=caller.organization_id,
        resource_type="office_file",
        resource_id=str(f.id),
        action="send",
        metadata={"order": body.order, "parties": len(rows), "content_hash": content_hash, "version": f.version},
    )
    ids = await user_ids(db, caller.user_id)
    return {"request": _request_view(request_row, rows, caller_ids=ids, current_hash=content_hash, reveal_all=True)}


@router.post("/{file_id}/signing/act", dependencies=[Depends(require_plan_feature("govern"))])
async def act_signing(
    file_id: str,
    body: ActIn,
    request: Request,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """The member whose turn it is applies their mark, or declines."""
    from src.modules.office_files.router import load
    from src.modules.office_files.sharing import user_ids

    caller = caller_from_token(current_token)
    f, _role = await load(db, file_id, caller, write=False)
    if f.kind != "document":
        raise HTTPException(status_code=404, detail="Only a document can be signed.")
    request_row = await _open_request(db, f.id)
    if request_row is None:
        raise HTTPException(status_code=409, detail="There is no signature request waiting.")
    parties = await _parties(db, request_row.id)
    ids = await user_ids(db, caller.user_id)
    party = next((row for row in parties if str(row.id) == body.party_id), None)
    if party is None or not party.user_id or party.user_id not in ids:
        raise HTTPException(status_code=403, detail="This signature is for someone else.")
    if party.status != "current":
        raise HTTPException(status_code=409, detail="It is not your turn yet.")
    await _act(db, f, request_row, parties, party, body, signer_id=caller.user_id, auth="login", ip=_ip(request))
    await _after_act(db, f, request_row, parties, actor_id=caller.user_id)
    await db.commit()
    return {"request": _request_view(request_row, parties, caller_ids=ids, current_hash=document_hash(f.title or "", f.body or {}), reveal_all=request_row.created_by in ids)}


@router.get("/signing-guest/{token}")
async def guest_view(token: str, db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """What an invited guest may read before they apply their mark."""
    party, request_row, f = await _guest(db, token)
    others = await _parties(db, request_row.id)
    return {
        "title": f.title or "Document",
        "text": plain_text(f.body or {}),
        "body": for_guest(f.body or {}),
        "field_id": party.field_id,
        "seals": await _guest_seals(db, f, request_row),
        "hash_short": request_row.content_hash[:12],
        "status": request_row.status,
        "your_status": party.status,
        "mark": party.mark,
        "name": party.name,
        "sender_name": request_row.sender_name,
        "disclosure": request_row.disclosure,
        "can_act": request_row.status == "sent" and party.status == "current",
        "parties": [{"name": row.name, "status": row.status, "is_you": row.id == party.id} for row in others],
    }


@router.post("/signing-guest/{token}/code")
async def guest_code(token: str, db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Email a short-lived code to the address on the invitation."""
    party, request_row, f = await _guest(db, token)
    if request_row.status != "sent" or party.status != "current":
        raise HTTPException(status_code=409, detail="It is not your turn.")
    if party.code_sent_count >= CODE_SEND_LIMIT:
        raise HTTPException(status_code=429, detail="Too many codes were sent. Ask the sender to start again.")
    code, hashed, expires = new_code()
    sent = await send_transactional_email([party.email], f"Your code for \"{f.title or 'Document'}\"", _code_text(f.title or "Document", code))
    if not sent:
        raise HTTPException(status_code=400, detail="The code could not be emailed.")
    party.code_hash = hashed
    party.code_expires_at = expires
    party.code_sent_count = party.code_sent_count + 1
    party.code_fails = 0
    await db.commit()
    return {"sent": True, "email": mask_email(party.email)}


@router.post("/signing-guest/{token}")
async def guest_act(
    token: str,
    body: GuestActIn,
    request: Request,
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """A guest applies their mark, or declines, after the emailed code."""
    party, request_row, f = await _guest(db, token)
    if request_row.status != "sent" or party.status != "current":
        raise HTTPException(status_code=409, detail="It is not your turn.")
    if party.code_fails >= CODE_FAIL_LIMIT:
        raise HTTPException(status_code=429, detail="Too many wrong codes. Ask for a new one.")
    if not code_matches(party.code_hash, body.code, party.code_expires_at):
        party.code_fails = party.code_fails + 1
        await db.commit()
        raise HTTPException(status_code=400, detail="That code is not right, or it has expired.")
    parties = await _parties(db, request_row.id)
    party = next(row for row in parties if row.id == party.id)
    await _act(db, f, request_row, parties, party, body, signer_id=f"guest:{party.id}", auth="email_code", ip=_ip(request))
    await _after_act(db, f, request_row, parties, actor_id=request_row.created_by)
    await db.commit()
    return {"status": request_row.status, "your_status": party.status}


async def _guest_seals(db: AsyncSession, f, request_row) -> List[Dict[str, Any]]:
    """The marks already on this version, shown in their places."""
    rows = (await db.execute(select(OfficeFileSeal).where(
        OfficeFileSeal.file_id == f.id, OfficeFileSeal.content_hash == request_row.content_hash))).scalars().all()
    return [{"id": str(r.id), "mark": r.mark, "mark_image": r.mark_image, "signer_name": r.signer_name, "field_id": r.field_id,
             "created_at": r.created_at.isoformat() if r.created_at else None} for r in rows]


async def _guest(db: AsyncSession, token: str):
    from src.modules.office_files.models import OfficeFile

    party = (await db.execute(
        select(OfficeSigningParty).where(OfficeSigningParty.token_hash == token_hash(token))
    )).scalar_one_or_none()
    if party is None:
        raise HTTPException(status_code=404, detail="This invitation is not valid.")
    request_row = await db.get(OfficeSigningRequest, party.request_id)
    f = await db.get(OfficeFile, request_row.file_id) if request_row else None
    if request_row is None or f is None or f.is_deleted:
        raise HTTPException(status_code=404, detail="This invitation is not valid.")
    return party, request_row, f


async def _act(db, f, request_row, parties, party, body, *, signer_id: str, auth: str, ip: str) -> None:
    now = datetime.now(timezone.utc)
    if body.decline:
        reason = (body.reason or "").strip()[:500]
        if not reason:
            raise HTTPException(status_code=400, detail="Say why you are not signing.")
        party.status = "declined"
        party.declined_reason = reason
        party.acted_at = now
        party.ip_address = ip
        party.auth_method = auth
        return
    disclosure = accept_disclosure(body.disclosure)
    try:
        statement = accept_statement(body.statement)
    except ValueError:
        statement = ""
    if not disclosure or not statement:
        raise HTTPException(status_code=400, detail="Confirm the notice and that you are applying your mark.")
    try:
        image = clean_mark(body.mark_image)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    content_hash = document_hash(f.title or "", f.body or {})
    if content_hash != request_row.content_hash:
        raise HTTPException(status_code=409, detail="This version changed. Ask the sender to send it again.")
    stamp = now.replace(microsecond=0).isoformat()
    payload = with_field(ceremony_payload(
        str(f.id), f.version, content_hash, party.mark, signer_id, party.email, auth, statement, stamp
    ), party.field_id)
    seal = OfficeFileSeal(
        file_id=f.id,
        version=f.version,
        content_hash=content_hash,
        mark=party.mark,
        mark_image=image,
        signer_id=signer_id[:64],
        signer_name=party.name[:200],
        signer_email=party.email,
        auth_method=auth,
        field_id=party.field_id,
        statement=statement,
        disclosure=disclosure,
        payload=payload,
        seal=sign_payload(payload),
        created_at=datetime.fromisoformat(stamp),
    )
    db.add(seal)
    await db.flush()
    if getattr(body, "keep", False) and auth == "login":
        from src.modules.office_files.seals_router import keep_mark

        await keep_mark(db, signer_id, party.mark, image)
    party.status = "signed"
    party.seal_id = seal.id
    party.disclosure = disclosure
    party.auth_method = auth
    party.ip_address = ip
    party.acted_at = now


async def _after_act(db, f, request_row, parties, *, actor_id: str) -> None:
    before = {party.id: party.status for party in parties}
    states = _states(parties)
    status = finish(states, request_row.order_mode)
    _apply_states(parties, states)
    request_row.status = status
    if status == "completed":
        request_row.completed_at = datetime.now(timezone.utc)
    event = {"completed": "document_signing_completed", "declined": "document_signing_declined"}.get(status)
    if event:
        await log_audit_event(
            event,
            category="governance",
            user_id=actor_id,
            org_id=str(request_row.organization_id) if request_row.organization_id else None,
            resource_type="office_file",
            resource_id=str(f.id),
            action=status,
            metadata={"content_hash": request_row.content_hash, "version": request_row.version},
        )
    for party in parties:
        if party.status != "current" or before.get(party.id) == "current":
            continue
        if party.kind == "member" and party.user_id:
            await _notify_member(db, party.user_id, actor_id=actor_id, title=f.title or "Document", file_id=str(f.id))
        elif party.kind == "guest":
            await send_transactional_email(
                [party.email],
                f"It is your turn to sign \"{f.title or 'Document'}\"",
                f"It is your turn to sign \"{f.title or 'Document'}\". Open the link from the invitation and ask for a code.\n",
            )


def _is_uuid(value: Optional[str]) -> bool:
    try:
        uuid.UUID(str(value))
        return True
    except (ValueError, TypeError):
        return False
