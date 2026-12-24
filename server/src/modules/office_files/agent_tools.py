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
import json
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException
from sqlalchemy import select

from src.core.tool_registry import ToolCaller, ToolError, ToolSpec, ToolTier, get_tool_registry, register_undo
from src.db.session import async_session
from src.modules.data.services.governed_sql import Caller
from src.modules.office_files import markdown_doc as M
from src.modules.office_files import office_designs as designs
from src.modules.office_files import slides_build as SB
from src.modules.office_files import slide_designs as _D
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
        raise ToolError(f"{exc.detail}. If write_document made it, it is a canvas document: use open_document and "
                        "write_document with document_id." if exc.status_code == 404 else str(exc.detail))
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
    from src.modules.office_files.seals import FROZEN_MESSAGE, frozen_change

    if frozen_change(f, title, body):
        raise ToolError(FROZEN_MESSAGE)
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

_PAGE_DEFAULT = {"size": "a4", "margins": "normal", "orientation": "portrait"}
_ALIGNS = ("left", "center", "right")


def formal_page(markdown: str, title: str, given: Any = None) -> Dict[str, Any]:
    """Page setup for a document. A given setup is used as stated. A longer piece with no setup gets a header,
    page numbers in the footer, and no number on a title page."""
    if isinstance(given, dict):
        return page_setup(given)
    text = markdown or ""
    headings = len(re.findall(r"(?m)^#{1,3} ", text))
    titled = "[[title:" in text
    if not titled and headings < 3 and len(text.split()) < 400:
        return page_setup(None)
    return page_setup({
        "header": (title or "Document")[:80],
        "pageNumbers": "footer",
        "pageNumberStyle": "pageOf",
        "differentFirstPage": titled,
    })


_PICTURE_LINE = re.compile(r"^\[\[picture:(\{.*\})(?:\|([^\]\n]{0,200}))?\]\]\s*$")


async def fill_doc_pictures(caller: ToolCaller, markdown: str) -> Tuple[str, List[str]]:
    """`[[picture:{"draw"|"search"|"generate"|"diagram": …}|caption]]` becomes an inline picture."""
    from src.modules.office_files.picture_sources import resolve_one

    lines: List[str] = []
    missing: List[str] = []
    for line in (markdown or "").split("\n"):
        match = _PICTURE_LINE.match(line.strip())
        if not match:
            lines.append(line)
            continue
        try:
            want = json.loads(match.group(1))
        except json.JSONDecodeError:
            lines.append(line)
            continue
        got = await resolve_one(caller, want if isinstance(want, dict) else {}, "landscape")
        if got and got.get("src"):
            caption = (match.group(2) or "Picture").replace("]", "").replace("[", "")
            lines.append(f"![{caption}]({got['src']})")
            if got.get("credit"):
                lines.append(f"*{got['credit']}*")
        else:
            missing.append(str(want)[:80])
    return "\n".join(lines), missing


def page_setup(spec: Any, base: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Page setup from the agent's description, limited to what the editor offers (docs/model.ts)."""
    out = dict(base or _PAGE_DEFAULT)
    spec = spec if isinstance(spec, dict) else {}
    for key, allowed in (("size", ("a4", "letter")), ("margins", ("normal", "narrow", "wide")),
                         ("orientation", ("portrait", "landscape")), ("headerAlign", _ALIGNS),
                         ("footerAlign", _ALIGNS), ("pageNumbers", ("none", "header", "footer")),
                         ("pageNumberAlign", _ALIGNS), ("pageNumberStyle", ("number", "pageOf"))):
        if spec.get(key) in allowed:
            out[key] = spec[key]
    for key in ("header", "footer"):
        if key in spec:
            text = str(spec.get(key) or "").strip()[:300]
            if text:
                out[key] = text
            else:
                out.pop(key, None)
    if "differentFirstPage" in spec:
        out["differentFirstPage"] = bool(spec["differentFirstPage"])
    return out


def _split_page_ops(operations: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    pages = [o for o in operations if isinstance(o, dict) and o.get("op") == "set_page"]
    return [o for o in operations if o not in pages], pages


async def docs_create(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    title = str(args.get("title") or "Untitled document")
    markdown, missing = await fill_doc_pictures(caller, str(args.get("markdown") or ""))
    doc = M.markdown_to_doc(markdown)
    template = designs.choice(caller.office_goal, args.get("template"))
    if selected := designs.design(template):
        designs.document(doc, selected)
        page = {"header": title[:300], "pageNumbers": "footer",
                "headerAlign": "center" if template == "iris" else "left",
                "pageNumberAlign": "right" if template == "brief" else "center",
                "pageNumberStyle": "pageOf" if template == "pulse" else "number", "differentFirstPage": True,
                **page_setup(args.get("page"))}
    else:
        page = formal_page(markdown, title, args.get("page") if "page" in args else None)
    body = {"content": doc, "page": page}
    f = await _create(caller, "document", title, body,
                      {"words": M.count_words(doc)}, args.get("project_id"))
    out = {"file_id": str(f.id), "title": f.title, "url": _url(f), "words": M.count_words(doc),
           "outline": M.outline(doc), "page": body["page"], "version": f.version,
           **designs.result(template, args.get("template"))}
    if missing:
        out["pictures_not_found"] = missing
    return out


async def docs_read(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    async with async_session() as db:
        f, role = await _load(db, caller, args.get("file_id"), kind="document", write=False)
        doc = (f.body or {}).get("content") or {}
        return {"file_id": str(f.id), "title": f.title, "role": role, "version": f.version, "url": _url(f),
                "outline": M.outline(doc), "words": M.count_words(doc), "page": (f.body or {}).get("page") or {},
                "markdown": M.doc_to_markdown(doc)}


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
        raise ToolError(f'No heading "{heading}". Headings: {names}. To add text before the first heading use prepend.')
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


def _before_signatures(blocks: List[Dict[str, Any]]) -> int:
    """Where text added "at the end" goes: before a closing run of blocks that hold signature fields (and the
    lines between them), so nothing is added after what people sign; the very end when there are none."""
    from src.modules.office_files.fields import signature_fields

    signed = [i for i, b in enumerate(blocks) if signature_fields({"type": "doc", "content": [b]})]
    if not signed:
        return len(blocks)
    first = signed[0]
    # The heading that opens the sign-off section, when there is one right before it.
    for j in range(first - 1, max(-1, first - 4), -1):
        if blocks[j].get("type") == "heading":
            return j
    return first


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
            at = _before_signatures(blocks)  # added text never lands below where people sign
            blocks[at:at] = M.markdown_to_blocks(md)
            changes.append(f"Added {len(md.split())} words at the end")
        elif kind == "prepend":
            blocks[0:0] = M.markdown_to_blocks(md)
            changes.append("Added text at the start")
        elif kind == "insert_after_heading" and not str(op.get("heading") or "").strip():
            blocks[0:0] = M.markdown_to_blocks(md)  # no heading named: before the first one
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
                # Quoted as docs_read shows it, in Markdown: a contents list, a page break, a chart, or text
                # that runs across bold and plain parts. The block is rewritten with its formatting kept.
                for at, block in enumerate(blocks):
                    line = M.doc_to_markdown({"type": "doc", "content": [block]}).strip()
                    if find.strip() and find.strip() in line:
                        blocks[at:at + 1] = M.markdown_to_blocks(line.replace(find.strip(), str(op.get("replace") or "").strip()))
                        n = 1
                        break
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
        doc_ops, page_ops = _split_page_ops(list(args.get("operations") or []))
        after, title, changes = apply_doc_operations(before, f.title, doc_ops) if doc_ops else (before, f.title, [])
        changes += ["Page setup" for _ in page_ops]
        return {"title": f'Edit "{f.title}"', "changes": [
            {"field": c, "before": "", "after": ""} for c in changes] + [
            {"field": "words", "before": M.count_words(before), "after": M.count_words(after)}]}


async def docs_edit(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    async with async_session() as db:
        f, _role = await _load(db, caller, args.get("file_id"), kind="document", write=True, lock=True)
        body = dict(f.body or {})
        doc_ops, page_ops = _split_page_ops(list(args.get("operations") or []))
        if not doc_ops and not page_ops:
            raise ToolError("Give at least one operation.")
        doc, title, changes = (apply_doc_operations(body.get("content") or {}, f.title, doc_ops) if doc_ops
                               else (body.get("content") or {}, f.title, []))
        page = body.get("page") or _PAGE_DEFAULT
        for op in page_ops:
            page = page_setup(op.get("page") or op, page)
            changes.append("Changed the page setup")
        version = await _snapshot(db, f, caller, "; ".join(changes))
        await _save(db, f, title=title, body={**body, "content": doc, "page": page}, meta={"words": M.count_words(doc)})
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

async def _resolve_pictures(caller: ToolCaller, specs: List[Dict[str, Any]], body: Dict[str, Any]) -> List[str]:
    """Pictures asked for in designed slides ({"search": …}, {"generate": …}, chart_id) found before layout."""
    from src.modules.office_files import picture_sources as P
    from src.modules.office_files import slide_designs as D

    return await P.resolve([s for s in specs if isinstance(s, dict)], caller, D.palette_for(body))


async def slides_create(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    brand = look = None
    theme = args.get("theme") if args.get("theme") in SB.THEMES else None
    template = designs.choice(caller.office_goal, args.get("template"))
    if template == "classic" or designs.design(template):
        theme = "office"
    if template == "brand" or (template == "auto" and args.get("theme") == SB.BRAND_THEME):
        from src.modules.office_files.brand import brand_theme
        from src.modules.office_files.slide_template import look_brand, org_template

        brand = await brand_theme(caller.user_id, caller.organization_id)
        look = await org_template(caller.user_id, caller.organization_id)
        chosen = look_brand(look, brand)
        theme, brand = chosen["theme_id"], chosen["brand"]
    specs = [dict(x) for x in (args.get("slides") or []) if isinstance(x, dict)]
    missing = await _resolve_pictures(caller, specs, {"themeId": SB.BRAND_THEME, "brand": brand} if brand else {"themeId": theme})
    body = SB.new_presentation(specs, theme, brand, look, template=template,
                               footer=args.get("footer", None) if "footer" in args else None)
    f = await _create(caller, "presentation", str(args.get("title") or "Untitled presentation"), body,
                      {"slides": len(body["slides"])}, args.get("project_id"))
    out = {"file_id": str(f.id), "title": f.title, "url": _url(f), "slides": len(body["slides"]),
           "theme": body["themeId"], "version": f.version, **designs.result(template, args.get("template"))}
    if missing:
        out["pictures_not_found"] = missing
    return out


async def slides_read(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    async with async_session() as db:
        f, role = await _load(db, caller, args.get("file_id"), kind="presentation", write=False)
        body = f.body or {}
        return {"file_id": str(f.id), "title": f.title, "role": role, "version": f.version, "url": _url(f),
                "theme": body.get("themeId"), "footer": body.get("footer"), "slides": SB.outline(body)}


def apply_slide_operations(body: Dict[str, Any], title: str, operations: List[Dict[str, Any]],
                           brand: Optional[Dict[str, Any]] = None) -> Tuple[Dict[str, Any], str, List[str]]:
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

    D = _D
    from src.modules.office_files.slide_template import dress, look_of_deck

    look = look_of_deck(body)  # a deck made in the company template: added slides take the same look
    for op in operations[:100]:
        kind = str((op or {}).get("op") or "")
        pal = D.palette_for(body)
        if kind == "add_slide":
            if len(slides) >= SB.MAX_SLIDES:
                raise ToolError(f"A presentation can have at most {SB.MAX_SLIDES} slides.")
            parts = [dress(SB.build_slide(spec, pal), look) for spec in SB.split_long(op.get("slide") or op)]
            pos = op.get("position")
            at = len(slides) if pos in (None, "") else max(0, min(int(pos) - 1, len(slides)))
            slides[at:at] = parts
            changes.append(f"Added slide {at + 1} ({parts[0]['layout']})" if len(parts) == 1 else
                           f"Added slides {at + 1}–{at + len(parts)} ({parts[0]['layout']}, split to five bullets each)")
        elif kind == "update_slide":
            i = index(op)
            spec = op.get("slide") or op
            if D.design_name(spec.get("design")):
                # A new design (or the same one with new content): the slide is laid out again, keeping its notes.
                rebuilt = dress(D.build({**spec, "notes": spec.get("notes", slides[i].get("notes") or "")}, pal), look)
                rebuilt["id"] = slides[i].get("id") or rebuilt["id"]
                slides[i] = rebuilt
                changes.append(f"Redesigned slide {i + 1} ({rebuilt['design']})")
            else:
                slides[i] = SB.apply_to_slide(slides[i], spec)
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
            template = designs.choice("", op.get("template"))
            if selected := designs.design(template):
                body["slides"] = slides
                designs.restyle(body, selected)
                body["template"] = template
                changes.append(f"Design: {selected['name']}")
                continue
            theme = str(op.get("theme") or "")
            if theme == SB.BRAND_THEME:
                if not brand:
                    raise ToolError("Your organization has no brand set up (Settings › Branding); pick a built-in theme.")
                body["themeId"], body["brand"] = SB.BRAND_THEME, brand
                changes.append("Theme: your brand")
            else:
                body["themeId"] = theme if theme in SB.THEMES else body.get("themeId", "office")
                changes.append(f"Theme: {body['themeId']}")
        elif kind in ("add_element", "update_element", "delete_element"):
            i = index(op)
            slide = {**slides[i], "elements": [dict(e) for e in slides[i].get("elements") or []]}
            spec = op.get("element") if isinstance(op.get("element"), dict) else {}
            try:
                if kind == "add_element":
                    el = SB.clean_element(spec)
                    slide["elements"].append(el)
                    if op.get("_credit"):
                        slide["notes"] = (str(slide.get("notes") or "") + f"\n\nPicture: {op['_credit']}").strip()
                    changes.append(f"Added a {'icon' if el.get('icon') else el['kind']} to slide {i + 1}")
                else:
                    eid = str(op.get("element_id") or spec.get("id") or "")
                    at = next((k for k, e in enumerate(slide["elements"]) if str(e.get("id")) == eid), None)
                    if at is None:
                        ids = ", ".join(str(e.get("id")) for e in slide["elements"][:20])
                        raise ToolError(f"Slide {i + 1} has no element {eid!r}. Its elements: {ids or 'none'}.")
                    if kind == "delete_element":
                        del slide["elements"][at]
                        changes.append(f"Removed an element from slide {i + 1}")
                    else:
                        slide["elements"][at] = SB.clean_element(spec, slide["elements"][at])
                        changes.append(f"Changed an element on slide {i + 1}")
            except ValueError as exc:
                raise ToolError(str(exc))
            slides[i] = slide
        elif kind == "set_background":
            i = index(op)
            slides[i] = {**slides[i], "background": SB._color(op.get("color"))}
            changes.append(f"Background of slide {i + 1}")
        elif kind == "set_transition":
            i = index(op)
            effect = op.get("effect") if op.get("effect") in SB.TRANSITIONS else "fade"
            slides[i] = {**slides[i], "transition": {"effect": effect, "durationMs": int(SB._num(op.get("durationMs"), 100, 5000, 600))}}
            changes.append(f"Transition on slide {i + 1}: {effect}")
        elif kind == "set_footer":
            spec = op.get("footer") if isinstance(op.get("footer"), dict) else op
            body["footer"] = SB.footer_of(spec, slides=max(len(slides), 2))
            changes.append("Header and footer")
        elif kind == "add_footage":
            i = index(op)
            box = {"x": op.get("x", 48), "y": op.get("y", 150), "w": op.get("w", 864), "h": op.get("h", 340)}
            try:
                made = SB.clean_element({"kind": "video", "fileId": op.get("file_id") or op.get("fileId"), **box})
            except ValueError as exc:
                raise ToolError(str(exc))
            slides[i].setdefault("elements", []).append(made)
            changes.append(f"Footage on slide {i + 1}")
        elif kind == "set_title":
            title = str(op.get("title") or "").strip()[:200] or title
            changes.append(f'Renamed to "{title}"')
        else:
            raise ToolError(f"Unknown operation {kind!r}. Use add_slide, update_slide, delete_slide, move_slide, "
                            "set_notes, set_theme, set_title, add_element, update_element, delete_element, "
                            "set_background, set_transition, set_footer or add_footage.")
    if not slides:
        raise ToolError("A presentation needs at least one slide.")
    body["slides"] = slides
    return body, title, _tidy_changes(changes)


def _tidy_changes(changes: List[str]) -> List[str]:
    """Each change once: element edits on a slide that was changed as a whole are part of that change,
    and repeats are counted ("Changed 3 elements on slide 2"), not listed again."""
    import re
    from collections import Counter

    counts = Counter(changes)
    out = []
    for c in dict.fromkeys(changes):
        m = re.fullmatch(r"(Changed an element on|Added a \w+ to|Removed an element from) slide (\d+)", c)
        if m and m.group(1) == "Changed an element on" and f"Changed slide {m.group(2)}" in counts:
            continue
        n = counts[c]
        if n > 1 and m:
            verb = {"Changed an element on": "Changed {n} elements on", "Removed an element from": "Removed {n} elements from"}
            c = verb.get(m.group(1), m.group(1)).format(n=n) + f" slide {m.group(2)}" if m.group(1) in verb else f"{c} ({n}×)"
        elif n > 1:
            c = f"{c} ({n}×)"
        out.append(c)
    return out


async def _brand_if_asked(caller: ToolCaller, operations: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """The organization's brand theme, loaded only when an operation asks for it."""
    if not any(isinstance(o, dict) and o.get("op") == "set_theme" and o.get("theme") == SB.BRAND_THEME for o in operations):
        return None
    from src.modules.office_files.brand import brand_theme

    return await brand_theme(caller.user_id, caller.organization_id)


_PREVIEW_PICTURE = ("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
                    "YAAAAAYAAjCB0C8AAAAASUVORK5CYII=")


def _design_ops(caller, operations):
    for op in operations:
        if isinstance(op, dict) and op.get("op") == "set_theme":
            key = designs.choice(caller.office_goal, op.get("template"))
            if key != "auto":
                op.update(template=key, theme="brand" if key == "brand" else "office")
    return operations


def _preview_ops(ops: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Operations as previewed: pictures still to be found stand in as a blank, so the preview never searches."""
    out = []
    for op in ops:
        op = dict(op) if isinstance(op, dict) else {}
        el = op.get("element")
        if isinstance(el, dict) and isinstance(el.get("src"), dict):
            op["element"] = {**el, "src": _PREVIEW_PICTURE}
        out.append(op)
    return out


async def preview_slides_edit(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    async with async_session() as db:
        f, _ = await _load(db, caller, args.get("file_id"), kind="presentation", write=True)
        ops = _design_ops(caller, _preview_ops(list(args.get("operations") or [])))
        after, _title, changes = apply_slide_operations(f.body or {}, f.title, ops, await _brand_if_asked(caller, ops))
        return {"title": f'Edit "{f.title}"', "changes": [{"field": c, "before": "", "after": ""} for c in changes] + [
            {"field": "slides", "before": len((f.body or {}).get("slides") or []), "after": len(after["slides"])}]}


async def _resolve_element_pictures(caller: ToolCaller, ops: List[Dict[str, Any]]) -> List[str]:
    """add_element / update_element pictures given as {"search": …}, {"generate": …} or {"draw": …}."""
    from src.modules.office_files import picture_sources as P

    missing = []
    for op in ops:
        el = op.get("element") if isinstance(op, dict) else None
        if isinstance(el, dict) and isinstance(el.get("src"), dict):
            got = await P.resolve_one(caller, el["src"], "landscape")
            if got:
                el["src"] = got["src"]
                if got.get("credit"):
                    op.setdefault("_credit", got["credit"])
            else:
                missing.append(str(el["src"])[:80])
                el.pop("src", None)
    return missing


async def slides_edit(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    ops = _design_ops(caller, [dict(o) for o in (args.get("operations") or []) if isinstance(o, dict)])
    brand = await _brand_if_asked(caller, ops)
    async with async_session() as db:
        f, _ = await _load(db, caller, args.get("file_id"), kind="presentation", write=False)
        current = f.body or {}
    # Pictures are found before the file is locked: a search may take seconds.
    specs = [o.get("slide") or o for o in ops if o.get("op") in ("add_slide", "update_slide")]
    missing = await _resolve_pictures(caller, specs, current) + await _resolve_element_pictures(caller, ops)
    async with async_session() as db:
        f, _ = await _load(db, caller, args.get("file_id"), kind="presentation", write=True, lock=True)
        body, title, changes = apply_slide_operations(f.body or {}, f.title, ops, brand)
        version = await _snapshot(db, f, caller, "; ".join(changes))
        await _save(db, f, title=title, body=body, meta={"slides": len(body["slides"])})
        out = {"file_id": str(f.id), "version": f.version, "changes": changes, "url": _url(f),
               "slides": SB.outline(body), "undo": _undo(f, version)}
        if missing:
            out["pictures_not_found"] = missing
        return out


# ── Versions and undo ────────────────────────────────────────────────────────

async def list_versions(caller: ToolCaller, file_id: Any) -> Dict[str, Any]:
    async with async_session() as db:
        f, _ = await _load_any(db, caller, file_id, write=False)
        rows = (await db.execute(select(OfficeFileVersion).where(OfficeFileVersion.file_id == f.id)
                                 .order_by(OfficeFileVersion.created_at.desc()).limit(100))).scalars().all()
        from src.modules.office_files.seals_router import _signer_name

        names = {u: await _signer_name(db, u) for u in {str(v.changed_by) for v in rows}}
        return {"file_id": str(f.id), "current_version": f.version, "versions": [
            {"id": str(v.id), "version": v.version, "title": v.title, "source": v.source, "summary": v.summary,
             "changed_by": str(v.changed_by), "changed_by_name": names[str(v.changed_by)], "created_at": v.created_at.isoformat() if v.created_at else None}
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
_PICTURE = ('a picture: {"search": "what the photo shows"} (a free-licence stock photo, credited in the notes), '
            '{"draw": "what to draw"} (an illustration, icon, scene or infographic drawn by Aicser as vector art; '
            'always available), {"generate": "what to draw"} (a photo-like image from the organization\'s image '
            'model; drawn instead when there is none), {"diagram": "<Mermaid source>"} (a flowchart, sequence, timeline, '
            'mind map or state diagram, drawn as written: use it for any free-form diagram the slide designs don\'t '
            'cover), or a data:image')
_SLIDE = {
    "type": "object",
    "description": ("A slide. Prefer a design: name it and give its content, and the layout, sizes and colours are done "
                    "for you (aligned on a grid, text fitted, in the deck's theme). Designs and their content: "
                    + "; ".join(f"{k}: {v}" for k, v in _D.CONTENT.items())
                    + f". Any design takes source (a source line) and notes. image / photo take {_PICTURE}. icon is a "
                    "plain icon name (users, rocket, shield-check, truck, coins…). Without a design: layout, title, "
                    "bullets, right_bullets."),
    "properties": {
        "design": {"type": "string", "enum": list(_D.DESIGNS)},
        "layout": {"type": "string", "enum": list(SB.LAYOUTS),
                   "description": "Defaults from the content: bullets → title-content; two lists → two-content."},
        "title": {"type": "string"},
        "subtitle": {"type": "string", "description": "For title and section slides."},
        "bullets": {"type": "array", "items": {"type": "string"}, "description": "One line per bullet."},
        "right_bullets": {"type": "array", "items": {"type": "string"}, "description": "Second column (two-content)."},
        "notes": {"type": "string", "description": "Speaker notes."},
    },
}

_PAGE = {
    "type": "object",
    "description": "Page setup (as in the editor's Page setup and Page elements).",
    "properties": {
        "size": {"type": "string", "enum": ["a4", "letter"]},
        "margins": {"type": "string", "enum": ["normal", "narrow", "wide"]},
        "orientation": {"type": "string", "enum": ["portrait", "landscape"]},
        "header": {"type": "string"}, "footer": {"type": "string"},
        "pageNumbers": {"type": "string", "enum": ["none", "header", "footer"]},
        "pageNumberStyle": {"type": "string", "enum": ["number", "pageOf"]},
        "differentFirstPage": {"type": "boolean", "description": "No header, footer or number on page 1 (a title page)."},
    },
}

_ELEMENT = {
    "type": "object",
    "description": "A text box, shape or picture on a 960 × 540 slide (x, y, w, h in those units; 0,0 is top left).",
    "properties": {
        "kind": {"type": "string", "enum": ["text", "shape", "image", "icon", "table"],
                 "description": "icon: a named icon (icon, color, size); table: rows [[…]] with a header row."},
        "icon": {"type": "string"}, "color": {"type": "string"}, "size": {"type": "number"},
        "rows": {"type": "array", "items": {"type": "array", "items": {"type": "string"}}},
        "x": {"type": "number"}, "y": {"type": "number"}, "w": {"type": "number"}, "h": {"type": "number"},
        "rotation": {"type": "number"},
        "text": {"type": "string", "description": "Text inside it (a shape can hold text too); one line per paragraph."},
        "shape": {"type": "string", "enum": list(SB.SHAPES)},
        "fill": {"type": "string", "description": "#rrggbb, or omit for none."},
        "gradient": {"type": "string", "description": "#rrggbb: fill fades into this colour."},
        "stroke": {"type": "string"}, "strokeWidth": {"type": "number"},
        "dash": {"type": "string", "enum": ["solid", "dash", "dot"]},
        "shadow": {"type": "boolean"}, "opacity": {"type": "number"},
        "style": {"type": "object", "properties": {
            "fontSize": {"type": "number", "description": "Points."}, "fontFamily": {"type": "string"},
            "color": {"type": "string"}, "bold": {"type": "boolean"}, "italic": {"type": "boolean"},
            "underline": {"type": "boolean"}, "bullets": {"type": "boolean"},
            "align": {"type": "string", "enum": ["left", "center", "right"]},
            "valign": {"type": "string", "enum": ["top", "middle", "bottom"]}}},
        "src": {"description": f"Pictures: {_PICTURE}."},
        "animation": {"type": "object", "properties": {
            "effect": {"type": "string", "enum": list(SB.ANIMATIONS)},
            "start": {"type": "string", "enum": ["click", "after", "with"]}, "order": {"type": "integer"}}},
    },
}

TOOLS = [
    ToolSpec(
        name="docs_create", handler=docs_create, tier=ToolTier.WORKSPACE, sku="analyze",
        description="Write a new document in Aicser Docs — the place for any document the person will keep, share, "
                    "sign or export (policies, reports, plans, proposals, SOPs) — from Markdown (headings, lists, task lists, tables, quotes, "
                    "code, links) plus one-line structure: `[[title: …]]` and `[[subtitle: …]]` (the Title and Subtitle "
                    "styles), `[[toc]]` (a table of contents), `[[pagebreak]]`, `[[picture:{\"draw\"|\"search\"|\"generate\"|\"diagram\": …}|caption]]` "
                    "(a picture, the same requests as a slide), and `[[chart:<chart_id>|caption]]` (a "
                    "live Aicser chart made with save_chart; it shows today's data whenever the document opens). "
                    "A longer piece with no page setup gets a header and page numbers. "
                    "Write publication-quality work: a clear title, a lead that states the point, sections with "
                    "headings, tables for comparisons, charts where a picture helps; link related documents with "
                    "[their title](/docs/<file_id>) so the docs read like a wiki. `page` sets size, margins, "
                    "orientation, header, footer and page numbers. Returns its id and link.",
        input_schema={"type": "object", "properties": {
            "template": designs.TEMPLATE,
            "title": {"type": "string"}, "markdown": {"type": "string", "description": "The whole document."},
            "page": _PAGE, **_PROJECT}, "required": ["title", "markdown"]},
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
                    "the outline first). A new section goes where a reader expects it: insert_after_heading names the section it "
                    "follows; append adds at the end (above any place to sign), so not for a section that belongs earlier. "
                    "Markdown may hold the structure lines `[[title: …]]`, `[[subtitle: …]]`, `[[toc]]`, "
                    "`[[pagebreak]]` and `[[chart:<chart_id>|caption]]` (a live chart; save_chart makes one); set_page "
                    "changes size, margins, orientation, header, footer and page numbers. The previous state is kept "
                    "as a version and the change can be undone.",
        input_schema={"type": "object", "properties": {
            **_FILE,
            "operations": {"type": "array", "minItems": 1, "items": {"type": "object", "properties": {
                "op": {"type": "string", "enum": ["append", "prepend", "insert_after_heading", "replace_section",
                                                  "delete_section", "replace_text", "set_title", "set_page"]},
                "page": _PAGE,
                "heading": {"type": "string", "description": "The section's heading text."},
                "markdown": {"type": "string"},
                "find": {"type": "string"}, "replace": {"type": "string"}, "title": {"type": "string"},
            }, "required": ["op"]}},
        }, "required": ["file_id", "operations"]},
    ),
    ToolSpec(
        name="slides_create", handler=slides_create, tier=ToolTier.WORKSPACE, sku="analyze",
        description="Make a new presentation in Aicser Slides, slide by slide: each with a design (or a layout, title, "
                    "bullets) and speaker notes. A deck of two or more slides gets slide numbers and, when the theme is "
                    "brand, the organization's name in the footer (not on the title slide) and its logo. Pass footer to "
                    "change that. Returns its id and link.",
        input_schema={"type": "object", "properties": {
            "template": designs.TEMPLATE,
            "title": {"type": "string"},
            "slides": {"type": "array", "minItems": 1, "items": _SLIDE},
            "theme": {"type": "string", "enum": [*SB.THEMES, SB.BRAND_THEME],
                      "description": "brand = the organization's colours, fonts and logo (Settings › Branding)."},
            "footer": {"type": "object", "description": "Date, footer text and slide numbers. slideNumbers false turns them off.",
                       "properties": {
                           "text": {"type": "string"}, "slideNumbers": {"type": "boolean"},
                           "date": {"type": "boolean"}, "skipTitle": {"type": "boolean"}}},
            **_PROJECT}, "required": ["title", "slides"]},
    ),
    ToolSpec(
        name="slides_read", handler=slides_read, tier=ToolTier.READ, sku="analyze",
        description="Read an Aicser Slides presentation as an outline: each slide's number, layout, title, bullets, "
                    "speaker notes, background and every element with its id and box (x, y, w, h on 960 × 540).",
        input_schema={"type": "object", "properties": dict(_FILE), "required": ["file_id"]},
    ),
    ToolSpec(
        name="slides_edit", handler=slides_edit, preview=preview_slides_edit, tier=ToolTier.INTERNAL, sku="analyze",
        description="Edit an Aicser Slides presentation in place, as a designer would: add, change, move or remove "
                    "slides; place, restyle or remove text boxes, shapes, pictures and footage anywhere on a slide "
                    "(add_element, add_footage with a Drive video's file_id, update_element by element id, delete_element); "
                    "set a slide's background and transition; set the footer (text, date, slide numbers); write "
                    "speaker notes; apply a theme (brand = the organization's own); rename. Slides are numbered from 1 "
                    "and elements addressed by id (read the outline first). Keep text inside the 960 × 540 frame with "
                    "40+ margins, one idea per slide, and consistent sizes. The previous state is kept as a version and "
                    "the change can be undone.",
        input_schema={"type": "object", "properties": {
            **_FILE,
            "operations": {"type": "array", "minItems": 1, "items": {"type": "object", "properties": {
                "template": designs.TEMPLATE,
                "op": {"type": "string", "enum": ["add_slide", "update_slide", "delete_slide", "move_slide",
                                                  "set_notes", "set_theme", "set_title", "add_element",
                                                  "update_element", "delete_element", "set_background",
                                                  "set_transition", "set_footer", "add_footage"]},
                "file_id": {"type": "string", "description": "add_footage: the video's id in Drive."},
                "footer": {"type": "object", "description": "set_footer: text, slideNumbers, date, skipTitle."},
                "element": _ELEMENT,
                "element_id": {"type": "string", "description": "update_element / delete_element: which element."},
                "color": {"type": "string", "description": "set_background: #rrggbb, or omit for the theme's."},
                "effect": {"type": "string", "enum": list(SB.TRANSITIONS), "description": "set_transition."},
                "number": {"type": "integer", "description": "The slide to change (1 = first)."},
                "position": {"type": "integer", "description": "add_slide: where to insert (default: at the end)."},
                "from": {"type": "integer"}, "to": {"type": "integer"},
                "slide": _SLIDE, "notes": {"type": "string"},
                "theme": {"type": "string", "enum": [*SB.THEMES, SB.BRAND_THEME]},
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
