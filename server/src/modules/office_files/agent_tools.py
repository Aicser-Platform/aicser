"""Docs and Slides as tools: create, read and edit documents and presentations the Docs and Slides
apps open — for Aicser Agent, MCP clients and the CLI.

- Documents are written and read as Markdown (markdown_doc.py); edits address sections by their
  heading, so a model never handles the editor's JSON.
- Presentations are described slide by slide — layout, title, bullets, notes (slides_build.py).
- The same rules as the apps: the file loads through the Docs API's own access check (owner,
  shared with edit, project), creating needs the same permission, the same size limit applies.
- Every change keeps the file's previous state as a version first, takes effect at once (an open
  editor sees it on its next save or reload), and returns an undo that restores that version.
"""

from __future__ import annotations

import copy
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException
from sqlalchemy import select

from src.core.tool_registry import ToolCaller, ToolError, ToolSpec, ToolTier, get_tool_registry, register_undo
from src.db.session import async_session
from src.modules.data.services.governed_sql import Caller
from src.modules.office_files import markdown_doc as M
from src.modules.office_files import slides_build as SB
from src.modules.office_files.models import OfficeFile, OfficeFileVersion
from src.modules.office_files.schemas import OfficeFileCreate

_UNDO = "office_restore_version"


def _caller(caller: ToolCaller) -> Caller:
    return Caller(user_id=str(caller.user_id), organization_id=caller.organization_id,
                  project_id=caller.project_id, payload={})


def _uuid(value: Any, what: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError):
        raise ToolError(f"{what} must be an id from a list or an earlier step.")


def _url(f: OfficeFile) -> str:
    return f"/{'docs' if f.kind == 'document' else 'slides'}/{f.id}"


async def _load(db, caller: ToolCaller, file_id: Any, *, kind: str, write: bool, lock: bool = False) -> Tuple[OfficeFile, str]:
    from src.modules.office_files.router import load

    fid = _uuid(file_id, "file_id")
    if lock:  # hold the row while editing, so the editor's save can't land in between
        await db.execute(select(OfficeFile.id).where(OfficeFile.id == fid).with_for_update())
    try:
        f, role = await load(db, str(fid), _caller(caller), write=write)
    except HTTPException as exc:
        raise ToolError(str(exc.detail))
    if f.kind != kind:
        raise ToolError(f"That is a {'document' if f.kind == 'document' else 'presentation'}, not a "
                        f"{'document' if kind == 'document' else 'presentation'}.")
    return f, role


async def _snapshot(db, f: OfficeFile, caller: ToolCaller, summary: str, source: Optional[str] = None) -> OfficeFileVersion:
    v = OfficeFileVersion(file_id=f.id, version=f.version, title=f.title, body=copy.deepcopy(f.body or {}),
                          meta=dict(f.meta or {}), changed_by=uuid.UUID(str(caller.user_id)),
                          source=source or ("agent" if caller.run_id else "assistant"), summary=summary[:500])
    db.add(v)
    await db.flush()
    return v


def _check_size(body: Dict[str, Any]) -> Dict[str, Any]:
    from src.modules.office_files.router import check_body

    try:
        return check_body(body)
    except HTTPException as exc:
        raise ToolError(str(exc.detail))


async def _save(db, f: OfficeFile, *, title: Optional[str] = None, body: Optional[Dict[str, Any]] = None,
                meta: Optional[Dict[str, Any]] = None) -> None:
    if title is not None:
        f.title = title.strip()[:200] or f.title
    if body is not None:
        f.body = _check_size(body)
    if meta:
        f.meta = {**(f.meta or {}), **meta}
    f.version = (f.version or 1) + 1
    f.updated_at = datetime.now(timezone.utc)
    await db.commit()


async def _create(caller: ToolCaller, kind: str, title: str, body: Dict[str, Any], meta: Dict[str, Any],
                  project_id: Optional[str]) -> OfficeFile:
    from src.modules.office_files.router import _create as create_file

    c = _caller(caller)
    if project_id:
        c.project_id = str(project_id)
    async with async_session() as db:
        try:
            return await create_file(db, c, OfficeFileCreate(kind=kind, title=title or "Untitled", body=_check_size(body),
                                                             meta=meta, project_id=c.project_id))
        except HTTPException as exc:
            raise ToolError(str(exc.detail))


def _undo(f: OfficeFile, version: OfficeFileVersion) -> Dict[str, Any]:
    return {"handler": _UNDO, "args": {"file_id": str(f.id), "version_id": str(version.id)}}


# ── Documents ────────────────────────────────────────────────────────────────

async def docs_create(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    markdown = str(args.get("markdown") or "")
    doc = M.markdown_to_doc(markdown)
    body = {"content": doc, "page": {"size": "a4", "margins": "normal", "orientation": "portrait"}}
    f = await _create(caller, "document", str(args.get("title") or "Untitled document"), body,
                      {"words": M.count_words(doc)}, args.get("project_id"))
    return {"file_id": str(f.id), "title": f.title, "url": _url(f), "words": M.count_words(doc),
            "outline": M.outline(doc), "version": f.version}


async def docs_read(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    async with async_session() as db:
        f, role = await _load(db, caller, args.get("file_id"), kind="document", write=False)
        doc = (f.body or {}).get("content") or {}
        return {"file_id": str(f.id), "title": f.title, "role": role, "version": f.version, "url": _url(f),
                "outline": M.outline(doc), "words": M.count_words(doc), "markdown": M.doc_to_markdown(doc)}


def _section(blocks: List[Dict[str, Any]], heading: str) -> Tuple[int, int]:
    """(heading index, end index) of the section under ``heading`` — to the next heading of the same or
    a higher level. Matches case-insensitively; an exact match wins over a partial one."""
    want = heading.strip().lower()
    found = [(i, b) for i, b in enumerate(blocks) if b.get("type") == "heading"]
    exact = [(i, b) for i, b in found if M.node_text(b).strip().lower() == want]
    partial = [(i, b) for i, b in found if want and want in M.node_text(b).strip().lower()]
    pick = exact or partial
    if not pick:
        names = ", ".join(f'"{M.node_text(b)}"' for _, b in found[:12]) or "none"
        raise ToolError(f'No heading "{heading}". Headings: {names}.')
    if len(pick) > 1 and not exact:
        raise ToolError(f'"{heading}" matches several headings; use the full heading text.')
    start, node = pick[0]
    level = int((node.get("attrs") or {}).get("level") or 1)
    end = len(blocks)
    for j in range(start + 1, len(blocks)):
        b = blocks[j]
        if b.get("type") == "heading" and int((b.get("attrs") or {}).get("level") or 1) <= level:
            end = j
            break
    return start, end


def _replace_text(node: Dict[str, Any], find: str, replace: str) -> int:
    count = 0
    if node.get("type") == "text" and find in (node.get("text") or ""):
        count += node["text"].count(find)
        node["text"] = node["text"].replace(find, replace)
    for child in node.get("content") or []:
        count += _replace_text(child, find, replace)
    return count


def apply_doc_operations(doc: Dict[str, Any], title: str, operations: List[Dict[str, Any]]) -> Tuple[Dict[str, Any], str, List[str]]:
    """The document after ``operations``, its title, and one line per change (for previews and history)."""
    doc = copy.deepcopy(doc or {"type": "doc", "content": []})
    blocks: List[Dict[str, Any]] = list(doc.get("content") or [])
    if blocks == [{"type": "paragraph"}]:
        blocks = []
    changes: List[str] = []
    if not operations:
        raise ToolError("Give at least one operation.")
    for op in operations[:50]:
        kind = str((op or {}).get("op") or "")
        md = str(op.get("markdown") or "")
        if kind == "append":
            blocks.extend(M.markdown_to_blocks(md))
            changes.append(f"Added {len(md.split())} words at the end")
        elif kind == "prepend":
            blocks[0:0] = M.markdown_to_blocks(md)
            changes.append("Added text at the start")
        elif kind == "insert_after_heading":
            start, end = _section(blocks, str(op.get("heading") or ""))
            blocks[end:end] = M.markdown_to_blocks(md)
            changes.append(f'Added to the end of "{M.node_text(blocks[start])}"')
        elif kind == "replace_section":
            start, end = _section(blocks, str(op.get("heading") or ""))
            new = M.markdown_to_blocks(md)
            keep_heading = not (new and new[0].get("type") == "heading")
            blocks[start + (1 if keep_heading else 0):end] = new
            changes.append(f'Rewrote the section "{op.get("heading")}"')
        elif kind == "delete_section":
            start, end = _section(blocks, str(op.get("heading") or ""))
            name = M.node_text(blocks[start])
            del blocks[start:end]
            changes.append(f'Removed the section "{name}"')
        elif kind == "replace_text":
            find = str(op.get("find") or "")
            if not find:
                raise ToolError("replace_text needs the text to find.")
            n = _replace_text({"content": blocks}, find, str(op.get("replace") or ""))
            if not n:
                raise ToolError(f'"{find}" isn\'t in the document.')
            changes.append(f'Replaced "{find[:60]}" {n} time{"s" if n != 1 else ""}')
        elif kind == "set_title":
            title = str(op.get("title") or "").strip()[:200] or title
            changes.append(f'Renamed to "{title}"')
        else:
            raise ToolError(f"Unknown operation {kind!r}. Use append, prepend, insert_after_heading, "
                            "replace_section, delete_section, replace_text or set_title.")
    doc["content"] = blocks or [{"type": "paragraph"}]
    return doc, title, changes


async def preview_docs_edit(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    async with async_session() as db:
        f, _role = await _load(db, caller, args.get("file_id"), kind="document", write=True)
        before = (f.body or {}).get("content") or {}
        after, title, changes = apply_doc_operations(before, f.title, list(args.get("operations") or []))
        return {"title": f'Edit "{f.title}"', "changes": [
            {"field": c, "before": "", "after": ""} for c in changes] + [
            {"field": "words", "before": M.count_words(before), "after": M.count_words(after)}]}


async def docs_edit(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    async with async_session() as db:
        f, _role = await _load(db, caller, args.get("file_id"), kind="document", write=True, lock=True)
        body = dict(f.body or {})
        doc, title, changes = apply_doc_operations(body.get("content") or {}, f.title, list(args.get("operations") or []))
        version = await _snapshot(db, f, caller, "; ".join(changes))
        await _save(db, f, title=title, body={**body, "content": doc}, meta={"words": M.count_words(doc)})
        return {"file_id": str(f.id), "version": f.version, "changes": changes, "url": _url(f),
                "outline": M.outline(doc), "undo": _undo(f, version)}


async def verify_docs_edit(caller: ToolCaller, args: Dict[str, Any], result: Dict[str, Any]) -> Optional[str]:
    async with async_session() as db:
        f, _ = await _load(db, caller, args.get("file_id"), kind="document", write=False)
        if f.version != result.get("version"):
            return None  # edited again since (by the person): nothing to compare
        text = M.doc_to_markdown((f.body or {}).get("content") or {})
        missing = [op.get("replace") for op in args.get("operations") or []
                   if op.get("op") == "replace_text" and op.get("replace") and op["replace"] not in text]
        return ("Not found after saving: " + ", ".join(map(str, missing))) if missing else None


# ── Presentations ────────────────────────────────────────────────────────────

async def slides_create(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    body = SB.new_presentation(list(args.get("slides") or []), args.get("theme"))
    f = await _create(caller, "presentation", str(args.get("title") or "Untitled presentation"), body,
                      {"slides": len(body["slides"])}, args.get("project_id"))
    return {"file_id": str(f.id), "title": f.title, "url": _url(f), "slides": len(body["slides"]),
            "theme": body["themeId"], "version": f.version}


async def slides_read(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    async with async_session() as db:
        f, role = await _load(db, caller, args.get("file_id"), kind="presentation", write=False)
        body = f.body or {}
        return {"file_id": str(f.id), "title": f.title, "role": role, "version": f.version, "url": _url(f),
                "theme": body.get("themeId"), "slides": SB.outline(body)}


def apply_slide_operations(body: Dict[str, Any], title: str, operations: List[Dict[str, Any]]) -> Tuple[Dict[str, Any], str, List[str]]:
    body = copy.deepcopy(body or {"themeId": "office", "slides": []})
    slides: List[Dict[str, Any]] = list(body.get("slides") or [])
    changes: List[str] = []
    if not operations:
        raise ToolError("Give at least one operation.")

    def index(op: Dict[str, Any], key: str = "number") -> int:
        try:
            n = int(op.get(key))
        except (TypeError, ValueError):
            raise ToolError(f"{key} must be a slide number (1 is the first slide).")
        if not 1 <= n <= len(slides):
            raise ToolError(f"There is no slide {n}; the presentation has {len(slides)}.")
        return n - 1

    for op in operations[:100]:
        kind = str((op or {}).get("op") or "")
        if kind == "add_slide":
            if len(slides) >= SB.MAX_SLIDES:
                raise ToolError(f"A presentation can have at most {SB.MAX_SLIDES} slides.")
            slide = SB.build_slide(op.get("slide") or op)
            pos = op.get("position")
            at = len(slides) if pos in (None, "") else max(0, min(int(pos) - 1, len(slides)))
            slides.insert(at, slide)
            changes.append(f"Added slide {at + 1} ({slide['layout']})")
        elif kind == "update_slide":
            i = index(op)
            slides[i] = SB.apply_to_slide(slides[i], op.get("slide") or op)
            changes.append(f"Changed slide {i + 1}")
        elif kind == "delete_slide":
            i = index(op)
            del slides[i]
            changes.append(f"Removed slide {i + 1}")
        elif kind == "move_slide":
            i = index(op, "from")
            to = max(0, min(int(op.get("to") or 1) - 1, len(slides) - 1))
            slides.insert(to, slides.pop(i))
            changes.append(f"Moved slide {i + 1} to {to + 1}")
        elif kind == "set_notes":
            i = index(op)
            slides[i] = {**slides[i], "notes": str(op.get("notes") or "")[:10000]}
            changes.append(f"Wrote speaker notes for slide {i + 1}")
        elif kind == "set_theme":
            theme = str(op.get("theme") or "")
            body["themeId"] = theme if theme in SB.THEMES else body.get("themeId", "office")
            changes.append(f"Theme: {body['themeId']}")
        elif kind == "set_title":
            title = str(op.get("title") or "").strip()[:200] or title
            changes.append(f'Renamed to "{title}"')
        else:
            raise ToolError(f"Unknown operation {kind!r}. Use add_slide, update_slide, delete_slide, move_slide, "
                            "set_notes, set_theme or set_title.")
    if not slides:
        raise ToolError("A presentation needs at least one slide.")
    body["slides"] = slides
    return body, title, changes


async def preview_slides_edit(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    async with async_session() as db:
        f, _ = await _load(db, caller, args.get("file_id"), kind="presentation", write=True)
        after, _title, changes = apply_slide_operations(f.body or {}, f.title, list(args.get("operations") or []))
        return {"title": f'Edit "{f.title}"', "changes": [{"field": c, "before": "", "after": ""} for c in changes] + [
            {"field": "slides", "before": len((f.body or {}).get("slides") or []), "after": len(after["slides"])}]}


async def slides_edit(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    async with async_session() as db:
        f, _ = await _load(db, caller, args.get("file_id"), kind="presentation", write=True, lock=True)
        body, title, changes = apply_slide_operations(f.body or {}, f.title, list(args.get("operations") or []))
        version = await _snapshot(db, f, caller, "; ".join(changes))
        await _save(db, f, title=title, body=body, meta={"slides": len(body["slides"])})
        return {"file_id": str(f.id), "version": f.version, "changes": changes, "url": _url(f),
                "slides": SB.outline(body), "undo": _undo(f, version)}


# ── Versions and undo ────────────────────────────────────────────────────────

async def list_versions(caller: ToolCaller, file_id: Any) -> Dict[str, Any]:
    async with async_session() as db:
        f, _ = await _load_any(db, caller, file_id, write=False)
        rows = (await db.execute(select(OfficeFileVersion).where(OfficeFileVersion.file_id == f.id)
                                 .order_by(OfficeFileVersion.created_at.desc()).limit(100))).scalars().all()
        return {"file_id": str(f.id), "current_version": f.version, "versions": [
            {"id": str(v.id), "version": v.version, "title": v.title, "source": v.source, "summary": v.summary,
             "changed_by": str(v.changed_by), "created_at": v.created_at.isoformat() if v.created_at else None}
            for v in rows]}


async def _load_any(db, caller: ToolCaller, file_id: Any, *, write: bool, lock: bool = False):
    from src.modules.office_files.router import load

    fid = _uuid(file_id, "file_id")
    if lock:
        await db.execute(select(OfficeFile.id).where(OfficeFile.id == fid).with_for_update())
    try:
        return await load(db, str(fid), _caller(caller), write=write)
    except HTTPException as exc:
        raise ToolError(str(exc.detail))


async def restore_version(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    """Put a document or presentation back to a saved point; the current state is kept as a version too."""
    async with async_session() as db:
        f, _ = await _load_any(db, caller, args.get("file_id"), write=True, lock=True)
        vid = _uuid(args.get("version_id"), "version_id")
        v = await db.get(OfficeFileVersion, vid)
        if v is None or v.file_id != f.id:
            raise ToolError("That version isn't part of this file.")
        await _snapshot(db, f, caller, f"Before restoring version {v.version}", source="restore")
        await _save(db, f, title=v.title, body=copy.deepcopy(v.body), meta=dict(v.meta or {}))
        return {"file_id": str(f.id), "version": f.version, "restored_from": v.version, "url": _url(f)}


async def office_versions(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    return await list_versions(caller, args.get("file_id"))


# ── Registration ─────────────────────────────────────────────────────────────

_FILE = {"file_id": {"type": "string", "description": "The document's or presentation's id (from a list or a create)."}}
_PROJECT = {"project_id": {"type": "string", "description": "Optional: the project to create it in (default: current)."}}
_SLIDE = {
    "type": "object",
    "properties": {
        "layout": {"type": "string", "enum": list(SB.LAYOUTS),
                   "description": "Defaults from the content: bullets → title-content; two lists → two-content."},
        "title": {"type": "string"},
        "subtitle": {"type": "string", "description": "For title and section slides."},
        "bullets": {"type": "array", "items": {"type": "string"}, "description": "One line per bullet."},
        "right_bullets": {"type": "array", "items": {"type": "string"}, "description": "Second column (two-content)."},
        "notes": {"type": "string", "description": "Speaker notes."},
    },
}

TOOLS = [
    ToolSpec(
        name="docs_create", handler=docs_create, tier=ToolTier.WORKSPACE, sku="analyze",
        description="Write a new document in Aicser Docs from Markdown (headings, lists, task lists, tables, quotes, "
                    "code, links). Returns its id and link; the person opens it in Docs.",
        input_schema={"type": "object", "properties": {
            "title": {"type": "string"}, "markdown": {"type": "string", "description": "The whole document."},
            **_PROJECT}, "required": ["title", "markdown"]},
    ),
    ToolSpec(
        name="docs_read", handler=docs_read, tier=ToolTier.READ, sku="analyze",
        description="Read an Aicser Docs document as Markdown, with its outline of headings (the anchors docs_edit uses).",
        input_schema={"type": "object", "properties": dict(_FILE), "required": ["file_id"]},
    ),
    ToolSpec(
        name="docs_edit", handler=docs_edit, preview=preview_docs_edit, verify=verify_docs_edit,
        tier=ToolTier.INTERNAL, sku="analyze",
        description="Edit an Aicser Docs document in place: add text at the end or under a heading, rewrite or remove a "
                    "section, replace wording, rename. Content is Markdown; sections are named by their heading (read "
                    "the outline first). The previous state is kept as a version and the change can be undone.",
        input_schema={"type": "object", "properties": {
            **_FILE,
            "operations": {"type": "array", "minItems": 1, "items": {"type": "object", "properties": {
                "op": {"type": "string", "enum": ["append", "prepend", "insert_after_heading", "replace_section",
                                                  "delete_section", "replace_text", "set_title"]},
                "heading": {"type": "string", "description": "The section's heading text."},
                "markdown": {"type": "string"},
                "find": {"type": "string"}, "replace": {"type": "string"}, "title": {"type": "string"},
            }, "required": ["op"]}},
        }, "required": ["file_id", "operations"]},
    ),
    ToolSpec(
        name="slides_create", handler=slides_create, tier=ToolTier.WORKSPACE, sku="analyze",
        description="Make a new presentation in Aicser Slides, slide by slide: each with a layout, title, bullets or "
                    "two columns, and speaker notes. Returns its id and link.",
        input_schema={"type": "object", "properties": {
            "title": {"type": "string"},
            "slides": {"type": "array", "minItems": 1, "items": _SLIDE},
            "theme": {"type": "string", "enum": list(SB.THEMES)},
            **_PROJECT}, "required": ["title", "slides"]},
    ),
    ToolSpec(
        name="slides_read", handler=slides_read, tier=ToolTier.READ, sku="analyze",
        description="Read an Aicser Slides presentation as an outline: each slide's number, layout, title, bullets and "
                    "speaker notes.",
        input_schema={"type": "object", "properties": dict(_FILE), "required": ["file_id"]},
    ),
    ToolSpec(
        name="slides_edit", handler=slides_edit, preview=preview_slides_edit, tier=ToolTier.INTERNAL, sku="analyze",
        description="Edit an Aicser Slides presentation in place: add, change, move or remove slides, write speaker "
                    "notes, change the theme, rename. Slides are numbered from 1 (read the outline first). The previous "
                    "state is kept as a version and the change can be undone.",
        input_schema={"type": "object", "properties": {
            **_FILE,
            "operations": {"type": "array", "minItems": 1, "items": {"type": "object", "properties": {
                "op": {"type": "string", "enum": ["add_slide", "update_slide", "delete_slide", "move_slide",
                                                  "set_notes", "set_theme", "set_title"]},
                "number": {"type": "integer", "description": "The slide to change (1 = first)."},
                "position": {"type": "integer", "description": "add_slide: where to insert (default: at the end)."},
                "from": {"type": "integer"}, "to": {"type": "integer"},
                "slide": _SLIDE, "notes": {"type": "string"}, "theme": {"type": "string", "enum": list(SB.THEMES)},
                "title": {"type": "string"},
            }, "required": ["op"]}},
        }, "required": ["file_id", "operations"]},
    ),
    ToolSpec(
        name="office_file_versions", handler=office_versions, tier=ToolTier.READ, sku="analyze", core=False,
        description="A document's or presentation's saved versions: what changed, by whom, and when.",
        input_schema={"type": "object", "properties": dict(_FILE), "required": ["file_id"]},
    ),
    ToolSpec(
        name="office_restore_version", handler=restore_version, tier=ToolTier.INTERNAL, sku="analyze", core=False,
        description="Put a document or presentation back to one of its saved versions (the current state is kept too).",
        input_schema={"type": "object", "properties": {**_FILE, "version_id": {"type": "string"}},
                      "required": ["file_id", "version_id"]},
    ),
]


def register() -> None:
    registry = get_tool_registry()
    for spec in TOOLS:
        registry.register(ToolSpec(**{**spec.__dict__, "source": "office_files.agent_tools"}))
    register_undo(_UNDO, restore_version)


register()
