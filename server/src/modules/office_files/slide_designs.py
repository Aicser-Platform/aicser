"""Slide designs: content in, a laid-out slide out — the one place slides get their layout.

A person or the Agent says what a slide holds ("three numbers with labels", "five steps", "a 2×2 of effort and
impact"); the design places every box on a 12-column grid inside the 960 × 540 frame, sizes the type to fit, and
colours it from the deck's theme (built-in or the organization's brand). Nobody types coordinates, so slides come
out aligned, consistent and readable, and stay fully editable afterwards (each design is ordinary text boxes,
shapes, pictures, tables and connectors). The editor's "New slide › Designs" and the Agent both build slides here.

Every design keeps a title placeholder (so outlines, reviews and the slide list read the same), honours a
``source`` line, and keeps the speaker notes. Pictures come in as data: images (stock photos, generated images and
icons are resolved before building; see ``picture_sources``). Icons are a bundled set of Lucide icons (ISC licence,
``slide_icons.json``) drawn as SVG in the theme's colour.
"""

from __future__ import annotations

import base64
import difflib
import json
import math
import re
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from src.modules.office_files.slides_build import fits, text_height

W, H = 960, 540
M = 48                      # outer margin
GAP = 24                    # gutter between cards
TITLE_Y, TITLE_H = 22, 88   # room for a two-line headline
CT, CB = 134, 492           # content top and bottom (the footer band stays free)
CH = CB - CT
SOURCE_Y = 500

Element = Dict[str, Any]

# Mirrors client/src/lib/slides/model.ts THEMES (document colours, saved in the file).
THEMES: Dict[str, Dict[str, str]] = {
    "office": {"background": "#ffffff", "title": "#1f2937", "text": "#374151", "accent": "#1971c2",
               "headingFont": "Calibri", "bodyFont": "Calibri"},
    "midnight": {"background": "#111827", "title": "#ffffff", "text": "#d1d5db", "accent": "#f5c400",
                 "headingFont": "Inter", "bodyFont": "Inter"},
    "ocean": {"background": "#0c4a6e", "title": "#ffffff", "text": "#e0f2fe", "accent": "#38bdf8",
              "headingFont": "Roboto", "bodyFont": "Roboto"},
    "paper": {"background": "#fdf6e3", "title": "#7c2d12", "text": "#44403c", "accent": "#c2410c",
              "headingFont": "Merriweather", "bodyFont": "Georgia"},
    "forest": {"background": "#ecfdf5", "title": "#065f46", "text": "#1f2937", "accent": "#059669",
               "headingFont": "Roboto", "bodyFont": "Roboto"},
    "angkor": {"background": "#3b0764", "title": "#fbbf24", "text": "#f5f3ff", "accent": "#fbbf24",
               "headingFont": "Moul", "bodyFont": "Kantumruy Pro"},
}


# ── colour ──────────────────────────────────────────────────────────────────

def _rgb(hex_: str) -> Tuple[int, int, int]:
    h = hex_.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def _hex(rgb: Tuple[float, float, float]) -> str:
    return "#" + "".join(f"{max(0, min(255, round(c))):02x}" for c in rgb)


def mix(a: str, b: str, t: float) -> str:
    """``a`` moved ``t`` of the way to ``b``."""
    ra, rb = _rgb(a), _rgb(b)
    return _hex(tuple(x + (y - x) * t for x, y in zip(ra, rb)))


def luminance(c: str) -> float:
    def ch(v: int) -> float:
        s = v / 255
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4
    r, g, b = _rgb(c)
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)


def contrast(a: str, b: str) -> float:
    la, lb = sorted((luminance(a), luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


class Palette:
    """The deck's colours and the shades a designer derives from them."""

    def __init__(self, theme: Dict[str, str]):
        self.bg, self.title, self.text, self.accent = theme["background"], theme["title"], theme["text"], theme["accent"]
        self.heading_font, self.body_font = theme.get("headingFont"), theme.get("bodyFont")
        self.dark = luminance(self.bg) < 0.25
        self.muted = mix(self.text, self.bg, 0.3)
        self.line = mix(self.text, self.bg, 0.78)
        # Cards: a light tint of the accent on light slides; a neutral lift on dark ones (accent into navy goes muddy).
        self.surface = mix(self.accent, self.bg, 0.9) if not self.dark else mix(self.text, self.bg, 0.86)
        self.surface2 = mix(self.text, self.bg, 0.94 if not self.dark else 0.88)
        self.on_accent = "#ffffff" if contrast("#ffffff", self.accent) >= contrast("#111827", self.accent) else "#111827"
        # Accent text on the background must stay readable (yellow on white is not): fall back to the title colour.
        self.accent_text = self.accent if contrast(self.accent, self.bg) >= 3 else self.title

    def shade(self, i: int, n: int) -> str:
        """Steps from the accent towards the background, for ordered things (funnel stages, process steps)."""
        return mix(self.accent, self.text if self.dark else self.bg, 0.5 * i / max(1, n - 1))


def palette_for(body: Optional[Dict[str, Any]] = None, theme_id: Optional[str] = None) -> Palette:
    body = body or {}
    brand = body.get("brand") if body.get("themeId") == "brand" else None
    if isinstance(brand, dict) and all(isinstance(brand.get(k), str) for k in ("background", "title", "text", "accent")):
        return Palette(brand)
    return Palette(THEMES.get(theme_id or body.get("themeId") or "office", THEMES["office"]))


# ── elements ────────────────────────────────────────────────────────────────

def _id() -> str:
    return str(uuid.uuid4())


def _style(size: float, color: Optional[str] = None, **kw: Any) -> Dict[str, Any]:
    s = {"fontSize": size, "bold": False, "italic": False, "underline": False, "align": "left", "valign": "top",
         "bullets": False}
    if color:
        s["color"] = color
    s.update({k: v for k, v in kw.items() if v is not None})
    return s


def _base(kind: str, x: float, y: float, w: float, h: float) -> Element:
    return {"id": _id(), "kind": kind, "x": round(x, 1), "y": round(y, 1), "w": round(max(1, w), 1),
            "h": round(max(0, h), 1), "rotation": 0, "fill": None, "stroke": None, "strokeWidth": 0, "text": "",
            "style": _style(18)}


def text(x: float, y: float, w: float, h: float, value: str, size: float, color: Optional[str] = None, *,
         floor: Optional[float] = None, placeholder: Optional[str] = None, **style: Any) -> Element:
    el = _base("text", x, y, w, h)
    el["text"] = str(value or "").strip()
    el["style"] = _style(size, color, **style)
    el["_size"] = size
    if placeholder:
        el["placeholder"] = placeholder
    return fit(_one_line(el), floor if floor is not None else max(11, size * 0.7))


def _one_line(el: Element) -> Element:
    """A label that fits on one line keeps its size: the box grows to a line's height (where the text sits stays put,
    by its vertical alignment) instead of the type shrinking to squeeze into a short box."""
    st, value = el["style"], el["text"]
    size, bold = float(st.get("fontSize") or 18), bool(st.get("bold"))
    need = text_height(value, el["w"], size, bold, bool(st.get("bullets")))
    if not value or need > text_height("x", el["w"], size, bold) or need <= el["h"]:
        return el  # empty, more than one line, or already fits
    grow = need - el["h"]
    shift = {"top": 0, "bottom": grow}.get(st.get("valign") or "top", grow / 2)
    el["y"] = round(max(0, el["y"] - shift), 1)
    el["h"] = round(min(need, H - el["y"]), 1)
    return el


def shape(kind: str, x: float, y: float, w: float, h: float, fill: Optional[str], *, value: str = "",
          size: float = 16, color: Optional[str] = None, stroke: Optional[str] = None, stroke_width: float = 0,
          **style: Any) -> Element:
    el = _base("shape", x, y, w, h)
    el.update(shape=kind, fill=fill, stroke=stroke, strokeWidth=stroke_width, text=str(value or "").strip())
    el["style"] = _style(size, color, align=style.pop("align", "center"), valign=style.pop("valign", "middle"), **style)
    el["_size"] = size
    return fit(el, max(10, size * 0.7)) if el["text"] else el


def picture(src: str, x: float, y: float, w: float, h: float, *, fit_mode: str = "cover", **extra: Any) -> Element:
    el = _base("image", x, y, w, h)
    el.update(src=src, pictureFit=fit_mode, **extra)
    return el


def connector(a: Element, b: Element, a_side: str, b_side: str, color: str, *, arrow: bool = True,
              routing: str = "elbow") -> Element:
    el = _base("connector", 0, 0, 1, 0)
    el.update(start={"id": a["id"], "side": a_side, "x": 0, "y": 0}, end={"id": b["id"], "side": b_side, "x": 0, "y": 0},
              routing=routing, arrowStart=False, arrowEnd=arrow, stroke=color, strokeWidth=2)
    return el


def table(x: float, y: float, w: float, h: float, rows: List[List[str]], size: float = 15) -> Element:
    el = _base("table", x, y, w, h)
    el.update(text="\n".join("\t".join(str(c).replace("\t", " ").replace("\n", " ") for c in r) for r in rows),
              header=True)
    el["style"] = _style(size)
    return el


# ── text fit (one measure for every slide: slides_build.fits) ──────────────

def fit(el: Element, floor: float) -> Element:
    """Shrink the type until the text fits its box, never below ``floor`` (then the review asks for less text)."""
    value = str(el.get("text") or "")
    if not value.strip():
        return el
    style = dict(el["style"])
    size = float(style.get("fontSize") or 18)
    w, h = float(el["w"]), float(el["h"])
    if el.get("kind") == "shape" and el.get("shape") in ("chevron", "homePlate"):
        w *= 0.6
    bold, bullets = bool(style.get("bold")), bool(style.get("bullets"))
    while size > floor and not fits(value, w, h, size, bold, bullets):
        size -= 1
    style["fontSize"] = max(size, floor)
    el["style"] = style
    return el


# ── icons ───────────────────────────────────────────────────────────────────

_ICON_FILE = Path(__file__).with_name("slide_icons.json")


@lru_cache(maxsize=1)
def _icon_set() -> Dict[str, List[Any]]:
    return json.loads(_ICON_FILE.read_text(encoding="utf-8"))["icons"]


def icon_names() -> List[str]:
    return sorted(_icon_set())


def icon_name(value: Any) -> Optional[str]:
    """The bundled icon for a name ("shield-check", "Shield check", "shield") — the nearest spelling, or None."""
    raw = re.sub(r"[^a-z0-9]+", "-", str(value or "").lower()).strip("-")
    if not raw:
        return None
    icons = _icon_set()
    if raw in icons:
        return raw
    close = difflib.get_close_matches(raw, list(icons), n=1, cutoff=0.6)
    if close:
        return close[0]
    starts = sorted(n for n in icons if n.startswith(raw + "-") or raw.startswith(n + "-"))
    return starts[0] if starts else None


def icon_svg(name: str, color: str, stroke: float = 2) -> Optional[str]:
    node = _icon_set().get(name)
    if node is None:
        return None
    parts = []
    for tag, attrs in node:
        attr = " ".join(f'{k}="{_xml(str(v))}"' for k, v in attrs.items() if re.fullmatch(r"[a-zA-Z-]+", k))
        parts.append(f"<{tag} {attr}/>")
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="none" '
            f'stroke="{color}" stroke-width="{stroke}" stroke-linecap="round" stroke-linejoin="round">'
            + "".join(parts) + "</svg>")


def _xml(v: str) -> str:
    return v.replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;")


def icon(name: Any, x: float, y: float, size: float, color: str) -> Optional[Element]:
    found = icon_name(name)
    svg = icon_svg(found, color) if found else None
    if not svg:
        return None
    src = "data:image/svg+xml;base64," + base64.b64encode(svg.encode()).decode()
    return picture(src, x, y, size, size, fit_mode="contain", icon=found)


# ── shared parts ────────────────────────────────────────────────────────────

def _s(v: Any, limit: int = 400) -> str:
    return str(v or "").strip()[:limit]


def _list(v: Any, limit: int) -> List[Any]:
    return list(v)[:limit] if isinstance(v, (list, tuple)) else []


def block_h(values: List[str], w: float, size: float, bold: bool = False, lines: int = 2) -> float:
    """Height for the tallest of sibling texts (headings in a row of cards), up to ``lines`` lines, so what comes
    under them lines up across the row."""
    one = text_height("x", w, size, bold)
    need = max((text_height(v, w, size, bold) for v in values if v), default=one)
    return min(need, one + (lines - 1) * size * 1.6)


def same_sizes(els: List[Element]) -> List[Element]:
    """Siblings read as one set: texts asked for at the same size, weight and colour, in boxes of the same width
    (labels across cards, steps in a row), all take the smallest size any of them needed to fit."""
    groups: Dict[Tuple[Any, ...], List[Element]] = {}
    for e in els:
        if e.get("_size") and e.get("text"):
            st = e["style"]
            groups.setdefault((e["kind"], e["_size"], bool(st.get("bold")), st.get("color"), round(e["w"])), []).append(e)
    for group in groups.values():
        if len(group) > 1:
            size = min(float(e["style"]["fontSize"]) for e in group)
            for e in group:
                e["style"] = {**e["style"], "fontSize": size}
    for e in els:
        e.pop("_size", None)
    return els


def _fixed(*els: Element) -> List[Element]:
    """Elements that keep their place when the content is centred (title, rule, source, full-bleed pictures)."""
    for e in els:
        e["_fixed"] = True
    return list(els)


def _title(p: Palette, value: str, *, color: Optional[str] = None, w: float = W - 2 * M, x: float = M) -> List[Element]:
    return _fixed(text(x, TITLE_Y, w, TITLE_H, value, 30, color or p.title, floor=22, placeholder="title", bold=True,
                       valign="middle"),
                  shape("rect", x + 8, TITLE_Y + TITLE_H + 4, 48, 4, p.accent))


def snug(el: Element) -> Element:
    """A text box only as tall as its text, so the layout can be centred on what is really there."""
    if el.get("kind") == "text" and not el.get("placeholder") and str(el.get("text") or "").strip():
        st = el["style"]
        need = text_height(el["text"], el["w"], st["fontSize"], bool(st.get("bold")), bool(st.get("bullets")))
        if st.get("valign") == "bottom":
            el["y"] = round(el["y"] + max(0, el["h"] - need), 1)
        el["h"] = round(min(el["h"], need + st["fontSize"] * 0.5), 1)  # a little slack: fonts differ
    return el


def center(els: List[Element], top: float = CT, bottom: float = CB) -> List[Element]:
    """Move the content (everything not fixed) so it sits in the middle of the content area, a little high."""
    movable = [e for e in els if not e.get("_fixed") and e.get("kind") != "connector"]
    if not movable:
        return els
    lo = min(e["y"] for e in movable)
    hi = max(e["y"] + e["h"] for e in movable)
    shift = (top + (bottom - top - (hi - lo)) * 0.42) - lo
    if shift > 4:
        for e in movable:
            e["y"] = round(e["y"] + shift, 1)
    return els


def _source(p: Palette, spec: Dict[str, Any], color: Optional[str] = None) -> List[Element]:
    src = _s(spec.get("source"), 200)
    if not src:
        return []
    label = src if src.lower().startswith(("source", "sources")) else f"Source: {src}"
    return _fixed(text(M, SOURCE_Y, W - 2 * M, 26, label, 11, color or p.muted, floor=9))


def _group(*els: Optional[Element]) -> List[Element]:
    gid = _id()
    out = [e for e in els if e]
    for e in out:
        e["group"] = gid
    return out


def _columns(n: int, x: float = M, width: float = W - 2 * M, gap: float = GAP) -> List[Tuple[float, float]]:
    w = (width - gap * (n - 1)) / n
    return [(x + i * (w + gap), w) for i in range(n)]


def _image(spec: Dict[str, Any], key: str = "image") -> Optional[str]:
    v = spec.get(key)
    return v if isinstance(v, str) and v.startswith("data:image/") else None


# ── designs ─────────────────────────────────────────────────────────────────

def d_title(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    img = _image(s)
    kicker = _s(s.get("kicker") or s.get("date"), 80)
    if img:
        tx, tw = M + 20, 440
        els = [picture(img, 520, 0, W - 520, H), shape("rect", M, 168, 6, 168, p.accent)]
    else:
        tx, tw = M + 20, 760
        els = [shape("rect", M, 168, 6, 168, p.accent)]
    if kicker:
        els.append(text(tx, 160, tw, 30, kicker.upper(), 14, p.accent_text, bold=True))
    els.append(text(tx, 192, tw, 150, _s(s.get("title"), 200), 44, p.title, floor=28, placeholder="title", bold=True,
                    valign="top"))
    els.append(text(tx, 350, tw, 90, _s(s.get("subtitle"), 300), 20, p.muted, floor=14, placeholder="subtitle"))
    return "title", els, None


def d_section(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = []
    number = _s(s.get("number"), 4)
    if number:
        els.append(text(M, 120, 300, 150, number.zfill(2) if number.isdigit() else number, 110, mix(p.on_accent, p.accent, 0.45),
                        bold=True, valign="bottom"))
    els.append(text(M, 280, W - 2 * M, 100, _s(s.get("title"), 160), 42, p.on_accent, floor=28, placeholder="title",
                    bold=True, valign="top"))
    els.append(text(M, 386, W - 2 * M, 70, _s(s.get("subtitle"), 240), 20, mix(p.on_accent, p.accent, 0.2),
                    placeholder="subtitle"))
    return "section", els, p.accent


def d_bullets(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    if _image(s):
        return d_image_text(p, s)
    els = _title(p, _s(s.get("title"), 160))
    items = [i for i in _list(s.get("items"), 5) if isinstance(i, dict) and (i.get("heading") or i.get("text"))]
    if items:
        row = min(84, CH / len(items))
        for k, it in enumerate(items):
            y = CT + 8 + k * row
            bubble = shape("ellipse", M, y, 44, 44, p.surface)
            mark = icon(it.get("icon"), M + 10, y + 10, 24, p.accent_text) if it.get("icon") else None
            num = None if mark else shape("ellipse", M, y, 44, 44, p.surface, value=str(k + 1), size=18, color=p.accent_text, bold=True)
            els += _group(bubble if mark else None, mark, num,
                          text(M + 64, y - 4, W - 2 * M - 64, 30, _s(it.get("heading"), 120), 19, p.title, bold=True),
                          snug(text(M + 64, y + 26, W - 2 * M - 64, row - 26, _s(it.get("text"), 240), 16, p.muted)))
    else:
        bullets = [_s(b, 240) for b in _list(s.get("bullets"), 5) if _s(b)]
        els.append(text(M, CT + 4, W - 2 * M, CH - 8, "\n".join(bullets), 22, p.text, floor=16, placeholder="body",
                        bullets=True))
    return "title-only" if items else "title-content", els + _source(p, s), None


def d_big_number(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title"), 160))
    stats = [x for x in _list(s.get("stats"), 4) if isinstance(x, dict) and _s(x.get("value"))]
    takeaway = _s(s.get("takeaway"), 240)
    card_h = 250 if takeaway else 320
    big = 72 if len(stats) <= 2 else 54 if len(stats) == 3 else 44
    cols = _columns(max(1, len(stats)))
    tw = cols[0][1] - 40
    vh = text_height("0", tw, big, True)
    lh = block_h([_s(st.get("label"), 80) for st in stats], tw, 18, True)
    for (x, w), st in zip(cols, stats):
        vy = CT + 18
        ly = vy + vh - 12
        dy = ly + lh - 8
        els += _group(shape("roundRect", x, CT + 8, w, card_h, p.surface),
                      text(x + 20, vy, w - 40, vh, _s(st.get("value"), 24), big, p.accent_text, bold=True, floor=28),
                      text(x + 20, ly, w - 40, lh, _s(st.get("label"), 80), 18, p.title, bold=True),
                      text(x + 20, dy, w - 40, max(40, CT + 8 + card_h - 12 - dy), _s(st.get("detail"), 200), 15, p.muted))
    if takeaway:
        els += [shape("rect", M, CT + card_h + 34, 6, 52, p.accent),
                text(M + 20, CT + card_h + 30, W - 2 * M - 20, 60, takeaway, 19, p.title, valign="middle")]
    return "title-only", els + _source(p, s), None


def d_comparison(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title"), 160))
    cols = [c for c in _list(s.get("columns"), 3) if isinstance(c, dict)]
    if not cols:
        cols = [{"heading": _s(s.get("left_title")), "points": s.get("left")},
                {"heading": _s(s.get("right_title")), "points": s.get("right")}]
    for (x, w), c in zip(_columns(len(cols)), cols):
        hl = bool(c.get("highlight"))
        band = p.accent if hl else mix(p.title, p.bg, 0.15)
        on_band = p.on_accent if hl else ("#ffffff" if contrast("#ffffff", band) > 3 else "#111827")
        mark = icon(c.get("icon"), x + 16, CT + 18, 28, on_band) if c.get("icon") else None
        points = "\n".join(_s(pt, 200) for pt in _list(c.get("points"), 6) if _s(pt))
        card_h = min(CH - 16, max(200, 104 + max(text_height("\n".join(_s(pt, 200) for pt in _list(o.get("points"), 6)),
                                                                w - 32, 18, bullets=True) for o in cols)))
        els += _group(shape("roundRect", x, CT + 8, w, card_h, p.surface),
                      shape("roundRect", x, CT + 8, w, 64, band),
                      mark,
                      text(x + (52 if mark else 16), CT + 14, w - (68 if mark else 32), 52, _s(c.get("heading"), 60), 20,
                           on_band, bold=True, valign="middle"),
                      text(x + 16, CT + 88, w - 32, card_h - 96, points, 18, p.text, floor=12, bullets=True))
    return "title-only", els + _source(p, s), None


def d_timeline(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title"), 160))
    events = [e for e in _list(s.get("events") or s.get("items"), 7) if isinstance(e, dict)]
    n = max(1, len(events))
    ly = CT + 90
    els.append(shape("rect", M, ly, W - 2 * M, 4, p.line))
    width = min(240, (W - 2 * M) / n - 10)
    span = (W - 2 * M - width) / (n - 1) if n > 1 else 0  # first and last labels end at the margins
    small = n >= 6
    for i, e in enumerate(events):
        cx = M + width / 2 + i * span if n > 1 else W / 2
        els += _group(shape("ellipse", cx - 11, ly - 9, 22, 22, p.accent, stroke=p.bg, stroke_width=3),
                      text(cx - width / 2, ly - 52, width, 32, _s(e.get("when") or e.get("date"), 40), 15, p.accent_text,
                           bold=True, align="center", valign="bottom"),
                      text(cx - width / 2, ly + 26, width, 56, _s(e.get("label"), 80), 15 if small else 17, p.title,
                           bold=True, align="center"),
                      snug(text(cx - width / 2, ly + 82, width, 150, _s(e.get("detail"), 200), 14 if small else 16,
                                p.muted, align="center", floor=10)))
    return "title-only", els + _source(p, s), None


def d_process(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title"), 160))
    steps = [x for x in _list(s.get("steps") or s.get("items"), 6) if isinstance(x, dict)]
    n = max(1, len(steps))
    overlap = 12
    w = (W - 2 * M + overlap * (n - 1)) / n
    for i, st in enumerate(steps):
        x = M + i * (w - overlap)
        fill = p.shade(i, n)
        on = "#ffffff" if contrast("#ffffff", fill) >= contrast("#111827", fill) else "#111827"
        els += _group(shape("homePlate" if i == 0 else "chevron", x, CT, w, 78, fill, value=_s(st.get("label"), 40),
                            size=17, color=on, bold=True),
                      icon(st.get("icon"), x + (w - overlap) / 2 - 20, CT + 100, 40, p.accent_text) if st.get("icon") else None,
                      snug(text(x + 8, CT + (152 if st.get("icon") else 100), w - overlap - 16, 200,
                                _s(st.get("detail"), 220), 16, p.text, align="center")))
    return "title-only", els + _source(p, s), None


def d_matrix(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title"), 160))
    xa, ya = s.get("x_axis") or {}, s.get("y_axis") or {}
    x0, y0 = M + 44, CT + 4
    gw, gh = W - 2 * M - 44, CH - 44
    qw, qh = (gw - 8) / 2, (gh - 8) / 2
    quads = [q if isinstance(q, dict) else {"heading": _s(q)} for q in _list(s.get("quadrants"), 4)]
    quads += [{}] * (4 - len(quads))
    # Order: top-left, top-right, bottom-left, bottom-right; top-right (high/high) is the one to aim for.
    fills = [p.surface2, p.surface, mix(p.surface2, p.bg, 0.4), p.surface2]
    for k, (q, fill) in enumerate(zip(quads, fills)):
        qx, qy = x0 + (k % 2) * (qw + 8), y0 + (k // 2) * (qh + 8)
        els += _group(shape("roundRect", qx, qy, qw, qh, fill),
                      text(qx + 16, qy + 10, qw - 32, 32, _s(q.get("heading"), 60), 18,
                           p.accent_text if k == 1 else p.title, bold=True),
                      # With points plotted, the description sits at the quadrant's foot, out of their way.
                      text(qx + 16, qy + 42, qw - 32, qh - 52, _s(q.get("text"), 220), 14, p.muted,
                           valign="bottom" if s.get("items") else "top"))
    if isinstance(ya, dict) and _s(ya.get("label")):
        lab = text(M - 150 + 22, y0 + gh / 2 - 14, 300, 28, _s(ya.get("label"), 60), 14, p.muted, bold=True,
                   align="center")
        lab["rotation"] = -90
        els.append(lab)
    if isinstance(xa, dict) and _s(xa.get("label")):
        els.append(text(x0, y0 + gh + 8, gw, 28, _s(xa.get("label"), 60), 14, p.muted, bold=True, align="center"))
    for k, it in enumerate([i for i in _list(s.get("items"), 10) if isinstance(i, dict)]):
        try:
            fx, fy = max(0.0, min(1.0, float(it.get("x")))), max(0.0, min(1.0, float(it.get("y"))))
        except (TypeError, ValueError):
            continue
        px, py = x0 + fx * gw, y0 + (1 - fy) * gh
        label = _s(it.get("label"), 40)
        lw = min(200, 24 + len(label) * 13 * 0.71)
        lx = px + 12 if px + 12 + lw <= x0 + gw else px - 12 - lw  # keep the label inside the grid
        els += _group(shape("ellipse", px - 8, py - 8, 16, 16, p.accent, stroke=p.bg, stroke_width=2),
                      shape("roundRect", lx, py - 13, lw, 26, p.bg, value=label, size=13, color=p.title, bold=True,
                            stroke=p.line, stroke_width=1))
    return "title-only", els + _source(p, s), None


def d_funnel(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title"), 160))
    stages = [x for x in _list(s.get("stages") or s.get("items"), 6) if isinstance(x, dict)]
    n = max(1, len(stages))
    gap = 10
    bh = min(66, (CH - gap * (n - 1)) / n)
    cx, widest, narrowest = M + 290, 580, 220
    for i, st in enumerate(stages):
        bw = widest - (widest - narrowest) * i / max(1, n - 1)
        y = CT + 6 + i * (bh + gap)
        fill = p.shade(i, n)
        on = "#ffffff" if contrast("#ffffff", fill) >= contrast("#111827", fill) else "#111827"
        els += _group(shape("roundRect", cx - bw / 2, y, bw, bh, fill, value=_s(st.get("label"), 50), size=17, color=on,
                            bold=True),
                      text(M + 600, y, 150, bh, _s(st.get("value"), 24), 22, p.accent_text, bold=True, valign="middle"),
                      text(M + 752, y, W - 2 * M - 752, bh, _s(st.get("detail"), 120), 13, p.muted, valign="middle",
                           floor=10))
    return "title-only", els + _source(p, s), None


def d_cycle(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title"), 160))
    items = [x for x in _list(s.get("items") or s.get("steps"), 6) if isinstance(x, dict)]
    n = max(1, len(items))
    cx, cy = W / 2, CT + CH / 2 + 4
    rx, ry = 300, 132
    nw, nh = 210, 70
    center = _s(s.get("center"), 40)
    if center:
        els.append(shape("ellipse", cx - 80, cy - 50, 160, 100, p.surface, value=center, size=17, color=p.accent_text,
                         bold=True))
    nodes = []
    for i, it in enumerate(items):
        a = -math.pi / 2 + 2 * math.pi * i / n
        x, y = cx + rx * math.cos(a) - nw / 2, cy + ry * math.sin(a) - nh / 2
        node = shape("roundRect", x, y, nw, nh, p.accent if i == 0 else p.surface,
                     value=_s(it.get("label"), 40) + (f"\n{_s(it.get('detail'), 70)}" if it.get("detail") else ""),
                     size=15, color=p.on_accent if i == 0 else p.title, bold=False)
        nodes.append((node, a))
        els.append(node)
    for i, (node, _a) in enumerate(nodes if n > 1 else []):
        nxt = nodes[(i + 1) % n][0]
        dx = (nxt["x"] + nw / 2) - (node["x"] + nw / 2)
        dy = (nxt["y"] + nh / 2) - (node["y"] + nh / 2)
        if abs(dx) * ry >= abs(dy) * rx:  # mostly sideways (scaled to the ellipse)
            sides = ("right", "left") if dx > 0 else ("left", "right")
        else:
            sides = ("bottom", "top") if dy > 0 else ("top", "bottom")
        els.append(connector(node, nxt, sides[0], sides[1], p.muted))
    return "title-only", els + _source(p, s), None


def _tree(node: Any, depth: int = 0, limit: List[int] = None) -> Optional[Dict[str, Any]]:
    limit = limit if limit is not None else [13]
    if not isinstance(node, dict) or depth > 2 or limit[0] <= 0:
        return None
    limit[0] -= 1
    kids = [k for k in (_tree(c, depth + 1, limit) for c in _list(node.get("children"), 6)) if k]
    return {"name": _s(node.get("name"), 50), "role": _s(node.get("role"), 60), "children": kids}


def d_org_chart(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title"), 160))
    root = _tree(s.get("root") or (s.get("people") or [None])[0])
    if not root:
        return "title-only", els, None

    def leaves(n: Dict[str, Any]) -> int:
        return max(1, sum(leaves(c) for c in n["children"]))

    def levels(n: Dict[str, Any]) -> int:
        return 1 + max([levels(c) for c in n["children"]] or [0])

    total, depth = leaves(root), levels(root)
    unit = (W - 2 * M) / total
    nw = min(200, unit - 16)
    nh = 64
    vgap = min(64, (CH - depth * nh) / max(1, depth - 1)) if depth > 1 else 0
    placed: List[Tuple[Element, Optional[Element]]] = []

    def place(n: Dict[str, Any], left: float, level: int, parent: Optional[Element]) -> None:
        span = leaves(n) * unit
        x = left + span / 2 - nw / 2
        y = CT + 6 + level * (nh + vgap)
        top = level == 0
        box = shape("roundRect", x, y, nw, nh, p.accent if top else p.surface,
                    value=n["name"] + (f"\n{n['role']}" if n["role"] else ""), size=14,
                    color=p.on_accent if top else p.title, bold=top)
        placed.append((box, parent))
        offset = left
        for c in n["children"]:
            place(c, offset, level + 1, box)
            offset += leaves(c) * unit

    place(root, M, 0, None)
    for box, parent in placed:
        els.append(box)
    for box, parent in placed:
        if parent is not None:
            els.append(connector(parent, box, "bottom", "top", p.muted, arrow=False))
    return "title-only", els + _source(p, s), None


def d_quote(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    img = _image(s)
    tw = 480 if img else W - 2 * M - 60
    els: List[Element] = []
    if img:
        els.append(picture(img, 580, 0, W - 580, H))
    els.append(text(M, 60, 140, 140, "“", 140, mix(p.accent, p.bg, 0.25), bold=True))
    els.append(text(M + 40, 150, tw, 220, _s(s.get("quote") or s.get("text"), 400), 30, p.title, floor=20,
                    placeholder="title", italic=True, valign="middle"))
    els.append(shape("rect", M + 48, 392, 40, 4, p.accent))
    els.append(text(M + 40, 404, tw, 30, _s(s.get("author"), 80), 18, p.title, bold=True))
    els.append(text(M + 40, 432, tw, 28, _s(s.get("role"), 120), 15, p.muted))
    return "blank", els + _source(p, s), None


def d_image_text(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    img = _image(s)
    right = str(s.get("side") or "left") == "right"
    pw = 420
    px = W - pw if right else 0
    tx = M if right else pw + M
    tw = W - pw - 2 * M
    els: List[Element] = []
    if img:
        els.append(picture(img, px, 0, pw, H))
    els.append(text(tx, 56, tw, 110, _s(s.get("title"), 160), 30, p.title, floor=22, placeholder="title", bold=True,
                    valign="bottom"))
    els.append(shape("rect", tx + 8, 172, 48, 4, p.accent))
    bullets = [_s(b, 240) for b in _list(s.get("bullets"), 5) if _s(b)]
    body = "\n".join(bullets) or _s(s.get("text"), 600)
    els.append(text(tx, 192, tw, CB - 192, body, 19, p.text, floor=14, placeholder="body", bullets=bool(bullets)))
    return "title-only", els + _source(p, s), None


def d_icon_grid(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title"), 160))
    items = [x for x in _list(s.get("items"), 6) if isinstance(x, dict)]
    n = max(1, len(items))
    cols = 2 if n in (2, 4) else 3 if n != 1 else 1
    rows = math.ceil(n / cols)
    rh = min(150, (CH - GAP * (rows - 1)) / rows)
    hh = block_h([_s(it.get("heading"), 60) for it in items], _columns(cols)[0][1] - 76, 18, True)
    for k, it in enumerate(items):
        (x, w) = _columns(cols)[k % cols]
        y = CT + 4 + (k // cols) * (rh + GAP)
        mark = icon(it.get("icon"), x + 14, y + 14, 32, p.accent_text)
        els += _group(shape("ellipse", x, y, 60, 60, p.surface), mark,
                      text(x + 76, y, w - 76, hh, _s(it.get("heading"), 60), 18, p.title, bold=True),
                      snug(text(x + 76, y + hh - 6, w - 76, max(40, rh - hh), _s(it.get("text"), 200), 16, p.muted,
                                floor=11)))
    return "title-only", els + _source(p, s), None


def d_table(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title"), 160))
    header = [_s(h, 40) for h in _list(s.get("header"), 7)]
    rows = [[_s(c, 60) for c in _list(r, 7)] for r in _list(s.get("rows"), 9) if isinstance(r, (list, tuple))]
    width = max([len(header)] + [len(r) for r in rows] + [1])
    grid = [header + [""] * (width - len(header))] + [r + [""] * (width - len(r)) for r in rows]
    takeaway = _s(s.get("takeaway"), 200)
    room = CH - (64 if takeaway else 0)
    row_h = min(46, room / max(1, len(grid)))
    els.append(table(M, CT + 4, W - 2 * M, row_h * len(grid), grid, 15 if len(grid) <= 7 else 13))
    if takeaway:
        y = CT + 4 + row_h * len(grid) + 18
        els += [shape("rect", M, y, 6, 44, p.accent), text(M + 20, y - 4, W - 2 * M - 20, 52, takeaway, 18, p.title,
                                                             valign="middle")]
    return "title-only", els + _source(p, s), None


def d_chart(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title"), 160))
    src = _image(s, "chart_src")
    takeaways = [_s(t, 200) for t in _list(s.get("takeaways") or s.get("bullets"), 3) if _s(t)]
    cw = 580 if takeaways else W - 2 * M
    if src:
        extra = {"chartId": _s(s.get("chart_id"), 64)} if s.get("chart_id") else {}
        els.append(picture(src, M, CT + 4, cw, CH - 8, fit_mode="contain", **extra))
    else:
        els.append(shape("roundRect", M, CT + 4, cw, CH - 8, p.surface2, value="Chart", size=16, color=p.muted))
    if takeaways:
        x = M + cw + GAP
        els += _group(shape("roundRect", x, CT + 4, W - M - x, CH - 8, p.surface),
                      text(x + 18, CT + 20, W - M - x - 36, CH - 40, "\n".join(takeaways), 17, p.text, floor=12,
                           placeholder="body", bullets=True))
    return "title-only", els + _source(p, s), None


def d_agenda(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title") or "Agenda", 160))
    items = [_s(i.get("label") if isinstance(i, dict) else i, 120) for i in _list(s.get("items") or s.get("bullets"), 8)]
    items = [i for i in items if i]
    two = len(items) > 5
    per_col = math.ceil(len(items) / 2) if two else len(items)
    cols = _columns(2) if two else [(M, W - 2 * M)]
    row = min(64, CH / max(1, per_col))
    for k, item in enumerate(items):
        x, w = cols[k // per_col] if two else cols[0]
        y = CT + 8 + (k % per_col) * row
        els += _group(shape("ellipse", x, y, 40, 40, p.accent, value=str(k + 1), size=17, color=p.on_accent, bold=True),
                      text(x + 56, y - 2, w - 56, 44, item, 20, p.title, valign="middle"))
    return "title-only", els, None


def d_actions(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title") or "Next steps", 160))
    acts = []
    for a in _list(s.get("actions") or s.get("items"), 6):
        if isinstance(a, dict):
            acts.append((_s(a.get("action") or a.get("label"), 160), " · ".join(_s(a.get(k), 40) for k in ("owner", "when", "impact") if a.get(k))))
        elif _s(a):
            acts.append((_s(a, 160), ""))
    row = min(64, CH / max(1, len(acts)))
    for k, (action, meta) in enumerate(acts):
        y = CT + 6 + k * row
        els += _group(shape("roundRect", M, y + 6, 36, 36, p.accent, value=str(k + 1), size=16, color=p.on_accent, bold=True),
                      text(M + 52, y, 560, row - 6, action, 18, p.title, bold=True, valign="middle"),
                      text(M + 620, y, W - 2 * M - 620, row - 6, meta, 14, p.muted, align="right", valign="middle"),
                      shape("rect", M + 52, y + row - 3, W - 2 * M - 52, 1, p.line) if k < len(acts) - 1 else None)
    return "title-only", els + _source(p, s), None


def d_closing(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = [text(M, 170, W - 2 * M, 120, _s(s.get("title") or "Thank you", 120), 48, p.on_accent, floor=30,
                placeholder="title", bold=True, align="center", valign="bottom"),
           shape("rect", W / 2 - 30, 304, 60, 4, p.on_accent),
           text(M, 322, W - 2 * M, 90, _s(s.get("subtitle") or s.get("contact"), 240), 20,
                mix(p.on_accent, p.accent, 0.2), placeholder="subtitle", align="center")]
    return "title", els, p.accent


def d_team(p: Palette, s: Dict[str, Any]) -> Tuple[str, List[Element], Optional[str]]:
    els = _title(p, _s(s.get("title") or "Team", 160))
    people = [x for x in _list(s.get("people"), 8) if isinstance(x, dict) and _s(x.get("name"))]
    n = max(1, len(people))
    cols = min(4, n)
    rows = math.ceil(n / cols)
    rh = min(230, CH / rows)
    photo = min(120, rh - 90)
    for k, person in enumerate(people):
        x, w = _columns(cols)[k % cols]
        y = CT + 6 + (k // cols) * rh
        cx = x + w / 2
        img = _image(person, "photo")
        initials = "".join(part[0] for part in _s(person.get("name")).split()[:2]).upper()
        face = shape("ellipse", cx - photo / 2, y, photo, photo, p.surface)
        letters = None
        if img:
            face.update(src=img, pictureFit="cover")
        else:
            letters = text(cx - photo, y, photo * 2, photo, initials, round(photo * 0.3), p.accent_text, bold=True,
                           align="center", valign="middle")
        els += _group(face, letters,
                      text(x, y + photo + 8, w, 30, _s(person.get("name"), 60), 17, p.title, bold=True, align="center"),
                      snug(text(x, y + photo + 36, w, max(30, rh - photo - 44), _s(person.get("role"), 100), 15, p.muted,
                                align="center")))
    return "title-only", els, None


Builder = Callable[[Palette, Dict[str, Any]], Tuple[str, List[Element], Optional[str]]]

DESIGNS: Dict[str, Builder] = {
    "title": d_title, "section": d_section, "bullets": d_bullets, "big_number": d_big_number,
    "comparison": d_comparison, "timeline": d_timeline, "process": d_process, "matrix": d_matrix,
    "funnel": d_funnel, "cycle": d_cycle, "org_chart": d_org_chart, "quote": d_quote, "image_text": d_image_text,
    "icon_grid": d_icon_grid, "table": d_table, "chart": d_chart, "agenda": d_agenda, "actions": d_actions,
    "closing": d_closing, "team": d_team,
}
ALIASES = {"cover": "title", "kpis": "big_number", "kpi": "big_number", "stats": "big_number",
           "two_column": "comparison", "roadmap": "timeline", "steps": "process", "recommendations": "actions",
           "next_steps": "actions", "executive_summary": "bullets", "content": "bullets", "people": "team",
           "two_by_two": "matrix", "2x2": "matrix", "pros_cons": "comparison"}

# Designs whose content sits in the middle of the content area when it doesn't fill it.
CENTERED = {"bullets", "comparison", "timeline", "process", "funnel", "org_chart", "icon_grid", "agenda", "actions",
            "team", "big_number"}

# What each design holds, for the Agent's tool description and the editor's design picker.
CONTENT = {
    "title": "title, subtitle, kicker (date or audience), image",
    "section": "number, title, subtitle",
    "bullets": "title, bullets (≤5) or items [{heading, text, icon}] (≤5), image (then picture beside the text)",
    "big_number": "title, stats [{value, label, detail}] (1–4), takeaway",
    "comparison": "title, columns [{heading, points[], icon, highlight}] (2–3)",
    "timeline": "title, events [{when, label, detail}] (3–7)",
    "process": "title, steps [{label, detail, icon}] (3–6)",
    "matrix": "title, x_axis {label}, y_axis {label}, quadrants [{heading, text}] (top-left, top-right, bottom-left, "
              "bottom-right), items [{label, x 0–1, y 0–1}]",
    "funnel": "title, stages [{label, value, detail}] (3–6)",
    "cycle": "title, items [{label, detail}] (3–6), center",
    "org_chart": "title, root {name, role, children [...]} (3 levels, ≤13 people)",
    "quote": "quote, author, role, image",
    "image_text": "title, bullets or text, image, side (left|right: where the picture goes)",
    "icon_grid": "title, items [{icon, heading, text}] (3–6)",
    "table": "title, header [...], rows [[...]] (≤9 rows, ≤7 columns), takeaway",
    "chart": "title, chart_id (a saved chart), takeaways (≤3)",
    "agenda": "title, items (≤8)",
    "actions": "title, actions [{action, owner, when}] (≤6)",
    "closing": "title, subtitle or contact",
    "team": "title, people [{name, role, photo}] (≤8)",
}


def _split(point: str) -> Tuple[str, str]:
    """ "Heading: detail" / "Heading — detail" → (heading, detail); otherwise the whole point is the heading."""
    m = re.match(r"^\s*(.{1,60}?)\s*(?::|—|–| - )\s+(.+)$", point)
    return (m.group(1), m.group(2)) if m else (point.strip(), "")


def content_from(design: str, title: str, points: List[str], subtitle: str = "") -> Dict[str, Any]:
    """Content for a design from a slide's own words (its title and points), for "Redesign this slide"."""
    pts = [p.strip() for p in points if p and p.strip()][:8]
    pairs = [_split(p) for p in pts]
    first = pts[0] if pts else ""
    by = {
        "title": {"title": title, "subtitle": subtitle or first},
        "section": {"title": title, "subtitle": subtitle or first},
        "closing": {"title": title, "subtitle": subtitle or first},
        "bullets": {"title": title, "bullets": pts[:5]},
        "big_number": {"title": title, "stats": [{"value": h, "label": d} for h, d in pairs[:4]]},
        "comparison": {"title": title, "columns": [{"heading": "", "points": pts[: (len(pts) + 1) // 2]},
                                                   {"heading": "", "points": pts[(len(pts) + 1) // 2:]}]},
        "timeline": {"title": title, "events": [{"when": h, "label": d or h} if d else {"when": "", "label": h} for h, d in pairs[:7]]},
        "process": {"title": title, "steps": [{"label": h, "detail": d} for h, d in pairs[:6]]},
        "funnel": {"title": title, "stages": [{"label": h, "value": d} for h, d in pairs[:6]]},
        "cycle": {"title": title, "items": [{"label": h, "detail": d} for h, d in pairs[:6]]},
        "matrix": {"title": title, "quadrants": [{"heading": h, "text": d} for h, d in pairs[:4]]},
        "icon_grid": {"title": title, "items": [{"heading": h, "text": d, "icon": "circle-check"} for h, d in pairs[:6]]},
        "agenda": {"title": title, "items": [h for h, _ in pairs]},
        "actions": {"title": title, "actions": [{"action": h, "when": d} for h, d in pairs[:6]]},
        "team": {"title": title, "people": [{"name": h, "role": d} for h, d in pairs[:8]]},
        "quote": {"quote": first or title, "author": pairs[1][0] if len(pairs) > 1 else ""},
        "table": {"title": title, "header": ["", ""], "rows": [[h, d] for h, d in pairs[:9]]},
        "org_chart": {"title": title, "root": {"name": pairs[0][0], "role": pairs[0][1],
                                               "children": [{"name": h, "role": d} for h, d in pairs[1:7]]} if pairs else {}},
        "image_text": {"title": title, "bullets": pts[:5]},
        "chart": {"title": title, "takeaways": pts[:3]},
    }
    return by.get(design, by["bullets"])


def design_name(value: Any) -> Optional[str]:
    v = str(value or "").strip().lower().replace("-", "_").replace(" ", "_")
    return v if v in DESIGNS else ALIASES.get(v)


def build(spec: Dict[str, Any], pal: Palette) -> Dict[str, Any]:
    """A slide (the editor's model) from a design and its content."""
    name = design_name(spec.get("design")) or "bullets"
    layout, elements, background = DESIGNS[name](pal, spec)
    same_sizes(elements)
    if name in CENTERED:
        center(elements)
    for e in elements:
        e.pop("_fixed", None)
    return {"id": _id(), "layout": layout, "design": name, "background": background, "elements": elements,
            "notes": _s(spec.get("notes"), 10000)}


def image_fields(spec: Dict[str, Any]) -> List[Tuple[Dict[str, Any], str]]:
    """Every (holder, key) in a design's content that takes a picture, so references can be resolved first."""
    out = [(spec, k) for k in ("image", "chart_src") if isinstance(spec.get(k), str)]
    for person in _list(spec.get("people"), 8):
        if isinstance(person, dict) and isinstance(person.get("photo"), str):
            out.append((person, "photo"))
    return out
