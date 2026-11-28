"""Slides built from a plain description — layout, title, bullets, notes — on the editor's own model.

The placeholder boxes mirror client/src/lib/slides/model.ts (layoutElements) exactly, so a slide
made here looks and edits the same as one added in the browser, and exports to .pptx the same.
Body text is one line per bullet (the editor's body boxes show bullets).
"""

from __future__ import annotations

import re
import uuid
from typing import Any, Dict, List, Optional

LAYOUTS = ("title", "title-content", "section", "two-content", "title-only", "blank")
# Theme ids the editor knows (lib/slides/model.ts THEMES); anything else falls back to "office".
THEMES = ("office", "midnight", "ocean", "paper", "forest", "angkor")
# The organization's own look (Settings › Branding), saved into the file as body.brand.
BRAND_THEME = "brand"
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
        return [title(60, 30, 840, 96, 34, valign="middle"), body(60, 130, 840, 370)]
    if layout == "section":
        return [title(80, 190, 800, 110, 40, valign="bottom"), subtitle(80, 305, 800, 60, "left")]
    if layout == "two-content":
        return [title(60, 30, 840, 96, 34, valign="middle"), body(60, 130, 410, 370), body(490, 130, 410, 370)]
    if layout == "title-only":
        return [title(60, 30, 840, 96, 34, valign="middle")]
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
    for el in elements:
        fit_text(el)
    return {"id": _id(), "layout": layout, "background": None, "elements": elements,
            "notes": str(spec.get("notes") or "").strip()[:10000]}


MAX_BULLETS = 5
# Smallest sizes a room can still read: titles, then body text.
_MIN_PT = {"title": 26, "subtitle": 18, "body": 18}


def lines_needed(text: str, width: float, size: float) -> int:
    per_line = max(1, int(width / (size * 0.52)))  # average glyph is about half the point size
    return sum(max(1, -(-len(line) // per_line)) for line in text.split("\n"))


_PAD = 8  # the editor's text box inset, each side


def fits(text: str, w: float, h: float, size: float) -> bool:
    """Inside the box as drawn: its padding taken off and the last line's descenders (g, y, p) included."""
    return lines_needed(text, w - 2 * _PAD, size) * size * 1.25 + size * 0.1 <= h - 2 * _PAD


def fit_text(el: Element) -> Element:
    """Shrink a placeholder's text until it fits its box, never below a size a room can read (then the
    review says to shorten or split instead)."""
    text = str(el.get("text") or "")
    floor = _MIN_PT.get(str(el.get("placeholder") or ""))
    w, h = float(el.get("w") or 0), float(el.get("h") or 0)
    if not text.strip() or floor is None or w <= 0 or h <= 0:
        return el
    style = dict(el.get("style") or {})
    size = float(style.get("fontSize") or 18)
    while size > floor and not fits(text, w, h, size):
        size -= 2
    if size != style.get("fontSize"):
        el["style"] = {**style, "fontSize": max(size, floor)}
    return el


def split_long(spec: Dict[str, Any]) -> List[Dict[str, Any]]:
    """One idea per slide: a slide asked for with more than five bullets becomes as many slides as it needs,
    each titled as the same topic continued, each keeping the speaker notes."""
    if not isinstance(spec, dict) or spec.get("right_bullets"):
        return [spec]
    raw = spec.get("bullets")
    items = [ln for ln in (_lines(raw).split("\n") if raw else []) if ln.strip()]
    if len(items) <= MAX_BULLETS:
        return [spec]
    parts = -(-len(items) // MAX_BULLETS)
    size = -(-len(items) // parts)  # even parts: 7 → 4 + 3, not 5 + 2
    title = str(spec.get("title") or "").strip()
    out = []
    for i in range(parts):
        chunk = items[i * size:(i + 1) * size]
        if not chunk:
            break
        out.append({**spec, "bullets": chunk,
                    "title": title if i == 0 or not title else f"{title} ({i + 1}/{parts})"})
    if title and len(out) > 1:
        out[0]["title"] = f"{title} (1/{len(out)})"
    return out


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
    for el in out["elements"]:
        if el.get("placeholder") in _MIN_PT and any(k in spec for k in ("title", "subtitle", "bullets", "right_bullets")):
            fit_text(el)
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
        item = {"number": n, "layout": slide.get("layout"), **{k: v for k, v in texts.items() if v or k in ("title", "bullets")},
                "notes": slide.get("notes") or "", "elements": element_outline(slide)}
        if slide.get("background"):
            item["background"] = slide["background"]
        out.append(item)
    return out


def new_presentation(slides: List[Dict[str, Any]], theme_id: Optional[str] = None) -> Dict[str, Any]:
    specs = [part for s in (slides or []) if isinstance(s, dict) for part in split_long(s)]
    built = [build_slide(s) for s in specs[:MAX_SLIDES]]
    theme = theme_id if theme_id in THEMES else "office"
    return {"themeId": theme, "slides": built or [build_slide({"layout": "title"})]}


# ── Elements: text boxes, shapes and pictures placed anywhere (the editor's ElementSchema) ──────────

SLIDE_W, SLIDE_H = 960, 540
SHAPES = ("rect", "roundRect", "ellipse", "triangle", "rtTriangle", "diamond", "parallelogram", "trapezoid",
          "pentagon", "hexagon", "octagon", "plus", "heart", "can", "rightArrow", "leftArrow", "upArrow",
          "downArrow", "leftRightArrow", "chevron", "homePlate", "flowChartProcess", "flowChartDecision",
          "flowChartTerminator", "flowChartDocument", "flowChartInputOutput", "flowChartMagneticDisk", "star5",
          "star6", "wedgeRectCallout", "wedgeRoundRectCallout", "line")
ANIMATIONS = ("appear", "fade", "flyIn", "zoom", "wipe")
TRANSITIONS = ("none", "fade", "push", "wipe", "zoom", "cover")
_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
_DATA_IMAGE = re.compile(r"^data:image/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$")
MAX_IMAGE_CHARS = 2_000_000


def _color(v: Any) -> Optional[str]:
    return v if isinstance(v, str) and _HEX.match(v) else None


def _num(v: Any, lo: float, hi: float, default: float) -> float:
    try:
        return max(lo, min(hi, float(v)))
    except (TypeError, ValueError):
        return default


def _clean_style(raw: Any, base: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    out = dict(base or _style())
    if "fontSize" in raw or "font_size" in raw:
        out["fontSize"] = _num(raw.get("fontSize", raw.get("font_size")), 4, 400, out.get("fontSize", 18))
    for key in ("bold", "italic", "underline", "bullets"):
        if key in raw:
            out[key] = bool(raw[key])
    if raw.get("align") in ("left", "center", "right"):
        out["align"] = raw["align"]
    if raw.get("valign") in ("top", "middle", "bottom"):
        out["valign"] = raw["valign"]
    if "color" in raw:
        c = _color(raw.get("color"))
        if c:
            out["color"] = c
        else:
            out.pop("color", None)
    font = raw.get("fontFamily", raw.get("font"))
    if isinstance(font, str) and font.strip():
        out["fontFamily"] = font.strip()[:64]
    return out


def clean_element(spec: Dict[str, Any], base: Optional[Element] = None) -> Element:
    """An element from the agent's description, checked against what the editor accepts. With ``base``,
    only the fields given change (the rest are kept)."""
    if not isinstance(spec, dict):
        raise ValueError("An element is an object.")
    el: Element = dict(base) if base else {"id": _id(), "kind": "text", "x": 80, "y": 80, "w": 400, "h": 80,
                                           "rotation": 0, "fill": None, "stroke": None, "strokeWidth": 0, "text": "",
                                           "style": _style()}
    if not base:
        kind = spec.get("kind") or ("image" if spec.get("src") else "shape" if spec.get("shape") else "text")
        if kind not in ("text", "shape", "image"):
            raise ValueError("kind is text, shape or image.")
        el["kind"] = kind
    for key, lo, hi in (("x", -SLIDE_W, 2 * SLIDE_W), ("y", -SLIDE_H, 2 * SLIDE_H), ("w", 1, 2 * SLIDE_W),
                        ("h", 0, 2 * SLIDE_H), ("rotation", -360, 360)):
        if key in spec:
            el[key] = round(_num(spec[key], lo, hi, el.get(key, 0)), 1)
    if el["kind"] == "shape":
        if "shape" in spec or not base:
            el["shape"] = spec.get("shape") if spec.get("shape") in SHAPES else el.get("shape", "rect")
    for key in ("fill", "stroke", "gradient"):
        if key in spec:
            el[key] = _color(spec[key])
    if "strokeWidth" in spec or "stroke_width" in spec:
        el["strokeWidth"] = _num(spec.get("strokeWidth", spec.get("stroke_width")), 0, 50, 0)
    if "gradientAngle" in spec:
        el["gradientAngle"] = int(_num(spec["gradientAngle"], 0, 359, 90))
    if spec.get("dash") in ("solid", "dash", "dot"):
        el["dash"] = spec["dash"]
    if "shadow" in spec:
        el["shadow"] = bool(spec["shadow"])
    if "opacity" in spec:
        el["opacity"] = _num(spec["opacity"], 0, 1, 1)
    if "text" in spec:
        el["text"] = _lines(spec["text"])[:5000]
    if "style" in spec or not base:
        el["style"] = _clean_style(spec.get("style"), el.get("style"))
    if el["kind"] == "image" and ("src" in spec or not base):
        src = str(spec.get("src") or "")
        if not _DATA_IMAGE.match(src) or len(src) > MAX_IMAGE_CHARS:
            raise ValueError("A picture needs src as a data:image (png, jpeg, gif or webp) under 1.5 MB.")
        el["src"] = src
    if "animation" in spec:
        a = spec.get("animation")
        if isinstance(a, dict) and a.get("effect") in ANIMATIONS:
            el["animation"] = {"effect": a["effect"],
                               "start": a.get("start") if a.get("start") in ("click", "after", "with") else "click",
                               "order": int(_num(a.get("order"), 0, 999, 0)),
                               "durationMs": int(_num(a.get("durationMs"), 100, 5000, 500)),
                               "byParagraph": bool(a.get("byParagraph"))}
        else:
            el["animation"] = None
    return el


def element_outline(slide: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Every element of a slide with its id and box, so an edit can address and place things."""
    out = []
    for el in slide.get("elements") or []:
        item = {"id": el.get("id"), "kind": el.get("kind"), "box": [el.get("x"), el.get("y"), el.get("w"), el.get("h")]}
        if el.get("placeholder"):
            item["placeholder"] = el["placeholder"]
        if el.get("shape"):
            item["shape"] = el["shape"]
        if el.get("fill"):
            item["fill"] = el["fill"]
        text = str(el.get("text") or "")
        if text and el.get("placeholder") not in ("title", "subtitle", "body"):
            item["text"] = text[:160]  # placeholders' text is already in the outline: not twice
        out.append(item)
    return out
