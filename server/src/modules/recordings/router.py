"""Recordings API: record, play, trim, share, and turn into a step-by-step document."""

from __future__ import annotations

import json
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional, Union

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.edition import is_ee_enabled
from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.authentication.rbac.guard import require_permission
from src.modules.data.services.governed_sql import Caller, caller_from_token, resolve_organization
from src.modules.recordings import service as S
from src.modules.recordings.models import Recording

router = APIRouter()
Token = Union[str, dict]


async def _caller(token: Any, db: AsyncSession, project_id: Optional[str] = None) -> Caller:
    return await resolve_organization(caller_from_token(token, project_id), db)


async def _may(caller: Caller, permission: str) -> bool:
    try:
        await require_permission(caller.user_id, permission, organization_id=caller.organization_id, project_id=caller.project_id)
        return True
    except HTTPException:
        return False


async def _ai_on(caller: Caller) -> bool:
    return is_ee_enabled() and await _may(caller, "ai:use")


async def _not_switched_off(caller: Caller) -> None:
    """Settings › Menu › Screen recorder: off."""
    if not is_ee_enabled() or not caller.organization_id:
        return
    from src.modules.ai.services.org_ai_settings import read_section

    items = (await read_section(caller.organization_id, "menu") or {}).get("items") or {}
    if items.get("recordings") == "off":
        raise HTTPException(status_code=403, detail="Your organization turned the screen recorder off.")


# ── making one ───────────────────────────────────────────────────────────────

class NewRecording(BaseModel):
    title: str = Field("", max_length=200)
    mime: Literal["video/mp4", "video/webm"] = "video/webm"
    project_id: Optional[str] = Field(None, max_length=64)


@router.post("", status_code=201)
async def create_recording(body: NewRecording, current_token: Token = Depends(JWTCookieBearer()),
                           db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Start keeping a recording; its video arrives in parts while it is made."""
    caller = await _caller(current_token, db, body.project_id)
    await require_permission(caller.user_id, "query:save", organization_id=caller.organization_id, project_id=caller.project_id)
    await _not_switched_off(caller)
    r = Recording(title=body.title.strip(), mime=body.mime, user_id=S.uid(caller.user_id), organization_id=S.uid(caller.organization_id),
                  project_id=S.uid(caller.project_id), parts=[], steps=[], images={}, cuts=[], audio=[], transcript={}, ai={}, documents=[])
    db.add(r)
    await db.commit()
    await db.refresh(r)
    return {**S.serialize(r, caller), "ai": await _ai_on(caller)}


async def _body(request: Request, limit: int) -> bytes:
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > limit:
            raise HTTPException(status_code=413, detail="That piece is too large.")
    if not data:
        raise HTTPException(status_code=400, detail="Nothing was sent.")
    return bytes(data)


@router.put("/{recording_id}/parts/{n}")
async def put_part(recording_id: str, n: int, request: Request, current_token: Token = Depends(JWTCookieBearer()),
                   db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """One piece of the video (sent again, it replaces itself)."""
    if not 0 <= n < 20_000:
        raise HTTPException(status_code=400, detail="That piece isn't expected.")
    caller = await _caller(current_token, db)
    data = await _body(request, S.MAX_PART)
    r = await S.load(db, recording_id, caller, write=True)
    if r.status != "recording":
        raise HTTPException(status_code=409, detail="This recording is already finished.")
    if (r.size or 0) + len(data) > S.MAX_SIZE:
        raise HTTPException(status_code=413, detail="This recording is at its largest. Stop and start another.")
    key = await S.store(r, data, f"part-{n:05d}", r.mime)
    r = await S.load(db, recording_id, caller, write=True, lock=True)
    old = [p for p in r.parts or [] if p["n"] == n]
    r.parts = [p for p in r.parts or [] if p["n"] != n] + [{"n": n, "key": key, "size": len(data)}]
    r.size = sum(p["size"] for p in r.parts)
    await db.commit()
    if old and old[0]["key"] != key:
        await S.drop(r, [old[0]["key"]])
    return {"n": n, "size": r.size}


@router.put("/{recording_id}/audio/{n}")
async def put_audio(recording_id: str, n: int, request: Request, at_ms: int = Query(0, ge=0),
                    current_token: Token = Depends(JWTCookieBearer()), db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """A short piece of the voice for the transcript; kept only until it has been read. Not taken when AI is off."""
    caller = await _caller(current_token, db)
    if not await _ai_on(caller):
        raise HTTPException(status_code=403, detail="AI isn't on for you.")
    data = await _body(request, S.MAX_AUDIO_PART)
    if data[:4] != b"RIFF":
        raise HTTPException(status_code=400, detail="The voice is sent as WAV.")
    r = await S.load(db, recording_id, caller, write=True)
    key = await S.store(r, data, f"audio-{n:05d}.wav", "audio/wav")
    r = await S.load(db, recording_id, caller, write=True, lock=True)
    r.audio = [a for a in r.audio or [] if a["n"] != n] + [{"n": n, "key": key, "at_ms": at_ms}]
    await db.commit()
    return {"n": n}


@router.post("/{recording_id}/steps", status_code=201)
async def add_step(recording_id: str, at_ms: int = Form(..., ge=0), kind: Literal["mark", "click", "screen"] = Form("mark"),
                   text: str = Form("", max_length=300), box: str = Form("", max_length=200), picture: Optional[UploadFile] = File(None),
                   current_token: Token = Depends(JWTCookieBearer()), db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """A moment worth showing: marked by the person, a click in Aicser, or a new screen. ``box``: the part of its picture
    that matters ({x, y, w, h}, shares of it); the whole picture is kept either way."""
    caller = await _caller(current_token, db)
    try:
        part = S.clean_box(json.loads(box)) if box else None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="A box is x, y, w and h between 0 and 1.") from exc
    r = await S.load(db, recording_id, caller, write=True)
    if len(r.steps or []) >= S.MAX_STEPS:
        raise HTTPException(status_code=400, detail=f"A recording holds at most {S.MAX_STEPS} steps.")
    name = None
    info = None
    if picture is not None:
        data = await picture.read(S.MAX_IMAGE + 1)
        if len(data) > S.MAX_IMAGE or data[:3] != b"\xff\xd8\xff":
            raise HTTPException(status_code=400, detail="A step's picture is a JPEG of at most 2 MB.")
        name = uuid.uuid4().hex[:16]
        info = {"key": await S.store(r, data, f"step-{name}.jpg", "image/jpeg"), "size": len(data)}
    r = await S.load(db, recording_id, caller, write=True, lock=True)
    step = {"id": uuid.uuid4().hex[:12], "at_ms": at_ms, "kind": kind, "text": text.strip(), "image": name, "box": part}
    r.steps = sorted([*(r.steps or []), step], key=lambda s: s["at_ms"])
    if name:
        r.images = {**(r.images or {}), name: info}
        r.poster = r.poster or name
    await db.commit()
    return step


class Finish(BaseModel):
    duration_ms: int = Field(..., ge=0, le=24 * 3600 * 1000)
    title: Optional[str] = Field(None, max_length=200)
    transcribe: bool = False


@router.post("/{recording_id}/finish")
async def finish_recording(recording_id: str, body: Finish, current_token: Token = Depends(JWTCookieBearer()),
                           db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """All of it has arrived: it can be watched. With ``transcribe``, AI reads the voice and writes a summary."""
    caller = await _caller(current_token, db)
    r = await S.load(db, recording_id, caller, write=True, lock=True)
    parts = S.ready_parts(r)
    if not parts:
        raise HTTPException(status_code=400, detail="Nothing was recorded.")
    if [p["n"] for p in parts] != list(range(len(parts))):
        raise HTTPException(status_code=409, detail="Some of the recording hasn't arrived yet.")
    r.status, r.duration_ms = "ready", body.duration_ms
    if body.title and body.title.strip():
        r.title = body.title.strip()
    read = body.transcribe and bool(r.audio) and await _ai_on(caller)
    r.transcript = {"status": "waiting"} if read else {"status": "none"}
    if not read and r.audio:
        await S.drop(r, [a["key"] for a in r.audio])
        r.audio = []
    await db.commit()
    await db.refresh(r)
    if read:
        from src.shared.jobs.client import enqueue_job

        await enqueue_job("transcribe_recording", recording_id=str(r.id))
    return S.serialize(r, caller, full=True)


# ── finding and watching ─────────────────────────────────────────────────────

@router.get("")
async def list_recordings(project_id: Optional[str] = Query(None, max_length=64), q: Optional[str] = Query(None, max_length=200),
                          unfinished: bool = Query(False, description="Yours that stopped before they were saved"),
                          current_token: Token = Depends(JWTCookieBearer()), db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Recordings you may watch here: yours, and those shared with this project or your organization."""
    caller = await _caller(current_token, db, project_id)
    me, org, proj = S.uid(caller.user_id), S.uid(caller.organization_id), S.uid(caller.project_id)
    query = select(Recording).where(Recording.is_deleted.is_not(True))
    if unfinished:
        query = query.where(Recording.user_id == me, Recording.status == "recording")
    else:
        shared = []
        if await _may(caller, "dashboard:view"):
            if org:
                shared.append((Recording.visibility == "organization") & (Recording.organization_id == org))
            if proj or not is_ee_enabled():
                shared.append((Recording.visibility == "project") & Recording.project_id.is_not_distinct_from(proj)
                              & Recording.organization_id.is_not_distinct_from(org))
        mine = (Recording.user_id == me) & Recording.project_id.is_not_distinct_from(proj) if proj else Recording.user_id == me
        query = query.where(Recording.status == "ready", or_(mine, *shared))
    if q:
        query = query.where(Recording.title.ilike(f"%{q}%"))
    rows = (await db.execute(query.order_by(Recording.created_at.desc()).limit(500))).scalars().all()
    return {"items": [S.serialize(r, caller) for r in rows]}


@router.get("/{recording_id}")
async def get_recording(recording_id: str, current_token: Token = Depends(JWTCookieBearer()),
                        db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """A recording: its steps, what was said (transcript), summary, chapters and the documents made from it."""
    caller = await _caller(current_token, db)
    r = await S.load(db, recording_id, caller)
    c = Caller(user_id=caller.user_id, organization_id=str(r.organization_id) if r.organization_id else None,
               project_id=str(r.project_id) if r.project_id else None, payload={})
    return {**S.serialize(r, caller, full=True), "ai_on": await _ai_on(c)}


def _file_name(r: Recording) -> str:
    base = re.sub(r"[^\w .-]+", " ", r.title or "Recording").strip()[:100] or "Recording"
    return f"{base}.{'mp4' if r.mime == 'video/mp4' else 'webm'}"


@router.get("/{recording_id}/media")
async def play_recording(recording_id: str, range_header: Optional[str] = Header(None, alias="Range"),
                         current_token: Token = Depends(JWTCookieBearer()), db: AsyncSession = Depends(get_async_session)) -> Response:
    """The video, any stretch of it (HTTP ranges)."""
    caller = await _caller(current_token, db)
    r = await S.load(db, recording_id, caller)
    span = S.byte_range(range_header, r.size)
    first, last = span or (0, r.size - 1)
    headers = {"Accept-Ranges": "bytes", "Content-Length": str(last - first + 1), "Cache-Control": "private, no-store",
               "X-Content-Type-Options": "nosniff"}
    if span:
        headers["Content-Range"] = f"bytes {first}-{last}/{r.size}"
    return StreamingResponse(S.stream(r, first, last), status_code=206 if span else 200, media_type=r.mime, headers=headers)


@router.get("/{recording_id}/download")
async def download_recording(recording_id: str, current_token: Token = Depends(JWTCookieBearer()),
                             db: AsyncSession = Depends(get_async_session)) -> Response:
    """The original video as a file."""
    caller = await _caller(current_token, db)
    r = await S.load(db, recording_id, caller)
    return StreamingResponse(S.stream(r, 0, r.size - 1), media_type=r.mime, headers={
        "Content-Disposition": f'attachment; filename="{_file_name(r).encode("ascii", "ignore").decode() or "recording"}"', "Content-Length": str(r.size)})


@router.get("/{recording_id}/images/{name}")
async def recording_image(recording_id: str, name: str, current_token: Token = Depends(JWTCookieBearer()),
                          db: AsyncSession = Depends(get_async_session)) -> Response:
    caller = await _caller(current_token, db)
    r = await S.load(db, recording_id, caller)
    info = (r.images or {}).get(name)
    if not info:
        raise HTTPException(status_code=404, detail="Picture not found")
    return Response(await S.fetch(r, info["key"]), media_type="image/jpeg",
                    headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"})


# ── changing ─────────────────────────────────────────────────────────────────

class StepEdit(BaseModel):
    id: str = Field(..., max_length=16)
    text: str = Field("", max_length=300)
    box: Optional[Dict[str, float]] = None


class RecordingUpdate(BaseModel):
    title: Optional[str] = Field(None, max_length=200)
    visibility: Optional[Literal["private", "project", "organization"]] = None
    cuts: Optional[List[List[int]]] = None
    # Every step that stays, in any order, with its words; the others are removed
    steps: Optional[List[StepEdit]] = Field(None, max_length=S.MAX_STEPS)


@router.patch("/{recording_id}")
async def update_recording(recording_id: str, body: RecordingUpdate, current_token: Token = Depends(JWTCookieBearer()),
                           db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Rename, share, cut stretches out of playback (the video itself is never changed), edit the steps' words."""
    caller = await _caller(current_token, db)
    r = await S.load(db, recording_id, caller, write=True, lock=True)
    if body.title is not None:
        r.title = body.title.strip() or r.title
    if body.visibility is not None:
        if body.visibility == "project" and not r.project_id and is_ee_enabled():
            raise HTTPException(status_code=400, detail="This recording isn't in a project.")
        r.visibility = body.visibility
    if body.cuts is not None:
        r.cuts = S.clean_cuts(body.cuts, r.duration_ms)
    if body.steps is not None:
        kept = {s.id: {"text": s.text.strip(), "box": S.clean_box(s.box)} for s in body.steps}
        r.steps = [{**s, **kept[s["id"]]} for s in r.steps or [] if s["id"] in kept]
    r.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(r)
    return S.serialize(r, caller, full=True)


@router.delete("/{recording_id}")
async def delete_recording(recording_id: str, current_token: Token = Depends(JWTCookieBearer()),
                           db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Move to the trash (its files go after 30 days)."""
    caller = await _caller(current_token, db)
    r = await S.load(db, recording_id, caller, write=True, lock=True)
    r.is_deleted, r.deleted_at = True, datetime.now(timezone.utc)
    await db.commit()
    return {"deleted": True}


@router.post("/{recording_id}/restore")
async def restore_recording(recording_id: str, current_token: Token = Depends(JWTCookieBearer()),
                            db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    caller = await _caller(current_token, db)
    r = await db.get(Recording, S.uid(recording_id))
    if r is None or str(r.user_id) != str(caller.user_id):
        raise HTTPException(status_code=404, detail="Recording not found")
    r.is_deleted, r.deleted_at = False, None
    await db.commit()
    return {"restored": True}


# ── documents and AI ─────────────────────────────────────────────────────────

class MakeDocument(BaseModel):
    ai: bool = Field(False, description="Let AI write it from what was said and done; otherwise your marked steps, in your words")
    instructions: str = Field("", max_length=1000, description="For AI: audience, tone, language")


@router.post("/{recording_id}/document", status_code=201)
async def make_document(recording_id: str, body: MakeDocument, current_token: Token = Depends(JWTCookieBearer()),
                        db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """A step-by-step document (SOP) with pictures in Docs, from the recording's steps; with AI, from its words too."""
    from src.core.config import settings

    caller = await _caller(current_token, db)
    r = await S.load(db, recording_id, caller)
    link = f"{str(settings.FRONTEND_URL or '').rstrip('/')}/recordings/{r.id}"
    if body.ai:
        c = Caller(user_id=caller.user_id, organization_id=str(r.organization_id) if r.organization_id else None,
                   project_id=str(r.project_id) if r.project_id else None, payload={})
        if not await _ai_on(c):
            raise HTTPException(status_code=403, detail="AI isn't on for you. Make the document from your steps instead.")
        import importlib

        title, doc = await importlib.import_module("src.enterprise.modules.recordings.ai").write_document(r, link, body.instructions)
    else:
        title, doc = r.title or "How to", await S.manual_document(r, link)
    return await S.save_document(db, r, caller, title, doc)
