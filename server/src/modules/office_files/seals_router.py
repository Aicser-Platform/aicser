"""Applying a mark to a document, and opening a new version afterwards.

Signing is a person's act in Docs. The routes stay hidden from agents: an assistant does not
apply someone else's mark.
"""

from __future__ import annotations

import copy
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Union

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.data.services.governed_sql import caller_from_token
from src.modules.data.utils.credentials import decrypt_text, encrypt_text
from src.modules.office_files.fields import accept_field, undecided
from src.modules.office_files.models import OfficeFileSeal, OfficeFileVersion, OfficeUserMark
from src.modules.office_files.seals import (
    MARKS,
    STATEMENTS,
    accept_statement,
    clean_mark,
    document_hash,
    payload_for,
    sign_payload,
    verified,
    with_field,
)
from src.modules.office_files.signing import accept_disclosure
from src.modules.pricing.feature_gate import require_plan_feature
from src.modules.user.models import User
from src.shared.middleware.audit_logger import log_audit_event

router = APIRouter()


class SealIn(BaseModel):
    mark: str = Field(..., max_length=10)
    mark_image: str
    statement: str = Field(..., max_length=400)
    disclosure: str = Field(..., max_length=2000)
    field_id: Optional[str] = Field(None, max_length=64)
    keep: bool = Field(False, description="Keep the mark to use again")


async def keep_mark(db: AsyncSession, user_id: str, mark: str, image: str) -> None:
    row = await db.get(OfficeUserMark, (str(user_id), mark))
    if row is None:
        db.add(OfficeUserMark(user_id=str(user_id), mark=mark, image=encrypt_text(image)))
    else:
        row.image, row.updated_at = encrypt_text(image), datetime.now(timezone.utc)


class MarkIn(BaseModel):
    image: str


@router.get("/me/marks")
async def my_marks(current_token: Union[str, dict] = Depends(JWTCookieBearer()), db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """This person's own kept signature, stamp and thumbprint image."""
    caller = caller_from_token(current_token)
    rows = (await db.execute(select(OfficeUserMark).where(OfficeUserMark.user_id == str(caller.user_id)))).scalars().all()
    marks = {}
    for row in rows:
        try:
            marks[row.mark] = decrypt_text(row.image)
        except Exception:  # noqa: BLE001 - kept under a key that is gone: they draw it again
            continue
    return {"marks": marks}


@router.put("/me/marks/{mark}")
async def keep_my_mark(mark: str, body: MarkIn, current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                       db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Keep a mark to use again."""
    if mark not in MARKS:
        raise HTTPException(status_code=400, detail="Choose a signature, a stamp, or a thumbprint.")
    try:
        image = clean_mark(body.image)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await keep_mark(db, caller_from_token(current_token).user_id, mark, image)
    await db.commit()
    return {"kept": True}


@router.delete("/me/marks/{mark}")
async def forget_my_mark(mark: str, current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                         db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Forget a kept mark. Documents already signed keep theirs."""
    row = await db.get(OfficeUserMark, (str(caller_from_token(current_token).user_id), mark))
    if row is not None:
        await db.delete(row)
        await db.commit()
    return {"kept": False}


def _public(row: OfficeFileSeal, current_hash: str) -> Dict[str, Any]:
    ok = verified(row.payload, row.seal)
    return {
        "id": str(row.id),
        "mark": row.mark,
        "signer_name": row.signer_name,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "version": row.version,
        "hash_short": row.content_hash[:12],
        "verified": ok,
        "matches_current": ok and row.content_hash == current_hash,
        "mark_image": row.mark_image,
        "field_id": row.field_id,
    }


async def _rows(db: AsyncSession, file_id) -> list:
    return list((await db.execute(
        select(OfficeFileSeal).where(OfficeFileSeal.file_id == file_id).order_by(OfficeFileSeal.created_at.asc())
    )).scalars().all())


def _listing(f, rows) -> Dict[str, Any]:
    current = document_hash(f.title or "", f.body or {})
    seals = [_public(row, current) for row in rows]
    return {
        "statement": next(iter(STATEMENTS)),
        "statements": sorted(STATEMENTS),
        "frozen": bool(getattr(f, "frozen", False)),
        "hash_short": current[:12],
        "seals": seals,
    }


async def _signer_name(db: AsyncSession, user_id: str) -> str:
    row = None
    try:
        uid = uuid.UUID(user_id)
    except ValueError:
        uid = None
    if uid is not None:
        row = await db.get(User, uid)
        if row is None:
            row = (await db.execute(select(User).where(User.user_id == uid))).scalar_one_or_none()
    if row is None:
        return "Signed-in member"
    name = " ".join(part for part in (row.first_name, row.last_name) if part).strip()
    return name or row.username or ((row.email or "Signed-in member").split("@")[0])


@router.get("/{file_id}/seals")
async def list_seals(
    file_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """The marks on this document, and whether each one still matches the version open now."""
    from src.modules.office_files.router import load

    caller = caller_from_token(current_token)
    f, _role = await load(db, file_id, caller, write=False)
    if f.kind != "document":
        raise HTTPException(status_code=404, detail="Only a document can be signed.")
    return _listing(f, await _rows(db, f.id))


@router.post("/{file_id}/seals", dependencies=[Depends(require_plan_feature("govern"))])
async def seal_file(
    file_id: str,
    body: SealIn,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Seal the saved version with this person's mark. The body they agree to is the one stored,
    not a copy sent with the request."""
    if body.mark not in MARKS:
        raise HTTPException(status_code=400, detail="Choose a signature, a stamp, or a thumbprint.")
    try:
        image = clean_mark(body.mark_image)
        statement = accept_statement(body.statement)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    disclosure = accept_disclosure(body.disclosure)
    if not disclosure:
        raise HTTPException(status_code=400, detail="Confirm the electronic-signature notice before signing.")
    from src.modules.office_files.router import load

    caller = caller_from_token(current_token)
    f, _role = await load(db, file_id, caller, write=True)
    if f.kind != "document":
        raise HTTPException(status_code=404, detail="Only a document can be signed.")
    from src.modules.office_files.signing_router import _open_request

    if await _open_request(db, f.id):
        raise HTTPException(status_code=409, detail="This document was sent for signature. Each party applies their own mark.")
    if undecided(f.body or {}):
        raise HTTPException(status_code=409, detail="Accept or reject the suggestions first: people sign a finished document.")
    try:
        field_id = accept_field(f.body, body.field_id, body.mark)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    content_hash = document_hash(f.title or "", f.body or {})
    if field_id and any(r.field_id == field_id and r.content_hash == content_hash for r in await _rows(db, f.id)):
        raise HTTPException(status_code=409, detail="That place is already signed.")
    existing = next((
        row for row in await _rows(db, f.id)
        if row.signer_id == caller.user_id and row.mark == body.mark and row.content_hash == content_hash and row.field_id == field_id
    ), None)
    if existing is None:
        stamp = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
        payload = with_field(payload_for(str(f.id), f.version, content_hash, body.mark, caller.user_id, statement, stamp), field_id)
        row = OfficeFileSeal(
            file_id=f.id,
            version=f.version,
            content_hash=content_hash,
            mark=body.mark,
            mark_image=image,
            signer_id=caller.user_id,
            signer_name=(await _signer_name(db, caller.user_id))[:200],
            statement=statement,
            disclosure=disclosure,
            auth_method="login",
            field_id=field_id,
            payload=payload,
            seal=sign_payload(payload),
            created_at=datetime.fromisoformat(stamp),
        )
        db.add(row)
        f.frozen = True
        if body.keep:
            await keep_mark(db, caller.user_id, body.mark, image)
        await db.commit()
        await log_audit_event(
            "document_sealed",
            category="governance",
            user_id=caller.user_id,
            org_id=caller.organization_id,
            resource_type="office_file",
            resource_id=str(f.id),
            action="seal",
            metadata={"mark": body.mark, "content_hash": content_hash, "version": f.version},
        )
    return _listing(f, await _rows(db, f.id))


@router.post("/{file_id}/revise", dependencies=[Depends(require_plan_feature("govern"))])
async def revise_file(
    file_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Keep the signed version, and let the document change again. The seals stay on the old version."""
    from src.modules.office_files.router import load

    caller = caller_from_token(current_token)
    f, _role = await load(db, file_id, caller, write=True)
    if f.kind != "document":
        raise HTTPException(status_code=404, detail="Only a document can be signed.")
    if not getattr(f, "frozen", False):
        raise HTTPException(status_code=400, detail="This document is not signed.")
    try:
        changed_by = uuid.UUID(caller.user_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Sign in to continue.") from exc
    from src.modules.office_files.signing_router import supersede_open

    await supersede_open(db, f.id)
    db.add(OfficeFileVersion(
        file_id=f.id,
        version=f.version,
        title=f.title,
        body=copy.deepcopy(f.body or {}),
        meta=dict(f.meta or {}),
        changed_by=changed_by,
        source="revise",
        summary="Opened a new version after a signature.",
    ))
    f.frozen = False
    f.version = f.version + 1
    f.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await log_audit_event(
        "document_revised",
        category="governance",
        user_id=caller.user_id,
        org_id=caller.organization_id,
        resource_type="office_file",
        resource_id=str(f.id),
        action="revise",
        metadata={"version": f.version},
    )
    return {"frozen": False, "version": f.version}
