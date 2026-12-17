"""Office templates are independent of slide layout and theme ids."""

import json
import re
from pathlib import Path

from . import slide_designs as drawing

CATALOG = {
    item["id"]: item
    for item in json.loads(Path(__file__).with_name("officeDesigns.json").read_text())
}
TEMPLATE = {
    "type": "string",
    "description": "Choose a file design by purpose. "
    + " ".join(
        f"{key} ({item['name']}): {item['description']}"
        for key, item in CATALOG.items()
    ),
}
WHITE = "#ffffff"


def choice(goal="", proposed=None):
    goal = str(goal or "").strip().lower()
    for key in CATALOG:
        if goal.endswith(f"[office design: {key}]"):
            return key
    for key, item in CATALOG.items():
        if (
            key != "auto"
            and re.search(r"\b" + re.escape(item["name"].lower()) + r"\b", goal)
            and (
                key not in ("classic", "brand")
                or re.search(r"(design|template|style)", goal)
            )
        ):
            return key
    return str(proposed or "auto") if str(proposed or "auto") in CATALOG else "classic"


def result(template, proposed):
    if template == "classic" and proposed and str(proposed) not in CATALOG:
        return {"template": template, "template_warning": "Unknown design. Used Classic."}
    return {"template": template}


def design(key):
    entry = CATALOG.get(str(key))
    return entry if entry and entry["colors"] else None


def document(node, p, role=""):
    kind = (node.get("attrs") or {}).get("blockStyle") or node.get("type")
    if kind in ("heading", "tableHeader", "blockquote", "title", "subtitle"):
        role = kind
    if kind == "heading" and node.get("attrs", {}).get("level") == 1:
        role = "title"
    if kind == "tableCell":
        role = "cell"
    if role == "title" and kind in ("heading", "title"):
        node.setdefault("attrs", {})["textAlign"] = (
            "center" if p["id"] == "iris" else "left"
        )
    if kind == "text" and role:
        marks = node.setdefault("marks", [])
        mark = next((m for m in marks if m.get("type") == "textStyle"), None)
        if mark is None:
            mark = {"type": "textStyle"}
            marks.append(mark)
        attrs = mark.setdefault("attrs", {})
        attrs["color"] = p["ink"] if role in ("title", "tableHeader") else p["accent"]
        attrs["fontFamily"] = (
            "Kantumruy Pro" if re.search("[ក-៿]", node.get("text", "")) else "Inter"
        )
        if role == "title":
            attrs["fontSize"] = "30pt" if p["id"] == "iris" else "26pt"
            if p["id"] == "iris":
                attrs["backgroundColor"] = p["tint"]
        if role == "cell" and not re.match(r"[-+$0-9]", node.get("text", "")):
            attrs["color"] = p["ink"]
        if role == "heading" and p["id"] == "brief":
            attrs.update(color=WHITE, backgroundColor=p["ink"])
        if role == "heading" and p["id"] == "orbit":
            attrs.update(color=p["ink"], backgroundColor="#ffdf91")
        if role in ("tableHeader", "blockquote"):
            attrs["backgroundColor"] = p["tint"]
        if role == "tableHeader" and p["id"] == "pulse":
            attrs.update(color=WHITE, backgroundColor=p["accent"])
    for child in node.get("content") or []:
        document(child, p, role)


def frame(p, cover=False):
    a, c = p["accent"], p["colors"]
    els = []

    def box(x, y, w, h, color, kind="rect"):
        el = drawing.shape(kind, x, y, w, h, color)
        el["id"] = "office-frame-" + el["id"]
        els.append(el)

    if p["id"] == "brief":
        box(0, 0, 960, 34, WHITE)
        for i in range(3):
            box(48 + i * 34, 12, 27, 10, c[i % 2], "roundRect")
        if cover:
            for i in range(3):
                box(606 + i * 34, 145 + i * 88, 220, 66, c[i % 2], "roundRect")
                box(620 + i * 34, 157 + i * 88, 42, 42, WHITE, "ellipse")
    elif p["id"] == "pulse":
        for i in range(6):
            box(
                0,
                i * 90,
                20,
                90,
                ["#d7ecff", "#b4dbff", "#8dc7ff", "#56a6fe", "#247ee5", a][i],
            )
        if cover:
            for i, h in enumerate([115, 175, 150, 258]):
                box(610 + i * 70, 397 - h, 52, h, c[i % 2], "roundRect")
    elif p["id"] == "iris":
        box(0, 461, 960, 79, a)
        box(0, 388, 960, 135, p["paper"], "roundRect")
        if cover:
            for i in range(5):
                y = 228 - i * 29
                box(600 + i * 60, y, 54, 180, c[i % 2], "roundRect")
                box(600 + i * 60, y, 54, 54, "#b2a3ff", "ellipse")
    elif p["id"] == "orbit":
        for i, color in enumerate(c):
            box(766 + i * 32, 20, 22, 22, color, "ellipse")
            if cover:
                r = 288 - i * 49
                box(752 - r / 2, 276 - r / 2, r, r, color, "ellipse")
                box(762 - r / 2, 286 - r / 2, r - 20, r - 20, p["paper"], "ellipse")
    return els


def restyle(body, p):
    defaults = [
        el for item in CATALOG.values() if item["colors"] for el in frame(item, True)
    ]
    for slide in body.get("slides", []):
        elements = [
            el
            for el in slide["elements"]
            if not el["id"].startswith("office-frame-")
            or el.get("text")
            or el.get("kind") != "shape"
            or el.get("rotation")
            or el.get("stroke")
            or not any(
                all(
                    el.get(k) == original.get(k)
                    for k in ("x", "y", "w", "h", "fill", "shape")
                )
                for original in defaults
            )
        ]
        hero = slide.get("design") in ("title", "section", "closing", "quote") and all(
            el["x"] + el["w"] <= 585 for el in elements
        )
        slide["elements"] = frame(p, hero) + elements
        if slide.get("background") in {d["paper"] for d in CATALOG.values()}:
            slide["background"] = p["paper"]
        for el in elements:
            if el.get("placeholder") == "title":
                el.setdefault("style", {})["color"] = (
                    p["accent"]
                    if slide.get("background") in (None, WHITE, p["paper"])
                    else el["style"].get("color")
                )
    return body


def rows_for(s, name):
    field = {
        "bullets": "bullets",
        "agenda": "items",
        "icon_grid": "items",
        "process": "steps",
        "timeline": "events",
        "big_number": "stats",
        "comparison": "columns",
    }.get(name)
    rows = []
    source = s.get(field) or (s.get("items") if name == "bullets" else [])
    if not isinstance(source, list):
        return []
    for v in source:
        if isinstance(v, str):
            rows.append((v, ""))
        elif isinstance(v, dict):
            heading = v.get("heading") or v.get("when") or v.get("label") or ""
            detail = (
                v.get("value")
                or v.get("detail")
                or v.get("text")
                or (v.get("label") if v.get("when") else "")
                or ""
            )
            rows.append(
                (
                    heading,
                    "\n".join(
                        str(x)
                        for x in [
                            v.get("label")
                            if v.get("when") and v.get("detail")
                            else None,
                            detail,
                            v.get("detail") if v.get("value") else None,
                            v.get("note"),
                            *(v.get("points") or []),
                        ]
                        if x
                    ),
                )
            )
    return rows


def draw(s, p):
    name = drawing.design_name(s.get("design")) or str(s.get("layout") or "")
    if not name or name == "title-content":
        name = "title" if s.get("subtitle") and not s.get("bullets") else "bullets"
    if s.get("right_bullets"):
        name = "two-content"
    cover = name in ("title", "section", "closing", "quote")
    rows = rows_for(s, name)
    if s.get("image") or not cover and not 1 <= len(rows) <= 6:
        from .slides_build import build_slide

        pal = drawing.Palette(
            {
                "background": p["paper"],
                "title": p["ink"],
                "text": p["ink"],
                "accent": p["accent"],
            }
        )
        slide = build_slide(s, pal)
        slide["background"] = slide.get("background") or p["paper"]
        slide["elements"] = frame(p) + slide["elements"]
        for el in slide["elements"]:
            if re.search("[ក-៿]", str(el.get("text") or "")):
                el["style"]["fontFamily"] = "Kantumruy Pro"
        return slide
    els = frame(p, cover)
    ink, a, t, c = p["ink"], p["accent"], p["tint"], p["colors"]

    def label(
        x, y, w, h, value, size, color=ink, bold=False, center=False, placeholder=None
    ):
        if value:
            el = drawing.text(
                x,
                y,
                w,
                h,
                str(value),
                size,
                color,
                bold=bold,
                valign="middle",
                align="center" if center else "left",
                floor=8,
                placeholder=placeholder,
            )
            if re.search("[ក-៿]", str(value)):
                el["style"]["fontFamily"] = "Kantumruy Pro"
                el["style"]["fontSize"] = max(8, int(el["style"]["fontSize"] * 0.84))
            els.append(el)

    def box(x, y, w, h, color, kind="roundRect"):
        els.append(drawing.shape(kind, x, y, w, h, color))

    title = s.get("quote") or s.get("title")
    if cover:
        if s.get("kicker") or s.get("number"):
            label(56, 45, 500, 44, s.get("kicker") or s.get("number"), 15, a, True)
        box(56, 95, 78, 9, a)
        label(
            56,
            115,
            512,
            211,
            title,
            37 if name != "quote" else 27,
            ink,
            True,
            False,
            "title",
        )
        label(
            56,
            333,
            505,
            117,
            " · ".join(
                str(s[k]) for k in ("subtitle", "author", "role", "contact") if s.get(k)
            ),
            18,
            a,
        )
    else:
        side = p["id"] == "iris" and name in (
            "bullets",
            "agenda",
            "process",
            "timeline",
        )
        label(
            46,
            95 if side else 45,
            285 if side else 868,
            320 if side else 83,
            title,
            28,
            ink,
            True,
            False,
            "title",
        )
        n = len(rows)
        cols = (
            1
            if side or name in ("bullets", "agenda")
            else n
            if n <= 3
            else 2
            if n == 4
            else 3
        )
        takeaway = s.get("takeaway")
        top = 64 if side else 145
        w = (560 if side else 884) / cols - 16
        h = ((452 if takeaway else 488 if s.get("source") else 506) - top) / (
            (n + cols - 1) // cols
        ) - 12
        if takeaway:
            label(46, 453, 860, 36, takeaway, 15, a)
        path = p["id"] == "orbit" and name in ("process", "timeline")
        if side:
            for j in range(22):
                box(339, 72 + j * 19, 4, 4, "#bbb5e5", "ellipse")
        if path:
            stride = 872 / n
            for j in range((n - 1) * 8):
                fraction = j / 8
                box(
                    44 + stride * (fraction + 0.5),
                    213 + 36 * (1 - fraction / max(1, n - 1)) ** 2,
                    5,
                    5,
                    "#a5add2",
                    "ellipse",
                )
        for i, (head, detail) in enumerate(rows):
            x = (354 if side else 46) + i % cols * (w + 16)
            y = top + i // cols * (h + 12)
            color = c[i % len(c)]
            num = f"{i + 1:02}"
            if path:
                cx = 46 + stride * (i + 0.5)
                cy = 215 + 36 * (1 - i / max(1, n - 1)) ** 2
                for r, fill in ((49, color), (42, WHITE), (34, p["paper"])):
                    box(cx - r, cy - r, 2 * r, 2 * r, fill, "ellipse")
                label(cx - 32, cy - 30, 64, 60, num, 20, ink, True, True)
                label(
                    cx - stride / 2 + 5, 307, stride - 10, 54, head, 16, ink, True, True
                )
                label(
                    cx - stride / 2 + 5,
                    364,
                    stride - 10,
                    90 if takeaway else 132,
                    detail,
                    14,
                    ink,
                    False,
                    True,
                )
            elif cols == 1:
                box(x, y, w, h, t if side else WHITE)
                r = min(44, h - 6)
                box(x + 10, y + (h - r) / 2, r, r, color, "ellipse")
                label(
                    x + 10,
                    y + (h - r) / 2,
                    r,
                    r,
                    num,
                    12,
                    ink if p["id"] == "orbit" and i % 5 < 2 else WHITE,
                    True,
                    True,
                )
                label(
                    x + 68,
                    y,
                    w - 82,
                    h,
                    " — ".join(v for v in (str(head), detail) if v),
                    17,
                    ink,
                    True,
                )
            else:
                hh = h * 0.38
                box(x, y, w, h, WHITE)
                item = s.get("items", [])[i] if name == "icon_grid" else None
                icon = (
                    drawing.icon(
                        item.get("icon"),
                        x + 14,
                        y + (hh - 30) / 2,
                        30,
                        WHITE if p["id"] == "brief" else a,
                    )
                    if isinstance(item, dict)
                    else None
                )
                if icon:
                    dark = p["id"] == "brief"
                    box(x, y, w, hh, color if dark else t)
                    els.append(icon)
                    label(x + 56, y, w - 68, hh, head, 17, WHITE if dark else ink, True)
                elif p["id"] == "orbit":
                    box(x + 12, y + 10, 42, 42, color, "ellipse")
                    box(x + 17, y + 15, 32, 32, WHITE, "ellipse")
                    label(x + 12, y + 10, 42, 42, num, 11, ink, True, True)
                    label(x + 62, y, w - 74, hh, head, 17, ink, True)
                else:
                    light = p["id"] != "brief"
                    box(x, y, w, hh, t if light else color)
                    label(
                        x + 10,
                        y,
                        w - 20,
                        hh,
                        ("" if light else num + "   ") + str(head),
                        17,
                        ink if light else WHITE,
                        True,
                        True,
                    )
                blue = p["id"] == "pulse" and name == "big_number"
                if blue:
                    box(x, y + hh, w, h - hh, a)
                label(
                    x + 12,
                    y + hh,
                    w - 24,
                    h - hh,
                    detail,
                    30 if name == "big_number" else 16,
                    WHITE if blue else ink,
                    name == "big_number",
                    True,
                )
    if s.get("source"):
        label(46, 492, 860, 29, s["source"], 11, ink)
    for el in els:
        el.pop("_size", None)
    return {
        "id": drawing._id(),
        "layout": name if name in ("title", "section") else "blank",
        "design": name,
        "background": p["paper"],
        "elements": els,
        "notes": str(s.get("notes") or "")[:10000],
    }
