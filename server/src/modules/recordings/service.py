"""Recordings: storing the video in parts, playing any stretch of it, and making a step-by-step document."""

from __future__ import annotations

import base64
import io
import logging
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, AsyncIterator, Awaitable, Callable, Dict, Iterable, List, Optional, Tuple

from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import async_session
from src.modules.authentication.rbac.guard import require_permission
from src.modules.data.services.governed_sql import Caller
from src.modules.recordings.models import Recording

logger = logging.getLogger(__name__)

MAX_PART = 8 * 1024 * 1024
MAX_SIZE = 4 * 1024 * 1024 * 1024
MAX_IMAGE = 2 * 1024 * 1024
MAX_STEPS = 200
MAX_AUDIO_PART = 2 * 1024 * 1024
MIMES = ("video/mp4", "video/webm")
KEEP_DELETED_DAYS = 30
MAX_DOCUMENT_IMAGES = 40


def uid(value: Any) -> Optional[uuid.UUID]:
    if not value:
        return None
    try:
        return uuid.UUID(str(value))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Recording not found") from exc


def _storage() -> Any:
    from src.modules.data.services.upload_datasource_storage_service import UploadDatasourceStorageService

    return UploadDatasourceStorageService()


async def store(r: Recording, data: bytes, name: str, mime: str) -> str:
    return await _storage().store_file(data, str(r.project_id) if r.project_id else None, name, mime, f"recording-{r.id}-{name}",
                                       organization_id=str(r.organization_id) if r.organization_id else None, user_id=str(r.user_id))


async def fetch(r: Recording, key: str) -> bytes:
    return await _storage().get_file(key, str(r.project_id) if r.project_id else None)


async def drop(r: Recording, keys: Iterable[str]) -> None:
    for key in keys:
        try:
            await _storage().delete_file(key, str(r.project_id) if r.project_id else None)
        except Exception as exc:  # noqa: BLE001 - already gone
            logger.info("Recording file not deleted: %s", exc)


# ── who may see and change it ────────────────────────────────────────────────

async def load(db: AsyncSession, recording_id: Any, caller: Caller, *, write: bool = False, lock: bool = False) -> Recording:
    query = select(Recording).where(Recording.id == uid(recording_id))
    r = (await db.execute(query.with_for_update() if lock else query)).scalars().first()
    if r is None or r.is_deleted:
        raise HTTPException(status_code=404, detail="Recording not found")
    if str(r.user_id) == str(caller.user_id):
        return r
    if write or r.status != "ready":
        raise HTTPException(status_code=404, detail="Recording not found")
    if r.visibility != "private" and await _visible(db, r, caller):
        return r
    if await shared_with(db, r, str(caller.user_id)):
        return r
    raise HTTPException(status_code=404, detail="Recording not found")


async def _visible(db: AsyncSession, r: Recording, caller: Caller) -> bool:
    try:  # the permission is checked where the recording lives, not where the caller says they are
        await require_permission(caller.user_id, "dashboard:view", organization_id=str(r.organization_id) if r.organization_id else None,
                                 project_id=str(r.project_id) if r.visibility == "project" and r.project_id else None)
    except HTTPException:
        return False
    return not (r.visibility == "organization" and r.organization_id and not await _member(db, caller.user_id, r.organization_id))


# Places that share one recording with chosen people say yes here (EE: a conversation its owner posted it in).
# Each check gets (db, recording, user_id) and only ever widens watching, never changing.
SHARED_BY: List[Callable[[AsyncSession, Recording, str], Awaitable[bool]]] = []


async def shared_with(db: AsyncSession, r: Recording, user_id: str) -> bool:
    for check in SHARED_BY:
        try:
            if await check(db, r, user_id):
                return True
        except Exception:  # noqa: BLE001 - a broken check never opens anything
            logger.warning("Recording share check failed", exc_info=True)
    return False


async def _member(db: AsyncSession, user_id: str, organization_id: Any) -> bool:
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return True
    from src.modules.pricing.feature_gate import get_user_organization_id

    found = await get_user_organization_id(str(user_id), db, str(organization_id))
    return str(found or "") == str(organization_id)


def ready_parts(r: Recording) -> List[Dict[str, Any]]:
    return sorted(r.parts or [], key=lambda p: p["n"])


def serialize(r: Recording, caller: Caller, *, full: bool = False) -> Dict[str, Any]:
    out = {
        "id": str(r.id), "title": r.title or "Recording", "status": r.status, "visibility": r.visibility, "source": r.source,
        "mime": r.mime, "size": r.size, "duration_ms": r.duration_ms, "is_owner": str(r.user_id) == str(caller.user_id),
        "user_id": str(r.user_id), "project_id": str(r.project_id) if r.project_id else None,
        "folder_id": str(r.folder_id) if r.folder_id else None, "poster": r.poster,
        "transcript_status": (r.transcript or {}).get("status") or "none",
        "steps_count": len(r.steps or []), "documents": r.documents or [],
        "created_at": r.created_at.isoformat() if r.created_at else None,
        "updated_at": r.updated_at.isoformat() if r.updated_at else None,
    }
    if full:
        out.update(steps=r.steps or [], cuts=r.cuts or [], transcript=r.transcript or {}, ai=r.ai or {})
    return out


# ── cuts ─────────────────────────────────────────────────────────────────────

def clean_cuts(cuts: Any, duration_ms: int) -> List[List[int]]:
    """Sorted, inside the recording, not touching each other, and leaving something to watch."""
    spans = []
    for c in cuts or []:
        try:
            a, b = max(0, int(c[0])), min(int(duration_ms), int(c[1]))
        except (TypeError, ValueError, IndexError) as exc:
            raise HTTPException(status_code=400, detail="A cut is a start and an end.") from exc
        if b - a >= 100:
            spans.append([a, b])
    spans.sort()
    merged: List[List[int]] = []
    for a, b in spans:
        if merged and a <= merged[-1][1] + 50:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    if duration_ms and sum(b - a for a, b in merged) >= duration_ms - 500:
        raise HTTPException(status_code=400, detail="That would cut the whole recording.")
    return merged[:500]


def kept(at_ms: int, cuts: List[List[int]]) -> bool:
    return not any(a <= at_ms < b for a, b in cuts or [])


# ── playing ──────────────────────────────────────────────────────────────────

def byte_range(header: Optional[str], size: int) -> Optional[Tuple[int, int]]:
    """(first, last) of a single ``Range``; None to send everything. Raises 416 when it can't be met."""
    m = re.fullmatch(r"bytes=(\d*)-(\d*)", (header or "").strip())
    if not m or (not m.group(1) and not m.group(2)):
        return None
    if m.group(1):
        first = int(m.group(1))
        last = min(int(m.group(2)) if m.group(2) else size - 1, size - 1)
    else:  # the last n bytes
        first, last = max(0, size - int(m.group(2))), size - 1
    if first >= size or first > last:
        raise HTTPException(status_code=416, detail="Out of range", headers={"Content-Range": f"bytes */{size}"})
    return first, last


async def stream(r: Recording, first: int, last: int) -> AsyncIterator[bytes]:
    at = 0
    for part in ready_parts(r):
        start, end = at, at + part["size"] - 1
        at += part["size"]
        if end < first:
            continue
        if start > last:
            return
        data = await fetch(r, part["key"])
        yield data[max(0, first - start):min(len(data), last - start + 1)]


# ── a step-by-step document, without AI ──────────────────────────────────────

def clock(ms: int) -> str:
    s = int(ms / 1000)
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"


def document_steps(r: Recording) -> List[Dict[str, Any]]:
    """What goes in the document: marked moments and clicks; the screens noticed only when there are neither."""
    steps = [s for s in sorted(r.steps or [], key=lambda s: s.get("at_ms") or 0) if kept(int(s.get("at_ms") or 0), r.cuts or [])]
    chosen = [s for s in steps if s.get("kind") in ("mark", "click")]
    return (chosen or steps)[:MAX_STEPS]


def clean_box(box: Any) -> Optional[Dict[str, float]]:
    """The part of a step's picture to show, as shares of it (0–1); None for all of it."""
    if not box:
        return None
    try:
        x, y, w, h = (float(box[k]) for k in ("x", "y", "w", "h"))
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="A box is x, y, w and h between 0 and 1.") from exc
    x, y = min(max(x, 0.0), 0.98), min(max(y, 0.0), 0.98)
    w, h = min(max(w, 0.02), 1 - x), min(max(h, 0.02), 1 - y)
    if not all(v == v for v in (x, y, w, h)):
        raise HTTPException(status_code=400, detail="A box is x, y, w and h between 0 and 1.")
    if w > 0.97 and h > 0.97:
        return None
    return {k: round(v, 4) for k, v in zip("xywh", (x, y, w, h))}


def cropped(data: bytes, box: Optional[Dict[str, float]]) -> bytes:
    if not box:
        return data
    from PIL import Image

    with Image.open(io.BytesIO(data)) as im:
        w, h = im.size
        left, top = int(box["x"] * w), int(box["y"] * h)
        out = io.BytesIO()
        im.crop((left, top, max(left + 8, int((box["x"] + box["w"]) * w)), max(top + 8, int((box["y"] + box["h"]) * h)))).save(out, "JPEG", quality=82)
        return out.getvalue()


async def step_image(r: Recording, step: Optional[Dict[str, Any]]) -> Optional[str]:
    """A step's picture for a document: the part the person (or the recorder) chose."""
    info = (r.images or {}).get((step or {}).get("image") or "")
    if not info:
        return None
    try:
        data = cropped(await fetch(r, info["key"]), (step or {}).get("box"))
    except Exception as exc:  # noqa: BLE001 - the document is made without that picture
        logger.info("Recording picture unavailable: %s", exc)
        return None
    return f"data:image/jpeg;base64,{base64.b64encode(data).decode()}"


async def manual_document(r: Recording, link: str) -> Dict[str, Any]:
    """The steps as a document (TipTap): a heading and its picture each, in the person's own words."""
    from src.modules.office_files.markdown_doc import markdown_to_blocks

    content: List[Dict[str, Any]] = [{"type": "heading", "attrs": {"level": 1}, "content": [{"type": "text", "text": r.title or "How to"}]}]
    content += markdown_to_blocks(f"Recorded {(r.created_at or datetime.now(timezone.utc)).strftime('%d %b %Y')} · {clock(r.duration_ms)} · [Watch the recording]({link})" if link.startswith("http")
                                  else f"Recorded {(r.created_at or datetime.now(timezone.utc)).strftime('%d %b %Y')} · {clock(r.duration_ms)}")
    for i, s in enumerate(document_steps(r), start=1):
        text_ = str(s.get("text") or "").strip() or f"At {clock(int(s.get('at_ms') or 0))}"
        content.append({"type": "heading", "attrs": {"level": 2}, "content": [{"type": "text", "text": f"{i}. {text_}"[:300]}]})
        if i <= MAX_DOCUMENT_IMAGES:
            src = await step_image(r, s)
            if src:
                content.append({"type": "image", "attrs": {"src": src, "alt": text_[:200]}})
    if len(content) == 2:
        content.append({"type": "paragraph", "content": [{"type": "text", "text": "No steps were marked in this recording."}]})
    return {"type": "doc", "content": content}


async def save_document(db: AsyncSession, r: Recording, caller: Caller, title: str, body: Dict[str, Any]) -> Dict[str, Any]:
    from src.modules.office_files.router import _create
    from src.modules.office_files.schemas import OfficeFileCreate

    c = Caller(user_id=str(caller.user_id), organization_id=str(r.organization_id) if r.organization_id else None,
               project_id=str(r.project_id) if r.project_id else None, payload={})
    recording_id = r.id
    f = await _create(db, c, OfficeFileCreate(kind="document", title=title[:200] or "How to", body={"content": body},
                                              meta={"recording_id": str(recording_id)}, project_id=c.project_id))
    made = {"file_id": str(f.id), "title": f.title}
    fresh = (await db.execute(select(Recording).where(Recording.id == recording_id).with_for_update())).scalars().first()
    if fresh is not None and str(fresh.user_id) == str(caller.user_id):
        fresh.documents = [*(fresh.documents or []), made][-20:]
        await db.commit()
    return {**made, "url": f"/docs/{made['file_id']}"}


# ── one finished recording from bytes (the Agent's own browsing) ─────────────

async def save_finished(caller: Any, title: str, data: bytes, mime: str, duration_ms: int, *, source: str = "agent") -> Optional[str]:
    if not data:
        return None
    async with async_session() as db:
        r = Recording(title=title[:200], user_id=uid(caller.user_id), organization_id=uid(caller.organization_id),
                      project_id=uid(getattr(caller, "project_id", None)), mime=mime, source=source, duration_ms=duration_ms,
                      parts=[], steps=[], images={}, cuts=[], audio=[], transcript={}, ai={}, documents=[])
        db.add(r)
        await db.flush()
        parts = []
        for n, at in enumerate(range(0, len(data), MAX_PART)):
            piece = data[at:at + MAX_PART]
            parts.append({"n": n, "key": await store(r, piece, f"part-{n:05d}", mime), "size": len(piece)})
        r.parts, r.size, r.status = parts, len(data), "ready"
        await db.commit()
        return str(r.id)


async def purge_deleted() -> int:
    """Daily: recordings deleted more than 30 days ago, with their files. Nothing while a legal hold is on."""
    from src.shared.legal_hold import held

    done = 0
    async with async_session() as db:
        old = (await db.execute(select(Recording).where(
            Recording.is_deleted.is_(True), Recording.deleted_at < datetime.now(timezone.utc) - timedelta(days=KEEP_DELETED_DAYS))
            .limit(200))).scalars().all()
        for r in old:
            if r.project_id and await held(db, r.project_id):
                continue
            await drop(r, [p["key"] for p in r.parts or []] + [i["key"] for i in (r.images or {}).values()]
                       + [a["key"] for a in r.audio or []])
            await db.execute(text("DELETE FROM recordings WHERE id = :i"), {"i": r.id})
            await db.commit()
            done += 1
    return done
