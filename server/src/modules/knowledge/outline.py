"""A long document's table of contents, built when it is read in: sections with their titles and pages.

Search (pgvector + keywords + rerank) finds the right documents and passages. For a long one (a contract, a law, an
annual report, a manual), the agent then reads its outline and opens whole sections, citing pages, instead of
stitching together 500-token passages. Built here, from the document's own headings, with no model call and nothing
sent anywhere: headings the reader already found (Word, Markdown, slides), else heading-like lines on PDF pages
(numbered "2.3 …", "Chapter / Article / Annex", Khmer ជំពូក / មាត្រា / ផ្នែក, Thai บทที่ / มาตรา, Vietnamese Chương /
Điều, short capitalised lines), else plain page ranges.
"""

from __future__ import annotations

import os
import re
from typing import Any, Dict, List, Optional, Sequence

# Documents shorter than this are read whole from their passages; an outline adds nothing.
OUTLINE_MIN_PAGES = int(os.getenv("KNOWLEDGE_OUTLINE_MIN_PAGES", "12"))
OUTLINE_MIN_SECTIONS = int(os.getenv("KNOWLEDGE_OUTLINE_MIN_SECTIONS", "20"))
MAX_NODES = 400
PAGES_PER_BLOCK = 10  # when no headings are found: "Pages 1–10", "Pages 11–20", …
PREVIEW_CHARS = 160

_NUMBERED = re.compile(r"^(\d{1,2}(?:\.\d{1,2}){0,3})[.)]?\s+\S")
_WORDS = re.compile(
    r"^(?:(?:chapter|section|part|article|annex|appendix|schedule|title|book|"  # English
    r"chương|điều|mục|phần|phụ lục|"  # Vietnamese
    r"bab|pasal|bagian|lampiran)\b"  # Indonesian / Malay
    # Khmer (chapter, article, part, annex, paragraph) and Thai run into the next word: no word boundary to wait for
    r"|ជំពូក|មាត្រា|ផ្នែក|ឧបសម្ព័ន្ធ|កថាខណ្ឌ|บทที่|หมวด|มาตรา|ภาคผนวก|ส่วนที่)",
    re.IGNORECASE,
)


def _level(title: str) -> int:
    m = _NUMBERED.match(title)
    return min(4, m.group(1).count(".") + 1) if m else 1


def _heading_lines(text: str, most: int = 5) -> List[str]:
    """Lines on a page that read as headings: short, and numbered, a known heading word, or capitalised."""
    found: List[str] = []
    for raw in (text or "").splitlines():
        line = " ".join(raw.split())
        if not (3 <= len(line) <= 90) or line.endswith((",", ";")):
            continue
        letters = [c for c in line if c.isalpha()]
        caps = len(letters) >= 4 and all(c.isascii() for c in letters) and line.upper() == line
        if _NUMBERED.match(line) or _WORDS.match(line) or caps:
            found.append(line)
            if len(found) == most:
                break
    return found


def _preview(text: str, after: Optional[str] = None) -> str:
    body = text or ""
    if after and after in body:
        body = body.split(after, 1)[1]
    return " ".join(body.split())[:PREVIEW_CHARS]


def needs_outline(page_count: int, section_count: int) -> bool:
    return page_count >= OUTLINE_MIN_PAGES or section_count >= OUTLINE_MIN_SECTIONS


def build_outline(sections: Sequence[Any], page_count: int) -> List[Dict[str, Any]]:
    """Sections of the document in reading order: id, title, level, start_page, end_page (None without pages),
    heading (the reader's own heading, to find its passages again) and a short preview. ``sections`` are the
    reader's RawSections (text, page_number, heading)."""
    nodes: List[Dict[str, Any]] = []

    def add(title: str, page: Optional[int], heading: Optional[str], text: str) -> None:
        nodes.append({"title": title[:120], "level": _level(title), "start_page": page,
                      "heading": heading, "preview": _preview(text, title)})

    # 1. Headings the reader found (Word, Markdown, slides, transcripts); tables are not sections.
    last = None
    for s in sections:
        if s.heading and getattr(s, "content_type", None) != "table" and s.heading != last:
            add(s.heading, s.page_number, s.heading, s.text)
            last = s.heading
    # 2. PDF pages: heading-like lines.
    if len(nodes) < 3:
        nodes = []
        for s in sections:
            if s.page_number and getattr(s, "content_type", None) != "table":
                for line in _heading_lines(s.text):
                    add(line, s.page_number, None, s.text)
    # 3. Nothing that reads as a heading: blocks of pages.
    if len(nodes) < 3 and page_count:
        nodes = []
        texts = {s.page_number: s.text for s in sections if s.page_number}
        for first in range(1, page_count + 1, PAGES_PER_BLOCK):
            last_page = min(page_count, first + PAGES_PER_BLOCK - 1)
            add(f"Pages {first}–{last_page}", first, None, texts.get(first, ""))
    if len(nodes) > MAX_NODES:  # keep the top levels whole, then an even spread
        top = [n for n in nodes if n["level"] == 1]
        nodes = top[:MAX_NODES] if len(top) >= MAX_NODES // 2 else [nodes[int(i * len(nodes) / MAX_NODES)]
                                                                       for i in range(MAX_NODES)]
    # A section runs to the page where the next one starts, that page included: it holds this section's last lines.
    for i, n in enumerate(nodes):
        n["id"] = f"s{i + 1}"
        if not n["start_page"]:
            n["end_page"] = None
            continue
        nxt = next((m["start_page"] for m in nodes[i + 1:] if m["start_page"]), None)
        n["end_page"] = max(n["start_page"], nxt) if nxt else max(n["start_page"], page_count or 0)
    return nodes


def section_text(chunks: Sequence[Dict[str, Any]], node: Dict[str, Any], nodes: Sequence[Dict[str, Any]],
                 limit: int = 12_000, start: int = 0) -> Dict[str, Any]:
    """A section's text from the document's passages (``chunks``: content, chunk_index, metadata, in order), with
    [page N] marks for citing. Passages overlap a little; the repeated lines are dropped."""
    if node.get("start_page"):
        lo, hi = node["start_page"], node.get("end_page") or node["start_page"]
        picked = [c for c in chunks if lo <= int((c.get("metadata") or {}).get("page_number") or 0) <= hi]
    else:  # no pages (Word, Markdown): the passages under this heading, up to the next heading
        idx = list(nodes).index(node)
        nxt = nodes[idx + 1]["heading"] if idx + 1 < len(nodes) else None
        picked, inside = [], False
        for c in chunks:
            title = (c.get("metadata") or {}).get("section_title")
            if title == node.get("heading"):
                inside = True
            elif inside and nxt and title == nxt:
                break
            if inside:
                picked.append(c)
    parts: List[str] = []
    prev_lines: List[str] = []
    page = None
    for c in picked:
        lines = str(c.get("content") or "").split("\n")
        k = 0  # drop the overlap: the longest start of this passage that ended the previous one
        for n in range(min(len(lines), len(prev_lines)), 0, -1):
            if lines[:n] == prev_lines[-n:]:
                k = n
                break
        p = (c.get("metadata") or {}).get("page_number")
        if p and p != page:
            parts.append(f"[page {p}]")
            page = p
        parts.extend(lines[k:])
        prev_lines = lines
    text = "\n".join(parts)
    piece = text[start:start + limit]
    out: Dict[str, Any] = {"text": piece, "length": len(text)}
    if start + len(piece) < len(text):
        out["next_start"] = start + len(piece)
    return out
