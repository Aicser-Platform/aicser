"""Universal output & multimodal tools: versioned diagrams/infographics, multi-chapter ebooks, and media inspection.

Pure, deterministic, CE-safe tools registered alongside ``office_files.media_tools``:
- ``diagram_create`` / ``diagram_edit``: sanitized Mermaid & SVG diagrams/infographics with targeted edits.
- ``ebook_compile``: compiles multi-chapter Markdown into a styled print/web-reader HTML + TOC + reading-time stats.
- ``inspect_media``: magic-byte format detection and deterministic metadata (dimensions, duration, size, hash).
"""

from __future__ import annotations

import base64
import hashlib
import html
import math
import re
import struct
from typing import Any, Dict, List, Optional, Tuple

from src.core.tool_registry import ToolCaller, ToolError, ToolSpec, ToolTier, get_tool_registry

DIAGRAM_FORMATS = ("mermaid", "svg")
EBOOK_THEMES = ("editorial", "modern", "minimal")

_MERMAID_HEADS = (
    "flowchart", "graph", "sequenceDiagram", "classDiagram", "stateDiagram",
    "erDiagram", "gantt", "pie", "mindmap", "timeline", "xychart-beta", "quadrantChart",
)
_SVG_UNSAFE_TAG = re.compile(r"<\s*(?:script|foreignObject|iframe|object|embed)\b[\s\S]*?</\s*(?:script|foreignObject|iframe|object|embed)\s*>|<\s*(?:script|foreignObject|iframe|object|embed)\b[^>]*/?>", re.IGNORECASE)
_SVG_EVENT_ATTR = re.compile(r"""\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)""", re.IGNORECASE)
_SVG_JS_URI = re.compile(r"""(?:href|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')""", re.IGNORECASE)


def sanitize_svg(source: str) -> str:
    """Strip scripts, event handlers, foreignObject, and javascript: URIs from SVG markup."""
    cleaned = _SVG_UNSAFE_TAG.sub("", source or "")
    cleaned = _SVG_EVENT_ATTR.sub("", cleaned)
    cleaned = _SVG_JS_URI.sub("", cleaned)
    return cleaned.strip()


def validate_diagram(fmt: str, source: str) -> Tuple[str, List[str]]:
    """Validate and sanitize a Mermaid or SVG diagram; returns (clean_source, warnings)."""
    fmt = (fmt or "").strip().lower()
    if fmt not in DIAGRAM_FORMATS:
        raise ToolError(f"Unsupported diagram format {fmt!r}. Use 'mermaid' or 'svg'.")
    body = (source or "").strip()
    if not body:
        raise ToolError("Diagram source cannot be empty.")
    warnings: List[str] = []
    if fmt == "svg":
        if "<svg" not in body.lower():
            raise ToolError("SVG diagram must contain an <svg> root element.")
        clean = sanitize_svg(body)
        if len(clean) != len(body):
            warnings.append("Removed unsafe script/event markup from SVG.")
        return clean, warnings
    first_line = next((ln.strip() for ln in body.splitlines() if ln.strip() and not ln.strip().startswith("%%")), "")
    if not any(first_line.startswith(h) for h in _MERMAID_HEADS):
        warnings.append(f"Mermaid header {first_line[:30]!r} is non-standard; verify rendering.")
    return body, warnings


async def diagram_create(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    fmt = str(args.get("format") or "mermaid").strip().lower()
    title = str(args.get("title") or "Diagram").strip()[:200]
    clean, warnings = validate_diagram(fmt, str(args.get("source") or ""))
    fence = f"```{fmt}\n{clean}\n```"
    return {
        "kind": "diagram",
        "format": fmt,
        "title": title,
        "version": 1,
        "source": clean,
        "markdown_block": fence,
        "sha256": hashlib.sha256(clean.encode("utf-8")).hexdigest()[:16],
        "warnings": warnings,
    }


async def diagram_edit(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    fmt = str(args.get("format") or "mermaid").strip().lower()
    source = str(args.get("source") or "")
    find = str(args.get("find") or "")
    replace = str(args.get("replace") or "")
    version = max(1, int(args.get("version") or 1))
    if not find:
        raise ToolError("Provide 'find' text to replace in the diagram.")
    if find not in source:
        raise ToolError("The target snippet was not found in the current diagram source.")
    updated = source.replace(find, replace, 1)
    clean, warnings = validate_diagram(fmt, updated)
    return {
        "kind": "diagram",
        "format": fmt,
        "title": str(args.get("title") or "Diagram").strip()[:200],
        "version": version + 1,
        "source": clean,
        "markdown_block": f"```{fmt}\n{clean}\n```",
        "sha256": hashlib.sha256(clean.encode("utf-8")).hexdigest()[:16],
        "warnings": warnings,
    }


def _slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-") or "section"


def _simple_md_to_html(md: str) -> str:
    """Lightweight, safe Markdown-to-HTML for ebook chapters (escapes raw HTML)."""
    out: List[str] = []
    for block in re.split(r"\n\s*\n", (md or "").strip()):
        text = block.strip()
        if not text:
            continue
        if text.startswith("### "):
            out.append(f"<h3>{html.escape(text[4:])}</h3>")
        elif text.startswith("## "):
            out.append(f"<h2>{html.escape(text[3:])}</h2>")
        elif text.startswith("# "):
            out.append(f"<h1>{html.escape(text[2:])}</h1>")
        elif all(ln.lstrip().startswith(("- ", "* ")) for ln in text.splitlines()):
            items = "".join(f"<li>{html.escape(ln.lstrip()[2:])}</li>" for ln in text.splitlines())
            out.append(f"<ul>{items}</ul>")
        else:
            out.append(f"<p>{html.escape(text).replace(chr(10), '<br/>')}</p>")
    return "\n".join(out)


async def ebook_compile(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    title = str(args.get("title") or "").strip()[:240]
    if not title:
        raise ToolError("Ebook title is required.")
    subtitle = str(args.get("subtitle") or "").strip()[:300]
    author = str(args.get("author") or "").strip()[:160]
    theme = str(args.get("theme") or "editorial").strip().lower()
    if theme not in EBOOK_THEMES:
        theme = "editorial"
    include_toc = bool(args.get("include_toc", True))
    raw_chapters = args.get("chapters") or []
    if not isinstance(raw_chapters, list) or not raw_chapters:
        raise ToolError("Provide at least one chapter with 'title' and 'body_markdown'.")

    chapters: List[Dict[str, Any]] = []
    total_words = 0
    for idx, ch in enumerate(raw_chapters[:60], start=1):
        if not isinstance(ch, dict):
            continue
        ctitle = str(ch.get("title") or f"Chapter {idx}").strip()[:200]
        cbody = str(ch.get("body_markdown") or ch.get("body") or "").strip()
        words = len(re.findall(r"\S+", cbody))
        total_words += words
        chapters.append({
            "number": idx,
            "id": f"ch-{idx}-{_slugify(ctitle)}",
            "title": ctitle,
            "words": words,
            "body_markdown": cbody,
        })
    if not chapters:
        raise ToolError("No valid chapters provided.")

    reading_minutes = max(1, math.ceil(total_words / 220))
    md_parts = [f"# {title}"]
    if subtitle:
        md_parts.append(f"*{subtitle}*")
    if author:
        md_parts.append(f"By {author}")
    if include_toc:
        toc_lines = ["## Table of Contents"] + [f"{c['number']}. [{c['title']}](#{c['id']})" for c in chapters]
        md_parts.append("\n".join(toc_lines))
    for c in chapters:
        md_parts.append(f"---\n\n## Chapter {c['number']}: {c['title']}\n\n{c['body_markdown']}")
    combined_md = "\n\n".join(md_parts)

    font = "Georgia, serif" if theme == "editorial" else "system-ui, -apple-system, sans-serif"
    toc_html = ""
    if include_toc:
        toc_items = "".join(f'<li><a href="#{c["id"]}">{c["number"]}. {html.escape(c["title"])}</a></li>' for c in chapters)
        toc_html = f'<nav class="toc"><h2>Table of Contents</h2><ol>{toc_items}</ol></nav>'
    ch_html = "".join(
        f'<section id="{c["id"]}" class="chapter"><h2>Chapter {c["number"]}: {html.escape(c["title"])}</h2>'
        f'{_simple_md_to_html(c["body_markdown"])}</section>'
        for c in chapters
    )
    compiled_html = (
        f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/>'
        f'<title>{html.escape(title)}</title>'
        f'<style>@page{{margin:24mm}}body{{font-family:{font};max-width:720px;margin:0 auto;padding:32px;line-height:1.7;color:#111}}'
        f'.cover{{margin-bottom:48px;border-bottom:1px solid #ddd;padding-bottom:24px}}'
        f'.chapter{{page-break-before:always;margin-top:40px}}.toc ol{{padding-left:20px}}</style></head>'
        f'<body><header class="cover"><h1>{html.escape(title)}</h1>'
        f'{f"<p><em>{html.escape(subtitle)}</em></p>" if subtitle else ""}'
        f'{f"<p>By {html.escape(author)}</p>" if author else ""}</header>'
        f'{toc_html}{ch_html}</body></html>'
    )
    return {
        "kind": "ebook",
        "title": title,
        "theme": theme,
        "chapter_count": len(chapters),
        "word_count": total_words,
        "estimated_reading_minutes": reading_minutes,
        "chapters": [{"number": c["number"], "id": c["id"], "title": c["title"], "words": c["words"]} for c in chapters],
        "markdown": combined_md,
        "html": compiled_html,
    }


def _detect_media(raw: bytes) -> Dict[str, Any]:
    """Deterministic magic-byte format detection and basic image/audio metadata extraction."""
    size = len(raw)
    info: Dict[str, Any] = {
        "size_bytes": size,
        "sha256": hashlib.sha256(raw).hexdigest()[:16],
        "format": "unknown",
        "modality": "binary",
    }
    if raw.startswith(b"\x89PNG\r\n\x1a\n") and size >= 24:
        w, h = struct.unpack(">II", raw[16:24])
        info.update(format="png", modality="image", width=w, height=h)
    elif raw.startswith(b"GIF87a") or raw.startswith(b"GIF89a"):
        if size >= 10:
            w, h = struct.unpack("<HH", raw[6:10])
            info.update(format="gif", modality="image", width=w, height=h)
    elif raw.startswith(b"\xff\xd8\xff"):
        info.update(format="jpeg", modality="image")
    elif raw.startswith(b"RIFF") and size >= 44 and raw[8:12] == b"WAVE":
        channels, sample_rate, byte_rate = struct.unpack("<HII", raw[22:32])
        duration_s = round((size - 44) / byte_rate, 2) if byte_rate else None
        info.update(format="wav", modality="audio", channels=channels, sample_rate=sample_rate, duration_seconds=duration_s)
    elif raw.startswith(b"RIFF") and size >= 12 and raw[8:12] == b"WEBP":
        info.update(format="webp", modality="image")
    elif raw.startswith(b"ID3") or (size >= 2 and raw[0] == 0xFF and (raw[1] & 0xE0) == 0xE0):
        info.update(format="mp3", modality="audio")
    elif size >= 12 and raw[4:8] == b"ftyp":
        info.update(format="mp4", modality="video")
    elif raw.lstrip().startswith((b"<svg", b"<?xml")) and b"<svg" in raw[:512].lower():
        info.update(format="svg", modality="image")
    elif raw.startswith(b"%PDF-"):
        info.update(format="pdf", modality="document")
    return info


async def inspect_media(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    b64 = str(args.get("data_base64") or "").strip()
    if not b64:
        raise ToolError("Provide 'data_base64' of the media asset to inspect.")
    try:
        raw = base64.b64decode(b64, validate=True)
    except Exception as exc:
        raise ToolError(f"Invalid base64 media payload: {exc}") from exc
    if len(raw) > 25_000_000:
        raise ToolError("Media payload exceeds 25 MB inspection limit.")
    return _detect_media(raw)


TOOLS = [
    ToolSpec(
        name="diagram_create", handler=diagram_create, tier=ToolTier.WORKSPACE, sku="analyze", core=False,
        description="Create a validated, sanitized Mermaid or SVG diagram/infographic (version 1) ready to embed or edit.",
        input_schema={"type": "object", "properties": {
            "format": {"type": "string", "enum": list(DIAGRAM_FORMATS)},
            "title": {"type": "string"},
            "source": {"type": "string", "description": "Mermaid diagram syntax or self-contained <svg> markup."}},
            "required": ["format", "source"]},
    ),
    ToolSpec(
        name="diagram_edit", handler=diagram_edit, tier=ToolTier.WORKSPACE, sku="analyze", core=False,
        description="Apply a targeted find-and-replace edit to an existing Mermaid or SVG diagram without regenerating it from scratch.",
        input_schema={"type": "object", "properties": {
            "format": {"type": "string", "enum": list(DIAGRAM_FORMATS)},
            "title": {"type": "string"},
            "version": {"type": "integer"},
            "source": {"type": "string"},
            "find": {"type": "string"},
            "replace": {"type": "string"}},
            "required": ["format", "source", "find", "replace"]},
    ),
    ToolSpec(
        name="ebook_compile", handler=ebook_compile, tier=ToolTier.WORKSPACE, sku="analyze", core=False,
        description="Compile multi-chapter Markdown into a structured Ebook (table of contents, chapter numbering, reading time, print/web-reader HTML and combined Markdown).",
        input_schema={"type": "object", "properties": {
            "title": {"type": "string"},
            "subtitle": {"type": "string"},
            "author": {"type": "string"},
            "theme": {"type": "string", "enum": list(EBOOK_THEMES)},
            "include_toc": {"type": "boolean"},
            "chapters": {"type": "array", "items": {"type": "object", "properties": {
                "title": {"type": "string"}, "body_markdown": {"type": "string"}}, "required": ["title", "body_markdown"]}}},
            "required": ["title", "chapters"]},
    ),
    ToolSpec(
        name="inspect_media", handler=inspect_media, tier=ToolTier.READ, sku="analyze", core=False,
        description="Inspect an image, audio, video or PDF payload by magic bytes to verify true format, dimensions, sample rate/duration, size and checksum.",
        input_schema={"type": "object", "properties": {
            "data_base64": {"type": "string", "description": "Base64-encoded media bytes."}},
            "required": ["data_base64"]},
    ),
]


def register() -> None:
    registry = get_tool_registry()
    for spec in TOOLS:
        registry.register(ToolSpec(**{**spec.__dict__, "source": "office_files.universal_output_tools"}))
