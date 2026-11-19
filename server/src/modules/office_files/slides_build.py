"""Slides built from a plain description — layout, title, bullets, notes — on the editor's own model.

The placeholder boxes mirror client/src/lib/slides/model.ts (layoutElements) exactly, so a slide
made here looks and edits the same as one added in the browser, and exports to .pptx the same.
Body text is one line per bullet (the editor's body boxes show bullets).
"""

from __future__ import annotations

import uuid
from typing import Any, Dict, List, Optional

LAYOUTS = ("title", "title-content", "section", "two-content", "title-only", "blank")
# Theme ids the editor knows (lib/slides/model.ts THEMES); anything else falls back to "office".
THEMES = ("office", "midnight", "ocean", "paper", "forest", "angkor")
MAX_SLIDES = 200

Element = Dict[str, Any]


def _id() -> str:
    return str(uuid.uuid4())


def _style(**patch: Any) -> Dict[str, Any]:
    base = {"fontSize": 18, "bold": False, "italic": False, "underline": False, "align": "left",
            "valign": "top", "bullets": False}
    return {**base, **patch}


def _text(x: float, y: float, w: float, h: float, placeholder: str, style: Dict[str, Any], text: str = "") -> Element:
    return {"id": _id(), "kind": "text", "x": x, "y": y, "w": w, "h": h, "rotation": 0, "placeholder": placeholder,
            "fill": None, "stroke": None, "strokeWidth": 0, "text": text, "style": style}


def layout_elements(layout: str) -> List[Element]:
    def title(x, y, w, h, size, **extra):
        return _text(x, y, w, h, "title", _style(fontSize=size, bold=True, **extra))

    def body(x, y, w, h):
        return _text(x, y, w, h, "body", _style(fontSize=20, bullets=True))

    def subtitle(x, y, w, h, align):
        return _text(x, y, w, h, "subtitle", _style(fontSize=22, align=align))

    if layout == "title":
        return [title(80, 150, 800, 130, 44, align="center", valign="bottom"), subtitle(80, 295, 800, 80, "center")]
    if layout == "title-content":
        return [title(60, 30, 840, 80, 34, valign="middle"), body(60, 130, 840, 370)]
    if layout == "section":
        return [title(80, 190, 800, 110, 40, valign="bottom"), subtitle(80, 305, 800, 60, "left")]
    if layout == "two-content":
        return [title(60, 30, 840, 80, 34, valign="middle"), body(60, 130, 410, 370), body(490, 130, 410, 370)]
    if layout == "title-only":
        return [title(60, 30, 840, 80, 34, valign="middle")]
    return []


def _lines(value: Any) -> str:
    if isinstance(value, (list, tuple)):
        return "\n".join(str(v).strip() for v in value if str(v).strip())
    return str(value or "").strip()


def build_slide(spec: Dict[str, Any]) -> Dict[str, Any]:
    """A slide from {layout, title, subtitle, bullets, right_bullets, notes}; the layout defaults from
    what is given (bullets → title and content; two lists → two content; only a title → title only)."""
    layout = str(spec.get("layout") or "").strip()
    if layout not in LAYOUTS:
        if spec.get("right_bullets"):
            layout = "two-content"
        elif spec.get("bullets"):
            layout = "title-content"
        elif spec.get("subtitle"):
            layout = "title"
        else:
            layout = "title-only"
    elements = layout_elements(layout)
    bodies = [e for e in elements if e["placeholder"] == "body"]
    for el in elements:
        if el["placeholder"] == "title":
            el["text"] = str(spec.get("title") or "").strip()[:500]
        elif el["placeholder"] == "subtitle":
            el["text"] = str(spec.get("subtitle") or "").strip()[:1000]
    if bodies:
        bodies[0]["text"] = _lines(spec.get("bullets"))[:5000]
    if len(bodies) > 1:
        bodies[1]["text"] = _lines(spec.get("right_bullets"))[:5000]
    return {"id": _id(), "layout": layout, "background": None, "elements": elements,
            "notes": str(spec.get("notes") or "").strip()[:10000]}


def apply_to_slide(slide: Dict[str, Any], spec: Dict[str, Any]) -> Dict[str, Any]:
    """Change only what ``spec`` names: its title, subtitle, bullets, right_bullets or notes."""
    out = {**slide, "elements": [dict(e) for e in slide.get("elements") or []]}
    bodies = [e for e in out["elements"] if e.get("placeholder") == "body"]
    for el in out["elements"]:
        if el.get("placeholder") == "title" and "title" in spec:
            el["text"] = str(spec.get("title") or "").strip()[:500]
        elif el.get("placeholder") == "subtitle" and "subtitle" in spec:
            el["text"] = str(spec.get("subtitle") or "").strip()[:1000]
    if "bullets" in spec and bodies:
        bodies[0]["text"] = _lines(spec["bullets"])[:5000]
    if "right_bullets" in spec and len(bodies) > 1:
        bodies[1]["text"] = _lines(spec["right_bullets"])[:5000]
    if "notes" in spec:
        out["notes"] = str(spec.get("notes") or "").strip()[:10000]
    return out


def outline(body: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Each slide as text: its number, layout, title, subtitle, bullets and notes."""
    out = []
    for n, slide in enumerate((body or {}).get("slides") or [], start=1):
        texts = {"title": "", "subtitle": "", "bullets": [], "right_bullets": [], "other_text": []}
        bodies = 0
        for el in slide.get("elements") or []:
            text = str(el.get("text") or "")
            ph = el.get("placeholder")
            if ph in ("title", "subtitle"):
                texts[ph] = text
            elif ph == "body":
                key = "bullets" if bodies == 0 else "right_bullets"
                texts[key] = [ln for ln in text.split("\n") if ln.strip()]
                bodies += 1
            elif text.strip():
                texts["other_text"].append(text)
        out.append({"number": n, "layout": slide.get("layout"), **texts, "notes": slide.get("notes") or ""})
    return out


def new_presentation(slides: List[Dict[str, Any]], theme_id: Optional[str] = None) -> Dict[str, Any]:
    built = [build_slide(s) for s in (slides or [])[:MAX_SLIDES] if isinstance(s, dict)]
    theme = theme_id if theme_id in THEMES else "office"
    return {"themeId": theme, "slides": built or [build_slide({"layout": "title"})]}
