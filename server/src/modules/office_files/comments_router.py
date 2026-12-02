"""Comments on documents: threads anchored to some words, replies, resolving. Wiki-style review.

Whoever can open the document reads and adds comments (view access included: commenting is how
readers give feedback). Authors edit or delete their own; the author, the owner or an editor
resolves a thread. The owner and the thread's people get a notice in the bell.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Union

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.data.services.governed_sql import caller_from_token
from src.modules.office_files.models import OfficeFileComment

router = APIRouter()


class CommentIn(BaseModel):
    body: str = Field(..., min_length=1, max_length=4000)
    quote: Optional[str] = Field(None, max_length=500)
    parent_id: Optional[str] = Field(None, max_length=64)
    # The id the editor gives the comment mark; when absent the server makes one.
    id: Optional[str] = Field(None, max_length=64)


class CommentPatch(BaseModel):
    body: Optional[str] = Field(None, min_length=1, max_length=4000)
    resolved: Optional[bool] = None


def _uuid(value: Optional[str]) -> Optional[uuid.UUID]:
    if not value:
        return None
    try:
        return uuid.UUID(str(value))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Not found") from exc


async def _names(db: AsyncSession, ids: List[str]) -> Dict[str, str]:
    if not ids:
        return {}
    rows = (await db.execute(text(
        "SELECT CAST(id AS TEXT), COALESCE(NULLIF(TRIM(CONCAT(first_name, ' ', last_name)), ''), username, email) "
        "FROM users WHERE id = ANY(CAST(:ids AS uuid[]))"), {"ids": ids})).all()
    return {r[0]: r[1] for r in rows}


def _json(c: OfficeFileComment, names: Dict[str, str], me: set) -> Dict[str, Any]:
    return {
        "id": str(c.id), "parent_id": str(c.parent_id) if c.parent_id else None, "body": c.body, "quote": c.quote,
        "author_id": str(c.author_id), "author": names.get(str(c.author_id)) or "Someone",
        "mine": str(c.author_id) in me, "resolved": c.resolved_at is not None,
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "updated_at": c.updated_at.isoformat() if c.updated_at else None,
    }


async def _file(db: AsyncSession, file_id: str, token: Any):
    from src.modules.office_files import sharing
    from src.modules.office_files.router import load

    caller = caller_from_token(token)
    f, role = await load(db, file_id, caller, write=False)
    if f.kind != "document":
        raise HTTPException(status_code=400, detail="Comments are on documents.")
    me = await sharing.user_ids(db, caller.user_id)
    return f, role, caller, me


@router.get("/{file_id}/comments")
async def list_comments(file_id: str, current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                        db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    f, _role, _caller, me = await _file(db, file_id, current_token)
    rows = (await db.execute(select(OfficeFileComment).where(
        OfficeFileComment.file_id == f.id, OfficeFileComment.is_deleted.is_not(True))
        .order_by(OfficeFileComment.created_at.asc()))).scalars().all()
    names = await _names(db, list({str(c.author_id) for c in rows}))
    return {"items": [_json(c, names, me) for c in rows]}


@router.post("/{file_id}/comments", status_code=201)
async def add_comment(file_id: str, body: CommentIn, current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                      db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    f, _role, caller, me = await _file(db, file_id, current_token)
    parent = None
    if body.parent_id:
        parent = await db.get(OfficeFileComment, _uuid(body.parent_id))
        if not parent or parent.file_id != f.id or parent.is_deleted:
            raise HTTPException(status_code=404, detail="That thread is gone.")
        if parent.parent_id:  # replies hang off the thread's first comment
            parent = await db.get(OfficeFileComment, parent.parent_id)
    c = OfficeFileComment(id=_uuid(body.id) or uuid.uuid4(), file_id=f.id, parent_id=parent.id if parent else None,
                          author_id=_uuid(caller.user_id), body=body.body.strip(),
                          quote=(body.quote or "").strip()[:500] or None)
    db.add(c)
    # The owner and everyone already in the thread hear about it (not the author).
    people = {str(f.user_id)}
    if parent:
        people.add(str(parent.author_id))
        rows = (await db.execute(select(OfficeFileComment.author_id).where(OfficeFileComment.parent_id == parent.id))).scalars().all()
        people.update(str(r) for r in rows)
    try:
        from src.modules.feed import publish_policy as policy

        await policy.notify_people(db, [p for p in people if p not in me], actor_id=caller.user_id, metadata={
            "kind": "office_comment", "title": f.title, "what": "a reply" if parent else "a comment",
            "text": c.body[:200], "href": f"/docs/{f.id}?comment={(parent or c).id}"})
    except Exception:  # a missing notice never loses the comment
        pass
    await db.commit()
    await db.refresh(c)
    names = await _names(db, [str(c.author_id)])
    return _json(c, names, me)


@router.patch("/{file_id}/comments/{comment_id}")
async def update_comment(file_id: str, comment_id: str, body: CommentPatch,
                         current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                         db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    f, role, caller, me = await _file(db, file_id, current_token)
    c = await db.get(OfficeFileComment, _uuid(comment_id))
    if not c or c.file_id != f.id or c.is_deleted:
        raise HTTPException(status_code=404, detail="Comment not found")
    mine = str(c.author_id) in me
    if body.body is not None:
        if not mine:
            raise HTTPException(status_code=403, detail="Only its author can change a comment.")
        c.body = body.body.strip()
    if body.resolved is not None:
        if not (mine or role in ("owner", "edit")):
            raise HTTPException(status_code=403, detail="The author or an editor resolves a thread.")
        c.resolved_at = datetime.now(timezone.utc) if body.resolved else None
        c.resolved_by = _uuid(caller.user_id) if body.resolved else None
    await db.commit()
    await db.refresh(c)
    return _json(c, await _names(db, [str(c.author_id)]), me)


@router.delete("/{file_id}/comments/{comment_id}", status_code=204)
async def delete_comment(file_id: str, comment_id: str, current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                         db: AsyncSession = Depends(get_async_session)) -> None:
    f, role, _caller, me = await _file(db, file_id, current_token)
    c = await db.get(OfficeFileComment, _uuid(comment_id))
    if not c or c.file_id != f.id or c.is_deleted:
        raise HTTPException(status_code=404, detail="Comment not found")
    if not (str(c.author_id) in me or role == "owner"):
        raise HTTPException(status_code=403, detail="Only its author or the owner can delete a comment.")
    c.is_deleted = True
    c.deleted_at = datetime.now(timezone.utc)
    await db.commit()
