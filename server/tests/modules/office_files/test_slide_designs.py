"""Slide designs: content in, a laid-out slide out — in the frame, readable, in the deck's colours."""

import asyncio
import base64

import pytest

from src.core.tool_registry import ToolCaller
from src.modules.office_files import picture_sources as P
from src.modules.office_files import slide_designs as D
from src.modules.office_files import slides_build as SB
from src.modules.office_files.agent_tools import _preview_ops, apply_slide_operations

PNG = "data:image/png;base64,iVBORw0KGgo="
DETAIL = "A short line that explains the point in a few words"

SAMPLES = {
    "title": {"title": "Q3 business review", "subtitle": "Board meeting", "kicker": "October 2026"},
    "section": {"number": 2, "title": "Where we grow", "subtitle": "Three markets"},
    "bullets": {"title": "What changed", "items": [{"heading": f"Point {i}", "text": DETAIL, "icon": "target"} for i in range(4)]},
    "big_number": {"title": "The quarter in numbers", "stats": [{"value": "$4.2M", "label": "Revenue", "detail": "+12% vs Q2"},
                                                                 {"value": "38%", "label": "Margin"}, {"value": "1,204", "label": "Customers"}],
                   "takeaway": "Growth came from returning customers"},
    "comparison": {"title": "Build or buy", "columns": [{"heading": "Build", "points": ["Control", "Slower"]},
                                                        {"heading": "Buy", "points": ["Fast", "Licence cost"], "highlight": True}]},
    "timeline": {"title": "Roadmap", "events": [{"when": f"Q{i}", "label": f"Milestone {i}", "detail": DETAIL} for i in range(1, 6)]},
    "process": {"title": "How an order flows", "steps": [{"label": f"Step {i}", "detail": DETAIL, "icon": "check"} for i in range(1, 6)]},
    "matrix": {"title": "Where to start", "x_axis": {"label": "Effort"}, "y_axis": {"label": "Impact"},
               "quadrants": [{"heading": h, "text": DETAIL} for h in ("Big bets", "Quick wins", "Avoid", "Fill-ins")],
               "items": [{"label": "Pricing page", "x": 0.2, "y": 0.8}]},
    "funnel": {"title": "Sales funnel", "stages": [{"label": s, "value": v} for s, v in
                                                   (("Visits", "12,400"), ("Sign-ups", "1,830"), ("Trials", "640"), ("Paid", "212"))]},
    "cycle": {"title": "Improvement loop", "items": [{"label": w, "detail": DETAIL} for w in ("Plan", "Do", "Check", "Act")],
              "center": "Every month"},
    "org_chart": {"title": "Team", "root": {"name": "Dara", "role": "CEO", "children": [
        {"name": "Sok", "role": "Sales", "children": [{"name": "Vy", "role": "Rep"}, {"name": "Lina", "role": "Rep"}]},
        {"name": "Mony", "role": "Ops"}, {"name": "Rith", "role": "Finance"}]}},
    "quote": {"quote": "The best way to predict the future is to build it.", "author": "Founder", "role": "Aicser"},
    "image_text": {"title": "Our store", "bullets": ["Open daily", "Two locations"], "image": PNG, "side": "right"},
    "icon_grid": {"title": "Why us", "items": [{"icon": i, "heading": i.title(), "text": DETAIL} for i in ("rocket", "shield", "users", "zap")]},
    "table": {"title": "By region", "header": ["Region", "Revenue", "Growth"],
              "rows": [["North", "$1.2M", "+8%"], ["South", "$0.9M", "+15%"], ["East", "$2.1M", "+11%"]], "takeaway": "East leads"},
    "chart": {"title": "Revenue by month", "chart_src": PNG, "chart_id": "c0ffee00-0000-0000-0000-000000000000",
              "takeaways": ["Peak in August", "Flat in winter"]},
    "agenda": {"title": "Agenda", "items": ["Results", "Plans", "Risks", "Questions"]},
    "actions": {"title": "Next steps", "actions": [{"action": "Hire two reps", "owner": "Sok", "when": "Nov"},
                                                   {"action": "Launch pricing page", "owner": "Mony", "when": "Dec"}]},
    "closing": {"title": "Thank you", "subtitle": "hello@example.com"},
    "team": {"title": "Leadership", "people": [{"name": n, "role": "Lead"} for n in ("Dara Sok", "Vy Chan", "Lina Mao")]},
}


def build(design, theme="office", **extra):
    return D.build({"design": design, **SAMPLES[design], **extra}, D.palette_for({"themeId": theme}))


def test_every_design_has_a_sample_and_a_content_note():
    assert set(SAMPLES) == set(D.DESIGNS) == set(D.CONTENT)


@pytest.mark.parametrize("theme", ["office", "midnight"])
@pytest.mark.parametrize("design", sorted(D.DESIGNS))
def test_every_design_stays_inside_the_frame_and_its_text_fits(design, theme):
    slide = build(design, theme)
    assert slide["design"] == design and slide["elements"]
    for e in slide["elements"]:
        x, y, w, h = e["x"], e["y"], e["w"], e["h"]
        if e.get("rotation") in (90, -90, 270):  # drawn turned about its centre
            x, y, w, h = x + (w - h) / 2, y + (h - w) / 2, h, w
        assert x >= -0.5 and y >= -0.5, (design, e)
        assert x + w <= D.W + 0.5 and y + h <= D.H + 0.5, (design, e)
        if e["kind"] == "text" and e.get("text"):
            st = e.get("style") or {}
            assert SB.fits(e["text"], e["w"], e["h"], st.get("fontSize", 18), bool(st.get("bold")), bool(st.get("bullets"))), (design, e["text"])


@pytest.mark.parametrize("theme", ["office", "midnight", "ocean", "paper", "forest", "angkor"])
def test_text_on_every_theme_is_readable(theme):
    p = D.palette_for({"themeId": theme})
    assert D.contrast(p.title, p.bg) >= 4.5
    assert D.contrast(p.text, p.bg) >= 4.5
    assert D.contrast(p.on_accent, p.accent) >= 3


def test_the_brand_colours_the_slide():
    brand = {"name": "Shop", "accent": "#c2410c", "background": "#ffffff", "title": "#111111", "text": "#333333",
             "headingFont": "Inter", "bodyFont": "Inter"}
    slide = D.build({"design": "process", **SAMPLES["process"]}, D.palette_for({"themeId": "brand", "brand": brand}))
    fills = {e.get("fill", "").lower() for e in slide["elements"] if e["kind"] == "shape"}
    assert any(f.startswith("#c2410c") for f in fills)


def test_names_and_aliases_resolve_and_unknown_falls_back_to_bullets():
    assert D.design_name("KPIs") == "big_number" and D.design_name("two-column") == "comparison"
    assert D.design_name("nonsense") is None
    assert D.build({"design": "nonsense", "title": "Hi", "bullets": ["a"]}, D.palette_for({}))["design"] == "bullets"


def test_icons_are_found_by_near_name_and_drawn_as_svg_in_the_colour():
    assert len(D.icon_names()) > 100
    assert D.icon_name("chart-column") == "chart-column" and D.icon_name("rockets") == "rocket"
    pic = D.icon("users", 0, 0, 48, "#0f766e")
    assert pic["kind"] == "image" and pic["icon"] == "users"
    svg = base64.b64decode(pic["src"].split(",", 1)[1]).decode()
    assert svg.startswith("<svg") and "#0f766e" in svg


def test_short_content_is_centred_in_the_content_area():
    slide = D.build({"design": "agenda", "title": "Agenda", "items": ["One", "Two"]}, D.palette_for({}))
    body = [e for e in slide["elements"] if e.get("placeholder") != "title" and e["y"] > D.TITLE_Y + D.TITLE_H + 12]
    top, bottom = min(e["y"] for e in body), max(e["y"] + e["h"] for e in body)
    assert top - D.CT > 20 and D.CB - bottom > 20


def test_a_chart_slide_keeps_its_chart_id_for_refreshing():
    pic = [e for e in build("chart")["elements"] if e["kind"] == "image"]
    assert pic and pic[0]["chartId"] == SAMPLES["chart"]["chart_id"]


def test_new_presentation_lays_out_designed_and_plain_slides():
    body = SB.new_presentation([{"design": "title", **SAMPLES["title"]}, {"title": "Plain", "bullets": ["a", "b"]},
                                {"design": "timeline", **SAMPLES["timeline"]}], "midnight")
    assert [s.get("design") for s in body["slides"]] == ["title", None, "timeline"]
    assert SB.outline(body)[2]["design"] == "timeline"


def test_redesigning_a_slide_keeps_its_id_and_notes():
    body = SB.new_presentation([{"title": "Roadmap", "bullets": ["Q1", "Q2"], "notes": "Say it slowly"}])
    sid = body["slides"][0]["id"]
    after, _, changes = apply_slide_operations(body, "Deck", [
        {"op": "update_slide", "number": 1, "slide": {"design": "timeline", **SAMPLES["timeline"]}}])
    slide = after["slides"][0]
    assert slide["id"] == sid and slide["design"] == "timeline" and slide["notes"] == "Say it slowly"
    assert any("timeline" in c for c in changes)


def test_icon_and_table_elements_are_added_by_name_and_rows():
    body = SB.new_presentation([{"title": "One"}])
    after, _, _ = apply_slide_operations(body, "Deck", [
        {"op": "add_element", "number": 1, "element": {"kind": "icon", "icon": "rocket", "x": 40, "y": 40, "w": 64, "h": 64}},
        {"op": "add_element", "number": 1, "element": {"kind": "table", "x": 40, "y": 140, "w": 500, "h": 160,
                                                        "rows": [["Region", "Revenue"], ["North", "$1M"]], "header": True}}])
    icon, table = after["slides"][0]["elements"][-2:]
    assert icon["kind"] == "image" and icon["icon"] == "rocket"
    assert table["kind"] == "table" and table["text"] == "Region\tRevenue\nNorth\t$1M"
    with pytest.raises(Exception):
        apply_slide_operations(body, "Deck", [{"op": "add_element", "number": 1, "element": {"kind": "icon", "icon": "zzzzqqq"}}])


def test_the_preview_never_searches_for_pictures():
    ops = [{"op": "add_element", "number": 1, "element": {"kind": "image", "src": {"search": "rice field"}}}]
    previewed = _preview_ops(ops)
    assert isinstance(previewed[0]["element"]["src"], str) and isinstance(ops[0]["element"]["src"], dict)


CALLER = ToolCaller(user_id="u1", organization_id="o1")


def test_pictures_are_found_before_layout_and_credited_in_the_notes(monkeypatch):
    seen = []

    async def fake_search(caller, text, orientation):
        seen.append((text, orientation))
        return {"src": PNG, "credit": "Photo by A (CC BY)"} if text != "nothing" else None

    monkeypatch.setattr(P, "_RESOLVERS", {"search": fake_search})
    specs = [{"design": "image_text", "title": "Farm", "image": {"search": "rice field"}},
             {"design": "team", "title": "Team", "people": [{"name": "A", "photo": {"search": "nothing"}}]},
             {"design": "quote", "quote": "Hi", "image": "https://example.com/x.png"}]
    missing = asyncio.run(P.resolve(specs, CALLER, None))
    assert specs[0]["image"] == PNG and "Photo by A (CC BY)" in specs[0]["notes"]
    assert "photo" not in specs[1]["people"][0] and missing == ["search: nothing"]
    assert "image" not in specs[2]  # a remote address is never fetched by the layout
    assert seen == [("rice field", "portrait"), ("nothing", "square")]


def test_without_a_picture_source_requests_are_dropped_not_failed(monkeypatch):
    monkeypatch.setattr(P, "_RESOLVERS", {})
    monkeypatch.setattr(P, "_load_enterprise", lambda: None)
    specs = [{"design": "image_text", "title": "Farm", "image": {"generate": "a rice field at dawn"}}]
    assert asyncio.run(P.resolve(specs, CALLER, None)) == ["generate: a rice field at dawn"]
    assert "image" not in specs[0]


def _template():
    from src.modules.office_files import slide_template as T

    bar = {"id": "bar", "kind": "shape", "shape": "rect", "x": 0, "y": 0, "w": 960, "h": 12, "fill": "#c2410c", "text": ""}
    band = {"id": "band", "kind": "image", "src": PNG, "x": 0, "y": 500, "w": 960, "h": 40}
    words = {"id": "t", "kind": "text", "text": "Company title", "x": 40, "y": 40, "w": 600, "h": 80, "placeholder": "title"}
    brand = {"name": "Co", "accent": "#c2410c", "background": "#fffaf5", "title": "#3b1d0f", "text": "#3b1d0f",
             "headingFont": "Lora", "bodyFont": "Inter"}
    body = {"themeId": "brand", "brand": brand, "slides": [
        {"id": "a", "layout": "title", "background": "#3b1d0f", "elements": [bar, words]},
        {"id": "b", "layout": "title-content", "elements": [band, words]}]}
    return T, T.template_look(body), brand


def test_a_company_template_dresses_new_slides_in_its_look():
    T, look, brand = _template()
    assert [e["id"] for e in look["title"]["elements"]] == ["bar"] and look["title"]["background"] == "#3b1d0f"
    assert [e["id"] for e in look["content"]["elements"]] == ["band"]  # text never counts as decoration
    assert T.look_brand(look, None) == {"theme_id": "brand", "brand": brand}  # the template's own colours win
    body = SB.new_presentation([{"design": "title", "title": "Q3"}, {"design": "agenda", "title": "Agenda", "items": ["A"]}],
                               "brand", brand, look)
    cover, agenda = body["slides"]
    assert cover["elements"][0]["fill"] == "#c2410c" and cover["elements"][0]["decor"] and cover["background"] == "#3b1d0f"
    assert agenda["elements"][0]["kind"] == "image" and agenda["elements"][0]["decor"]
    assert cover["elements"][0]["id"] != "bar"  # copies, never shared ids


def test_slides_added_later_keep_the_template_look():
    T, look, brand = _template()
    body = SB.new_presentation([{"design": "title", "title": "Q3"}, {"design": "agenda", "title": "Agenda", "items": ["A"]}],
                               "brand", brand, look)
    after, _, _ = apply_slide_operations(body, "Deck", [
        {"op": "add_slide", "slide": {"design": "process", "title": "Steps", "steps": [{"label": "One"}, {"label": "Two"}, {"label": "Three"}]}}])
    assert after["slides"][-1]["elements"][0].get("decor")
    plain = SB.new_presentation([{"design": "agenda", "title": "Agenda", "items": ["A"]}])
    assert T.look_of_deck(plain) is None  # decks without a template stay as designed


def test_the_template_setting_is_a_presentation_id():
    B = pytest.importorskip("ee.modules.organizations.brand")
    brand, _ = B.clean({"slides_template": "0b5e2a8c-3c2f-4b7e-9a51-2f0c8d1e7a10"})
    assert brand == {"slides_template": "0b5e2a8c-3c2f-4b7e-9a51-2f0c8d1e7a10"}
    with pytest.raises(ValueError):
        B.clean({"slides_template": "https://example.com/t.pptx"})
    assert B.clean({"slides_template": None})[0] == {"slides_template": None}


@pytest.mark.parametrize("design", sorted(D.DESIGNS))
def test_any_slide_can_be_redesigned_from_its_own_words(design):
    points = ["Plan: agree the goal", "Do: run the pilot", "Check: read the numbers", "Act: roll it out"]
    content = D.content_from(design, "How we improve", points)
    slide = D.build({**content, "design": design}, D.palette_for({}))
    assert slide["design"] == design and slide["elements"]
    if design not in ("quote",):
        assert "How we improve" in str(slide["elements"])
    assert D._split("Plan: agree the goal") == ("Plan", "agree the goal") and D._split("Just words") == ("Just words", "")


def test_office_catalogue_and_precedence():
    import json
    from pathlib import Path

    from src.modules.office_files.office_designs import CATALOG, choice

    web = Path(__file__).resolve().parents[4] / "client/src/lib/office/officeDesigns.json"
    assert list(CATALOG.values()) == json.loads(web.read_text())
    assert choice("Blue Pulse [Office design: iris]", "brief") == "iris"
    assert choice("Use Board Brief", "iris") == "brief"
    assert choice("", "missing") == "classic"


@pytest.mark.parametrize("template", ["brief", "pulse", "iris", "orbit"])
@pytest.mark.parametrize("layout", sorted(D.DESIGNS))
def test_office_templates(layout, template):
    from src.modules.office_files.office_designs import CATALOG, restyle

    p = CATALOG[template]
    assert D.contrast(p["ink"], p["paper"]) >= 4.5
    assert D.contrast(p["accent"], "#ffffff") >= 4.5
    body = SB.new_presentation([{"design": layout, **SAMPLES[layout], "notes": "Keep me"}], template=template)
    slide = body["slides"][0]
    for e in slide["elements"]:
        x, y, w, h = e["x"], e["y"], e["w"], e["h"]
        if e.get("rotation") in (90, -90, 270):
            x, y, w, h = x + (w - h) / 2, y + (h - w) / 2, h, w
        assert min(x, y) >= -0.5
        assert x + w <= 960.5
        assert y + h <= 540.5
        if e["kind"] == "text" and e.get("text"):
            st = e["style"]
            assert SB.fits(e["text"], e["w"], e["h"], st["fontSize"], st["bold"], st["bullets"])
    words = [e["text"] for e in slide["elements"] if e.get("text")]
    restyle(body, CATALOG["iris"])
    assert slide["notes"] == "Keep me"
    assert words == [e["text"] for e in slide["elements"] if e.get("text")]


@pytest.mark.parametrize("template", ["brief", "pulse", "iris", "orbit"])
@pytest.mark.parametrize("count", range(1, 7))
def test_office_long_and_khmer(template, count):
    specs = [
        {"design": "process", "title": "How to plan and measure the customer experience " * 3,
         "steps": [{"label": f"Phase {i}", "detail": DETAIL} for i in range(count)]},
        {"design": "big_number", "title": "លទ្ធផលប្រចាំខែ",
         "stats": [{"label": "ការលក់", "value": str(i)} for i in range(count)]},
    ]
    first, second = SB.new_presentation(specs, template=template)["slides"]
    assert any(e["style"].get("fontFamily") == "Kantumruy Pro" for e in second["elements"])
    for slide in (first, second):
        for e in slide["elements"]:
            assert 0 <= e["x"] <= 960.1 - e["w"]
            assert 0 <= e["y"] <= 540.1 - e["h"]
            if e.get("text"):
                assert SB.fits(e["text"], e["w"], e["h"], e["style"]["fontSize"], e["style"]["bold"])


def test_explicit_design_applies_to_theme_operations():
    from src.modules.office_files.agent_tools import _design_ops

    caller = ToolCaller(user_id="demo", organization_id=None, office_goal="Use Blue Pulse")
    ops = _design_ops(caller, [{"op": "set_theme", "template": "iris", "theme": "brand"}])
    body = SB.new_presentation([{"title": "Report", "notes": "Keep"}])
    result, _, _ = apply_slide_operations(body, "Report", ops)
    assert result["template"] == "pulse"
    assert result["slides"][0]["notes"] == "Keep"
