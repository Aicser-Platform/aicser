"""Fields inside a document's text: a person, a date, a named value used in several places, a place to sign.

The editor keeps each as an inline ``smartField`` node: {kind, id, label, value, mark, email}. Marks people apply are not
in the body (that would change what was signed); a signature names the field it belongs to, and is shown there.
"""

from __future__ import annotations

import re
from typing import Any, Dict, Iterator, List, Optional

KINDS = ("person", "date", "variable", "signature")
FIELD_ID = re.compile(r"^[A-Za-z0-9-]{6,64}$")
# How a field is written for Aicser and AI apps, inside a line of Markdown.
TOKEN = re.compile(r"\[\[(person|date|variable|signature):([^\]|\n]{1,200})(?:\|([^\]|\n]{0,500}))?(?:\|(sign|stamp|thumb))?\]\]")


def walk(node: Any) -> Iterator[Dict[str, Any]]:
    if isinstance(node, list):
        for child in node:
            yield from walk(child)
    elif isinstance(node, dict):
        yield node
        yield from walk(node.get("content") or [])


def undecided(node: Any) -> bool:
    """Whether there are suggestions nobody has accepted or rejected."""
    content = node.get("content") if isinstance(node, dict) and "type" not in node else node
    return any(m.get("type") in ("insertion", "deletion", "modification") for n in walk(content) for m in n.get("marks") or [])


def removed(node: Dict[str, Any]) -> bool:
    """Text someone suggests removing: not part of what the document says."""
    return any(m.get("type") == "deletion" for m in node.get("marks") or [])


def text_of(attrs: Dict[str, Any]) -> str:
    """What a field says, for plain text."""
    kind = attrs.get("kind")
    if kind == "signature":
        return f"[{attrs.get('label') or 'Signature'}]"
    if kind == "person":
        return f"@{attrs.get('label') or ''}"
    return str(attrs.get("value") or attrs.get("label") or "")


def signature_fields(body: Any) -> List[Dict[str, Any]]:
    """The places to sign, in reading order."""
    content = body.get("content") if isinstance(body, dict) else body
    out = []
    for node in walk(content):
        attrs = node.get("attrs") or {}
        if node.get("type") == "smartField" and attrs.get("kind") == "signature" and FIELD_ID.match(str(attrs.get("id") or "")):
            out.append({"id": str(attrs["id"]), "mark": attrs.get("mark") if attrs.get("mark") in ("sign", "stamp", "thumb") else "sign",
                        "label": str(attrs.get("label") or ""), "email": str(attrs.get("email") or "").lower()})
    return out


def accept_field(body: Any, field_id: Optional[str], mark: str) -> Optional[str]:
    """The field a mark goes in, or None for a mark on the document as a whole."""
    if not field_id:
        return None
    field = next((f for f in signature_fields(body) if f["id"] == field_id), None)
    if field is None:
        raise ValueError("That place to sign isn't in the document any more. Reload and try again.")
    if field["mark"] != mark:
        raise ValueError("That place asks for a different mark.")
    return field_id


def to_markdown(attrs: Dict[str, Any]) -> str:
    kind, label, value = attrs.get("kind"), str(attrs.get("label") or ""), str(attrs.get("value") or "")
    safe = lambda s: re.sub(r"[\]|\[\n]", " ", s)  # noqa: E731
    if kind == "person":
        return f"[[person:{safe(value or 'someone')}|{safe(label)}]]"
    if kind == "date":
        return f"[[date:{safe(value)}]]"
    if kind == "variable":
        return f"[[variable:{safe(label)}|{safe(value)}]]"
    if kind == "signature":
        return f"[[signature:{safe(str(attrs.get('id') or ''))}|{safe(label)}|{attrs.get('mark') or 'sign'}]]"
    return ""


def split_text(node: Dict[str, Any]) -> List[Dict[str, Any]]:
    """A text node with fields written in it, as text and field nodes."""
    text = str(node.get("text") or "")
    if "[[" not in text or any(m.get("type") == "code" for m in node.get("marks") or []):
        return [node]
    out: List[Dict[str, Any]] = []
    at = 0
    for m in TOKEN.finditer(text):
        kind, first, second, mark = m.group(1), m.group(2).strip(), (m.group(3) or "").strip(), m.group(4)
        attrs: Dict[str, Any] = {"kind": kind, "id": None, "label": "", "value": "", "mark": None, "email": None}
        if kind == "person":
            attrs.update(value=first, label=second or first)
        elif kind == "date":
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", first):
                continue
            attrs.update(value=first)
        elif kind == "variable":
            attrs.update(label=first, value=second)
        else:
            if not FIELD_ID.match(first):
                continue
            attrs.update(id=first, label=second, mark=mark or "sign")
        if m.start() > at:
            out.append({**node, "text": text[at:m.start()]})
        out.append({"type": "smartField", "attrs": attrs})
        at = m.end()
    if at < len(text):
        out.append({**node, "text": text[at:]})
    return out or [node]


def for_guest(body: Dict[str, Any]) -> Dict[str, Any]:
    """The document as an invited guest reads it: without other people's addresses or ids."""
    import copy

    out = copy.deepcopy(body)
    for node in walk(out.get("content") if isinstance(out, dict) else None):
        attrs = node.get("attrs")
        if node.get("type") == "smartField" and isinstance(attrs, dict):
            attrs["email"] = None
            if attrs.get("kind") == "person":
                attrs["value"] = ""
    return out
