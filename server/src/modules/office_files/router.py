"""Docs and Slides API. The browser edits, imports (.docx / .pptx) and exports; this module only stores
the editor's JSON with the same owner / project rules as notebooks and sheets."""

from __future__ import annotations

import copy
import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional, Union

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import Text, and_, cast, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.authentication.rbac.guard import require_permission
from src.modules.data.services.governed_sql import Caller, caller_from_token, resolve_organization
from src.modules.office_files import sharing
from src.modules.office_files.models import OfficeFile, OfficeFileShare, OfficeFileVersion
from src.modules.office_files.schemas import MAX_BODY_BYTES, MAX_META_KEYS, OfficeFileCreate, OfficeFileUpdate, OfficeKind
from src.modules.office_files.sharing import NOUNS
from src.modules.office_files.sharing_router import router as sharing_router
from src.modules.office_files.comments_router import router as comments_router
from src.modules.office_files.seals_router import router as seals_router
from src.modules.office_files.signing_router import router as signing_router

router = APIRouter()
# Fixed paths (people, approvals, links, remote) before "/{file_id}".
router.include_router(sharing_router)
router.include_router(signing_router)
router.include_router(comments_router)
router.include_router(seals_router)


def _uuid(value: Optional[str]) -> Optional[uuid.UUID]:
    if not value:
        return None
    try:
        return uuid.UUID(str(value))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid id") from exc


def check_body(body: Dict[str, Any]) -> Dict[str, Any]:
    """Refuse a body too large to store (pictures are kept inline)."""
    if len(json.dumps(body, separators=(",", ":"), default=str)) > MAX_BODY_BYTES:
        raise HTTPException(status_code=413, detail="This file is too large to save. Use smaller pictures or split it.")
    return body


def serialize(f: OfficeFile, caller: Caller, *, with_body: bool = True, role: Optional[str] = None) -> Dict[str, Any]:
    role = role or ("owner" if str(f.user_id) == caller.user_id else "view")
    out: Dict[str, Any] = {
        "id": str(f.id),
        "kind": f.kind,
        "title": f.title,
        "meta": f.meta or {},
        "visibility": f.visibility,
        "version": f.version,
        "project_id": str(f.project_id) if f.project_id else None,
        "folder_id": str(f.folder_id) if f.folder_id else None,
        "is_owner": role == "owner",
        # owner | edit | view: what this person may do (shares approved by an organization owner or admin)
        "role": role,
        "created_at": f.created_at.isoformat() if f.created_at else None,
        "updated_at": f.updated_at.isoformat() if f.updated_at else None,
    }
    if with_body:
        out["body"] = f.body or {}
    return out


async def load(db: AsyncSession, file_id: str, caller: Caller, *, write: bool) -> tuple:
    """The file and the caller's role (owner | edit | view). Others get 404, as if it didn't exist."""
    f = await db.get(OfficeFile, _uuid(file_id))
    if not f or f.is_deleted:
        raise HTTPException(status_code=404, detail="File not found")
    role = await sharing.my_role(db, f, await sharing.user_ids(db, caller.user_id))
    if role is None:
        raise HTTPException(status_code=404, detail="File not found")
    if write and role == "view":
        raise HTTPException(status_code=403, detail=f"You can view this {NOUNS[f.kind]}. Make a copy to edit it.")
    return f, role


async def load_owned(db: AsyncSession, file_id: str, caller: Caller) -> OfficeFile:
    f, role = await load(db, file_id, caller, write=True)
    if role != "owner":
        raise HTTPException(status_code=403, detail=f"Only the owner can do this to the {NOUNS[f.kind]}.")
    return f


@router.get("")
async def list_files(
    kind: OfficeKind = Query(...),
    project_id: Optional[str] = Query(None, max_length=64),
    q: Optional[str] = Query(None, max_length=200),
    links_to: Optional[str] = Query(None, max_length=64, description="Only files that link to this file (backlinks)"),
    x_organization_id: Optional[str] = Header(None, max_length=64),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Your documents or presentations in the current project, plus the ones shared with you (any project).
    ``q`` matches the title or the text; ``links_to`` keeps the ones that link to that file (a wiki's
    "linked from")."""
    # The sign-in doesn't always carry the organization: the one asked for if they belong to it, else theirs.
    caller = await resolve_organization(caller_from_token(current_token, project_id), db, x_organization_id)
    await require_permission(caller.user_id, "query:execute", organization_id=caller.organization_id, project_id=caller.project_id)
    ids = await sharing.user_ids(db, caller.user_id)
    mine = [uuid.UUID(i) for i in ids if sharing._is_uuid(i)]
    org, proj = _uuid(caller.organization_id), _uuid(caller.project_id)
    shared = select(OfficeFileShare.file_id).where(
        OfficeFileShare.target == "person", OfficeFileShare.status == "active", OfficeFileShare.person_id.in_(mine))
    conds = [
        OfficeFile.kind == kind,
        OfficeFile.is_deleted.is_not(True),
        or_(
            and_(
                OfficeFile.user_id.in_(mine),
                # Files made in the organization, and the person's own files saved before it was recorded
                # (the agent saves the organization; older and app-made files have none).
                or_(OfficeFile.organization_id == org, OfficeFile.organization_id.is_(None)) if org
                else OfficeFile.organization_id.is_(None),
                OfficeFile.project_id == proj if proj else OfficeFile.project_id.is_(None),
            ),
            OfficeFile.id.in_(shared),
        ),
    ]
    if q and q.strip():
        needle = "%" + q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        conds.append(or_(OfficeFile.title.ilike(needle), cast(OfficeFile.body, Text).ilike(needle)))
    if links_to:
        target = _uuid(links_to)  # 404 for anything that isn't an id
        conds.append(cast(OfficeFile.body, Text).like(f"%/docs/{target}%") | cast(OfficeFile.body, Text).like(f"%/slides/{target}%"))
        conds.append(OfficeFile.id != target)
    # Only the list's columns: bodies can be megabytes of pictures.
    rows = (await db.execute(
        select(OfficeFile).where(and_(*conds)).order_by(OfficeFile.updated_at.desc()).limit(500)
    )).scalars().all()
    items = []
    for f in rows:
        items.append(serialize(f, caller, with_body=False, role=await sharing.my_role(db, f, ids)))
    return {"items": items}


async def _create(db: AsyncSession, caller: Caller, body: OfficeFileCreate) -> OfficeFile:
    await require_permission(caller.user_id, "query:save", organization_id=caller.organization_id, project_id=caller.project_id)
    f = OfficeFile(
        kind=body.kind,
        title=body.title.strip()[:200] or "Untitled",
        body=check_body(body.body),
        meta=body.meta,
        user_id=_uuid(caller.user_id),
        organization_id=_uuid(caller.organization_id),
        project_id=_uuid(caller.project_id),
    )
    db.add(f)
    await db.commit()
    await db.refresh(f)
    return f


class SlideDesignRequest(BaseModel):
    design: str
    content: Dict[str, Any] = Field(default_factory=dict)
    theme_id: Optional[str] = None
    brand: Optional[Dict[str, Any]] = None
    # Redesign: the slide as it is; its title, words, notes and id carry over into the new design.
    slide: Optional[Dict[str, Any]] = None


@router.post("/slides/design")
async def design_slide(
    body: SlideDesignRequest,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """A slide laid out by a design in the deck's colours (the editor's New slide › Designs). Nothing is saved: the
    editor adds the slide to the open deck. Pictures are only the ones given inline."""
    from src.modules.office_files import slide_designs as D

    caller_from_token(current_token, None)
    name = D.design_name(body.design)
    if not name:
        raise HTTPException(status_code=400, detail="Unknown design.")
    if len(json.dumps(body.content, default=str)) > 2_000_000:
        raise HTTPException(status_code=413, detail="Too much content for one slide.")
    deck = {"themeId": "brand", "brand": body.brand} if body.brand else {"themeId": body.theme_id or "office"}
    if body.slide:
        from src.modules.office_files.slides_build import outline

        if len(json.dumps(body.slide, default=str)) > 2_000_000:
            raise HTTPException(status_code=413, detail="Too much content for one slide.")
        o = outline({"slides": [body.slide]})[0]
        points = (o.get("bullets") or []) + (o.get("right_bullets") or []) + (o.get("other_text") or [])
        content = D.content_from(name, str(o.get("title") or ""), [str(p) for p in points], str(o.get("subtitle") or ""))
        made = D.build({**content, "design": name, "notes": body.slide.get("notes") or ""}, D.palette_for(deck))
        made["id"] = str(body.slide.get("id") or made["id"])[:64]
        return made
    return D.build({**body.content, "design": name}, D.palette_for(deck))


@router.post("", status_code=201)
async def create_file(
    body: OfficeFileCreate,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """A new document or presentation (blank, or converted from .docx / .pptx in the browser)."""
    caller = caller_from_token(current_token, body.project_id)
    return serialize(await _create(db, caller, body), caller, with_body=False)


@router.get("/{file_id}")
async def get_file(
    file_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    caller = caller_from_token(current_token)
    f, role = await load(db, file_id, caller, write=False)
    return serialize(f, caller, role=role)


VERSION_EVERY = timedelta(minutes=30)
VERSIONS_KEPT, VERSIONS_KEPT_LARGE, LARGE_BODY = 60, 12, 1_500_000


def _who(caller: Caller) -> Optional[uuid.UUID]:
    try:
        return uuid.UUID(str(caller.user_id))
    except ValueError:
        return None


def _version(f: OfficeFile, who: uuid.UUID, source: str, summary: str) -> OfficeFileVersion:
    return OfficeFileVersion(file_id=f.id, version=f.version, title=f.title, body=copy.deepcopy(f.body or {}), meta=dict(f.meta or {}),
                             changed_by=who, source=source, summary=summary[:500])


async def keep_now_and_then(db: AsyncSession, f: OfficeFile, caller: Caller) -> None:
    """While a file is being edited, what it was is kept every half hour, so people can go back. Older ones make room
    (fewer for files full of pictures); named versions and those before the Agent's changes stay."""
    who = _who(caller)
    if who is None or not f.body:
        return
    last = (await db.execute(select(func.max(OfficeFileVersion.created_at)).where(OfficeFileVersion.file_id == f.id))).scalar()
    since = last or f.created_at
    if since is not None and datetime.now(timezone.utc) - since < VERSION_EVERY:
        return
    db.add(_version(f, who, "editor", ""))
    size = len(json.dumps(f.body))
    old = (await db.execute(select(OfficeFileVersion.id).where(OfficeFileVersion.file_id == f.id, OfficeFileVersion.source == "editor")
                            .order_by(OfficeFileVersion.created_at.desc())
                            .offset((VERSIONS_KEPT_LARGE if size > LARGE_BODY else VERSIONS_KEPT) - 1))).scalars().all()
    if old:
        await db.execute(delete(OfficeFileVersion).where(OfficeFileVersion.id.in_(old)))


def keep_before_big_loss(db: AsyncSession, f: OfficeFile, new: Dict[str, Any], caller: Caller) -> bool:
    """A save that takes most of a file away keeps what was there, so it can be restored: emptied by mistake, by a fault
    in an editor, or by someone else."""
    before, after = len(json.dumps(f.body or {})), len(json.dumps(new))
    who = _who(caller)
    if before < 600 or after >= before * 0.4 or who is None:
        return False
    db.add(_version(f, who, "before_loss", "Before most of it was removed"))
    return True


@router.put("/{file_id}")
async def update_file(
    file_id: str,
    body: OfficeFileUpdate,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Save changes (the editor autosaves). ``version`` must match the stored one, so two tabs can't
    silently overwrite each other: the second gets a 409 and reloads."""
    caller = caller_from_token(current_token)
    f, role = await load(db, file_id, caller, write=True)
    if body.version != f.version:
        raise HTTPException(status_code=409, detail=f"This {NOUNS[f.kind]} changed somewhere else. Reload to see the latest version.")
    from src.modules.office_files.seals import FROZEN_MESSAGE, frozen_change

    if frozen_change(f, body.title, body.body):
        raise HTTPException(status_code=409, detail=FROZEN_MESSAGE)
    if body.title is not None:
        f.title = body.title.strip()[:200] or f.title
    if body.body is not None:
        checked = check_body(body.body)
        if not keep_before_big_loss(db, f, checked, caller):
            await keep_now_and_then(db, f, caller)
        f.body = checked
    if body.meta is not None:
        # Merged, not replaced: autosave sends counts (words, slides), and details set at creation (e.g. the
        # report a file was made from) must survive it.
        merged = {**(f.meta or {}), **body.meta}
        if len(merged) > MAX_META_KEYS:
            raise HTTPException(status_code=400, detail="Too many details.")
        f.meta = merged
    f.version = f.version + 1
    f.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(f)
    return serialize(f, caller, with_body=False, role=role)


class NameVersion(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)


@router.post("/{file_id}/versions", status_code=201)
async def name_version(
    file_id: str,
    body: NameVersion,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Keep the file as it is now, under a name."""
    caller = caller_from_token(current_token)
    f, _role = await load(db, file_id, caller, write=True)
    who = _who(caller)
    if who is None:
        raise HTTPException(status_code=403, detail="Sign in to name a version.")
    row = _version(f, who, "named", body.name.strip())
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return {"id": str(row.id), "version": row.version, "summary": row.summary}


@router.get("/{file_id}/versions/{version_id}")
async def get_file_version(
    file_id: str,
    version_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """One kept version, to look at before restoring it."""
    caller = caller_from_token(current_token)
    f, _role = await load(db, file_id, caller, write=False)
    try:
        row = await db.get(OfficeFileVersion, uuid.UUID(version_id))
    except ValueError:
        row = None
    if row is None or row.file_id != f.id:
        raise HTTPException(status_code=404, detail="That version isn't part of this file.")
    return {"id": str(row.id), "version": row.version, "title": row.title, "body": row.body or {}}


@router.get("/{file_id}/versions")
async def list_file_versions(
    file_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """Saved points kept before changes made outside the editor (Aicser Agent, AI apps), newest first."""
    from src.core.tool_registry import ToolCaller, ToolError
    from src.modules.office_files.agent_tools import list_versions

    caller = caller_from_token(current_token)
    try:
        return await list_versions(ToolCaller(user_id=caller.user_id, organization_id=caller.organization_id,
                                              project_id=caller.project_id), file_id)
    except ToolError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{file_id}/versions/{version_id}/restore")
async def restore_file_version(
    file_id: str,
    version_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """Put the file back to a saved point (the current state is kept as a version too)."""
    from src.core.tool_registry import ToolCaller, ToolError
    from src.modules.office_files.agent_tools import restore_version

    caller = caller_from_token(current_token)
    try:
        return await restore_version(ToolCaller(user_id=caller.user_id, organization_id=caller.organization_id,
                                                project_id=caller.project_id),
                                     {"file_id": file_id, "version_id": version_id})
    except ToolError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/{file_id}", status_code=204)
async def delete_file(
    file_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> None:
    caller = caller_from_token(current_token)
    f = await load_owned(db, file_id, caller)
    f.is_deleted = True
    f.deleted_at = datetime.now(timezone.utc)
    await db.commit()


@router.post("/{file_id}/restore")
async def restore_file(
    file_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Undo a delete (the list offers Undo rather than asking to confirm)."""
    caller = caller_from_token(current_token)
    f = await db.get(OfficeFile, _uuid(file_id))
    if not f or str(f.user_id) not in await sharing.user_ids(db, caller.user_id):
        raise HTTPException(status_code=404, detail="File not found")
    f.is_deleted = False
    f.deleted_at = None
    await db.commit()
    await db.refresh(f)
    return serialize(f, caller, with_body=False)


@router.post("/{file_id}/duplicate", status_code=201)
async def duplicate_file(
    file_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """A private copy for the caller (also how someone else's shared file is made editable)."""
    caller = caller_from_token(current_token)
    src, _ = await load(db, file_id, caller, write=False)
    caller = caller_from_token(current_token, str(src.project_id) if src.project_id else None)
    copy = await _create(db, caller, OfficeFileCreate(
        kind=src.kind, title=f"{src.title} (copy)"[:200], body=src.body or {}, meta=src.meta or {},
        project_id=str(src.project_id) if src.project_id else None,
    ))
    return serialize(copy, caller, with_body=False)
