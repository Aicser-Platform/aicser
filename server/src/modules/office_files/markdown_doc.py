"""Markdown ⇄ Docs (TipTap) content, so tools write and read documents in the words models use.

Writing: CommonMark plus pipe tables, ~~strikethrough~~ and task lists (``- [ ]`` / ``- [x]``)
become exactly the nodes the Docs editor renders (lib/docs/extensions.ts): headings, paragraphs,
bullet / numbered / task lists, quotes, code blocks, rules, tables and inline data-URL images,
with bold, italic, strikethrough, code and links. Links keep only http(s) and mailto (the editor
drops others); images keep only inline ``data:`` pictures (remote ones would track readers).

Reading: the same nodes back to Markdown, plus an outline of headings for section edits.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

from markdown_it import MarkdownIt

from src.modules.office_files.fields import removed, split_text, text_of, to_markdown

_SAFE_LINK = re.compile(r"^(https?:|mailto:)", re.I)
_DATA_IMAGE = re.compile(r"^data:image/(png|jpeg|gif|webp);base64,", re.I)
_TASK = re.compile(r"^\[( |x|X)\]\s+")

_md = MarkdownIt("commonmark", {"html": False}).enable("table").enable("strikethrough")

Node = Dict[str, Any]


# ── Markdown → TipTap ───────────────────────────────────────────────────────

def _inline(tokens: List[Any]) -> List[Node]:
    out: List[Node] = []
    marks: List[Dict[str, Any]] = []
    for tok in tokens or []:
        t = tok.type
        if t == "text":
            if tok.content:
                node: Node = {"type": "text", "text": tok.content}
                if marks:
                    node["marks"] = [dict(m) for m in marks]
                out.append(node)
        elif t == "code_inline":
            out.append({"type": "text", "text": tok.content, "marks": [*[dict(m) for m in marks], {"type": "code"}]})
        elif t in ("strong_open", "em_open", "s_open"):
            marks.append({"type": {"strong_open": "bold", "em_open": "italic", "s_open": "strike"}[t]})
        elif t in ("strong_close", "em_close", "s_close"):
            want = {"strong_close": "bold", "em_close": "italic", "s_close": "strike"}[t]
            for i in range(len(marks) - 1, -1, -1):
                if marks[i]["type"] == want:
                    marks.pop(i)
                    break
        elif t == "link_open":
            href = str(tok.attrGet("href") or "")
            marks.append({"type": "link", "attrs": {"href": href}} if _SAFE_LINK.match(href) else {"type": "_nolink"})
        elif t == "link_close":
            for i in range(len(marks) - 1, -1, -1):
                if marks[i]["type"] in ("link", "_nolink"):
                    marks.pop(i)
                    break
        elif t == "softbreak":
            out.append({"type": "text", "text": " "})
        elif t == "hardbreak":
            out.append({"type": "hardBreak"})
        elif t == "image":
            src = str(tok.attrGet("src") or "")
            if _DATA_IMAGE.match(src):  # block image nodes sit between paragraphs; keep as a marker
                out.append({"type": "_image", "attrs": {"src": src, "alt": tok.content or None}})
    for node in out:  # links refused above leave no mark behind
        if "marks" in node:
            node["marks"] = [m for m in node["marks"] if m["type"] != "_nolink"] or None
            if node["marks"] is None:
                del node["marks"]
    return [n for node in _merge_text(out) for n in (split_text(node) if node.get("type") == "text" else [node])]


def _merge_text(nodes: List[Node]) -> List[Node]:
    merged: List[Node] = []
    for node in nodes:
        if (merged and node.get("type") == "text" and merged[-1].get("type") == "text"
                and merged[-1].get("marks") == node.get("marks")):
            merged[-1] = {**merged[-1], "text": merged[-1]["text"] + node["text"]}
        else:
            merged.append(node)
    return merged


def _paragraphs_with_images(inline: List[Node]) -> List[Node]:
    """A paragraph's inline content, with block images split out as their own nodes."""
    blocks: List[Node] = []
    run: List[Node] = []
    for node in inline:
        if node.get("type") == "_image":
            if run:
                blocks.append({"type": "paragraph", "content": run})
                run = []
            blocks.append({"type": "image", "attrs": node["attrs"]})
        else:
            run.append(node)
    if run or not blocks:
        blocks.append({"type": "paragraph", "content": run} if run else {"type": "paragraph"})
    return blocks


def _blocks(tokens: List[Any], i: int, stop: Optional[str]) -> Tuple[List[Node], int]:
    nodes: List[Node] = []
    while i < len(tokens):
        tok = tokens[i]
        t = tok.type
        if stop and t == stop:
            return nodes, i + 1
        if t == "heading_open":
            level = int(tok.tag[1])
            inline = _inline(tokens[i + 1].children)
            node: Node = {"type": "heading", "attrs": {"level": min(max(level, 1), 6)}}
            if inline:
                node["content"] = [n for n in inline if n.get("type") != "_image"]
            nodes.append(node)
            i += 3
        elif t == "paragraph_open":
            nodes.extend(_paragraphs_with_images(_inline(tokens[i + 1].children)))
            i += 3
        elif t in ("bullet_list_open", "ordered_list_open"):
            items, i = _list_items(tokens, i + 1, "bullet_list_close" if t == "bullet_list_open" else "ordered_list_close")
            if t == "bullet_list_open" and items and all(it[0] is not None for it in items):
                nodes.append({"type": "taskList", "content": [
                    {"type": "taskItem", "attrs": {"checked": checked}, "content": content} for checked, content in items]})
            elif t == "bullet_list_open":
                nodes.append({"type": "bulletList", "content": [
                    {"type": "listItem", "content": content} for _c, content in items]})
            else:
                start = int(tok.attrGet("start") or 1)
                nodes.append({"type": "orderedList", "attrs": {"start": start}, "content": [
                    {"type": "listItem", "content": content} for _c, content in items]})
        elif t == "blockquote_open":
            inner, i = _blocks(tokens, i + 1, "blockquote_close")
            nodes.append({"type": "blockquote", "content": inner or [{"type": "paragraph"}]})
        elif t in ("fence", "code_block"):
            node = {"type": "codeBlock", "attrs": {"language": (tok.info or "").strip() or None}}
            text = tok.content.rstrip("\n")
            if text:
                node["content"] = [{"type": "text", "text": text}]
            nodes.append(node)
            i += 1
        elif t == "hr":
            nodes.append({"type": "horizontalRule"})
            i += 1
        elif t == "table_open":
            table, i = _table(tokens, i + 1)
            nodes.append(table)
        else:
            i += 1
    return nodes, i


def _list_items(tokens: List[Any], i: int, close: str) -> Tuple[List[Tuple[Optional[bool], List[Node]]], int]:
    items: List[Tuple[Optional[bool], List[Node]]] = []
    while i < len(tokens) and tokens[i].type != close:
        if tokens[i].type == "list_item_open":
            content, i = _blocks(tokens, i + 1, "list_item_close")
            checked: Optional[bool] = None
            first = content[0] if content else None
            if first and first.get("type") == "paragraph" and first.get("content"):
                lead = first["content"][0]
                if lead.get("type") == "text" and _TASK.match(lead["text"]):
                    checked = _TASK.match(lead["text"]).group(1).lower() == "x"
                    rest = _TASK.sub("", lead["text"], count=1)
                    first["content"] = ([{**lead, "text": rest}] if rest else []) + first["content"][1:]
                    if not first["content"]:
                        del first["content"]
            items.append((checked, content or [{"type": "paragraph"}]))
        else:
            i += 1
    return items, i + 1


def _table(tokens: List[Any], i: int) -> Tuple[Node, int]:
    rows: List[Node] = []
    while i < len(tokens) and tokens[i].type != "table_close":
        tok = tokens[i]
        if tok.type == "tr_open":
            cells: List[Node] = []
            i += 1
            while tokens[i].type != "tr_close":
                if tokens[i].type in ("th_open", "td_open"):
                    kind = "tableHeader" if tokens[i].type == "th_open" else "tableCell"
                    inline = [n for n in _inline(tokens[i + 1].children) if n.get("type") != "_image"]
                    cells.append({"type": kind, "attrs": {"colspan": 1, "rowspan": 1, "colwidth": None},
                                  "content": [{"type": "paragraph", "content": inline} if inline
                                              else {"type": "paragraph"}]})
                    i += 3
                else:
                    i += 1
            rows.append({"type": "tableRow", "content": cells})
        i += 1
    return {"type": "table", "content": rows}, i + 1


# A live Aicser chart in a document: a line of its own, `[[chart:<chart id>]]` or
# `[[chart:<chart id>|Caption]]`. It becomes a liveChart block that draws the saved chart with
# today's data (the chart's own access rules apply when someone opens the document).
_CHART_LINE = re.compile(r"^\[\[chart:([0-9A-Za-z-]{8,64})(?:\|([^\]\n]{0,200}))?\]\]$")


# Document structure the editor has beyond Markdown, one line each (Word's built-in styles):
# `[[title: text]]`, `[[subtitle: text]]`, `[[toc]]` / `[[toc:2]]` (contents to heading level 2),
# `[[pagebreak]]`.
_STYLE_LINE = re.compile(r"^\[\[(title|subtitle):\s*([^\]\n]{1,500})\]\]$")
_TOC_LINE = re.compile(r"^\[\[toc(?::([1-6]))?\]\]$")
_BREAK_LINE = re.compile(r"^\[\[pagebreak\]\]$")


def _chart_block(line: str) -> Optional[Node]:
    """A structure line as its block (chart, title/subtitle, contents, page break), or None."""
    text = line.strip()
    m = _CHART_LINE.match(text)
    if m:
        return {"type": "liveChart", "attrs": {"chartId": m.group(1), "caption": (m.group(2) or "").strip() or None}}
    m = _STYLE_LINE.match(text)
    if m:
        inline = _merge_text(_inline(_md.parseInline(m.group(2).strip())[0].children or []))
        return {"type": "paragraph", "attrs": {"blockStyle": m.group(1)},
                "content": [n for n in inline if n.get("type") != "_image"]}
    m = _TOC_LINE.match(text)
    if m:
        return {"type": "tableOfContents", "attrs": {"maxLevel": int(m.group(1) or 3)}}
    if _BREAK_LINE.match(text):
        return {"type": "pageBreak"}
    return None


def markdown_to_blocks(markdown: str) -> List[Node]:
    # Chart lines are split out first so Markdown never sees them as links or text.
    out: List[Node] = []
    chunk: List[str] = []

    def flush() -> None:
        if chunk:
            blocks, _ = _blocks(_md.parse("\n".join(chunk)), 0, None)
            out.extend(blocks)
            chunk.clear()

    in_code = False
    for line in (markdown or "").split("\n"):
        if line.strip().startswith("```"):
            in_code = not in_code
        chart = None if in_code else _chart_block(line)
        if chart:
            flush()
            out.append(chart)
        else:
            chunk.append(line)
    flush()
    return out


def markdown_to_doc(markdown: str) -> Node:
    return {"type": "doc", "content": markdown_to_blocks(markdown) or [{"type": "paragraph"}]}


# ── TipTap → Markdown ───────────────────────────────────────────────────────

def _escape(text: str) -> str:
    return re.sub(r"([\\`*_\[\]])", r"\\\1", text)


def inline_markdown(nodes: List[Node]) -> str:
    parts: List[str] = []
    for node in nodes or []:
        if node.get("type") == "hardBreak":
            parts.append("  \n")
            continue
        if node.get("type") == "smartField":
            parts.append(to_markdown(node.get("attrs") or {}))
            continue
        if node.get("type") != "text" or removed(node):
            continue
        text = node.get("text") or ""
        marks = {m.get("type"): m for m in node.get("marks") or []}
        if "code" in marks:
            piece = f"`{text}`"
        else:
            piece = _escape(text)
            if "bold" in marks:
                piece = f"**{piece}**"
            if "italic" in marks:
                piece = f"*{piece}*"
            if "strike" in marks:
                piece = f"~~{piece}~~"
        if "link" in marks:
            piece = f"[{piece}]({(marks['link'].get('attrs') or {}).get('href', '')})"
        parts.append(piece)
    return "".join(parts)


def node_text(node: Node) -> str:
    """Plain text of any node (for search, word counts and previews)."""
    if node.get("type") == "text":
        return "" if removed(node) else node.get("text") or ""
    if node.get("type") == "smartField":
        return text_of(node.get("attrs") or {})
    return " ".join(t for t in (node_text(c) for c in node.get("content") or []) if t)


def _block_md(node: Node, indent: str = "") -> List[str]:
    t = node.get("type")
    content = node.get("content") or []
    if t == "heading":
        level = int((node.get("attrs") or {}).get("level") or 1)
        return [f"{'#' * level} {inline_markdown(content)}"]
    if t == "paragraph":
        style = (node.get("attrs") or {}).get("blockStyle")
        if style in ("title", "subtitle") and not indent:
            return [f"[[{style}: {inline_markdown(content)}]]"]
        return [indent + inline_markdown(content)]
    if t in ("bulletList", "orderedList", "taskList"):
        lines: List[str] = []
        start = int((node.get("attrs") or {}).get("start") or 1)
        for n, item in enumerate(content):
            if t == "bulletList":
                bullet = "- "
            elif t == "orderedList":
                bullet = f"{start + n}. "
            else:
                bullet = f"- [{'x' if (item.get('attrs') or {}).get('checked') else ' '}] "
            sub = [ln for child in item.get("content") or [] for ln in _block_md(child, indent + "  ")]
            first = sub[0].strip() if sub else ""
            lines.append(f"{indent}{bullet}{first}")
            lines.extend(sub[1:])
        return lines
    if t == "blockquote":
        inner = [ln for child in content for ln in _block_md(child)]
        return [f"> {ln}" if ln else ">" for ln in inner]
    if t == "codeBlock":
        lang = (node.get("attrs") or {}).get("language") or ""
        return [f"```{lang}", node_text(node), "```"]
    if t == "horizontalRule":
        return ["---"]
    if t == "tableOfContents":
        return [f"[[toc:{(node.get('attrs') or {}).get('maxLevel') or 3}]]"]
    if t == "pageBreak":
        return ["[[pagebreak]]"]
    if t == "liveChart":
        attrs = node.get("attrs") or {}
        caption = attrs.get("caption")
        return [f"[[chart:{attrs.get('chartId', '')}{'|' + caption if caption else ''}]]"]
    if t == "image":
        attrs = node.get("attrs") or {}
        return [f"![{attrs.get('alt') or ''}]({attrs.get('src', '')[:60]}…)"]
    if t == "table":
        rows = [[inline_markdown((cell.get("content") or [{}])[0].get("content") or []).replace("|", "\\|")
                 for cell in row.get("content") or []] for row in content]
        if not rows:
            return []
        width = max(len(r) for r in rows)
        rows = [r + [""] * (width - len(r)) for r in rows]
        return ["| " + " | ".join(rows[0]) + " |", "|" + "---|" * width] + ["| " + " | ".join(r) + " |" for r in rows[1:]]
    return [indent + node_text(node)] if node_text(node) else []


def doc_to_markdown(doc: Node) -> str:
    blocks = []
    for node in (doc or {}).get("content") or []:
        lines = _block_md(node)
        if lines:
            blocks.append("\n".join(lines))
    return "\n\n".join(blocks).strip()


def outline(doc: Node) -> List[Dict[str, Any]]:
    """Headings in order: their level, text and block index (where section edits anchor)."""
    out = []
    for index, node in enumerate((doc or {}).get("content") or []):
        if node.get("type") == "heading":
            out.append({"index": index, "level": int((node.get("attrs") or {}).get("level") or 1),
                        "text": node_text(node)})
    return out


def count_words(doc: Node) -> int:
    """Words as the editor counts them: whitespace-separated runs with a letter or digit."""
    text = node_text(doc)
    return len([w for w in re.split(r"\s+", text) if re.search(r"[^\W_]", w)])
