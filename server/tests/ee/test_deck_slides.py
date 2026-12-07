"""An analysis deck's checked plan also becomes a Slides file people can edit."""

import asyncio
import base64

import pytest

DS = pytest.importorskip("ee.modules.ai.services.deck_slides")

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")

PLAN = {"title": "Q3 loan book", "subtitle": "Board · October", "slides": [
    {"layout": "cover", "title": "Q3 loan book", "notes": "Welcome."},
    {"layout": "executive_summary", "title": "Overdue loans doubled in Kampot", "bullets": ["12 of 90 overdue"],
     "notes": "Lead with Kampot."},
    {"layout": "chart", "title": "Kampot drives the rise", "chart": 0, "bullets": ["Kampot 7 of 12"], "notes": "Show it."},
    {"layout": "two_column", "title": "Before and after", "left_title": "Q2", "left": ["6 overdue"],
     "right_title": "Q3", "right": ["12 overdue"], "notes": "Compare."},
    {"layout": "recommendations", "title": "Three moves", "items": [
        {"action": "Call Kampot borrowers weekly", "owner": "Branch lead", "when": "November"}], "notes": "Ask."},
    {"layout": "section", "title": "Appendix", "notes": ""},
]}


def test_plan_layouts_map_to_slide_designs():
    specs = DS.plan_to_specs(PLAN)
    assert [s["design"] for s in specs] == ["title", "bullets", "chart", "comparison", "actions", "section"]
    assert specs[0]["subtitle"] == "Board · October" and specs[2]["_chart"] == 0
    assert specs[2]["takeaways"] == ["Kampot 7 of 12"]
    assert specs[3]["columns"][0] == {"heading": "Q2", "points": ["6 overdue"]}
    assert specs[4]["actions"][0]["action"] == "Call Kampot borrowers weekly" and specs[4]["actions"][0]["owner"] == "Branch lead"
    assert all("notes" in s for s in specs)


def test_key_numbers_agenda_and_roadmap_get_their_designs():
    plan = {"title": "T", "kpis": [{"label": "Overdue", "value": "12", "delta": "+6"}], "slides": [
        {"layout": "agenda", "title": "Agenda"},
        {"layout": "kpis", "title": "Numbers", "bullets": ["Kampot leads"]},
        {"layout": "roadmap", "title": "Plan", "items": [{"action": a, "when": w} for a, w in
                                                          (("Call", "Nov"), ("Visit", "Dec"), ("Review", "Jan"))]},
    ]}
    agenda, kpis, roadmap = DS.plan_to_specs(plan)
    assert agenda["design"] == "agenda" and agenda["items"] == ["Numbers", "Plan"]
    assert kpis["design"] == "big_number" and kpis["stats"] == [{"value": "12", "label": "Overdue", "detail": "+6"}]
    assert kpis["takeaway"] == "Kampot leads"
    assert roadmap["design"] == "timeline" and [e["when"] for e in roadmap["events"]] == ["Nov", "Dec", "Jan"]


def test_chart_slides_get_their_picture_beside_the_takeaways():
    body = DS.presentation(PLAN, [PNG])
    assert len(body["slides"]) == 6
    chart_slide = body["slides"][2]
    images = [e for e in chart_slide["elements"] if e["kind"] == "image"]
    bodies = [e for e in chart_slide["elements"] if e.get("placeholder") == "body"]
    assert len(images) == 1 and images[0]["src"].startswith("data:image/png;base64,")
    assert images[0]["x"] + images[0]["w"] <= bodies[0]["x"]  # picture left, takeaways right, no overlap
    assert chart_slide["notes"] == "Show it." and chart_slide["design"] == "chart"
    assert not [e for e in body["slides"][1]["elements"] if e["kind"] == "image"]
    no_picture = DS.presentation(PLAN, [])["slides"][2]  # no picture: the takeaways still make the slide
    assert no_picture["design"] == "bullets" and "Kampot 7 of 12" in str(no_picture["elements"])


def test_saved_for_the_person_in_their_brand(monkeypatch):
    from src.modules.office_files import agent_tools as OT
    from src.modules.office_files import brand as B

    made = {}

    class F:
        id, kind, title = "f1", "presentation", "Q3 loan book"

    async def fake_create(caller, kind, title, body, meta, project_id):
        made.update(caller=caller, kind=kind, title=title, body=body, meta=meta)
        return F()

    async def fake_brand(user_id, org_id):
        return {"name": "Bank", "accent": "#0057b8", "background": "#ffffff", "title": "#0b1f3a", "text": "#1f2937",
                "headingFont": "Inter", "bodyFont": "Inter"}

    monkeypatch.setattr(OT, "_create", fake_create)
    monkeypatch.setattr(B, "brand_theme", fake_brand)
    out = asyncio.run(DS.save_as_slides(PLAN, [PNG], {"user_id": "u1", "organization_id": "o1"}))
    assert out == {"file_id": "f1", "url": "/slides/f1", "title": "Q3 loan book"}
    assert made["caller"].user_id == "u1" and made["kind"] == "presentation"
    assert made["body"]["themeId"] == "brand" and made["body"]["brand"]["accent"] == "#0057b8"
    assert asyncio.run(DS.save_as_slides(PLAN, [PNG], {"organization_id": "o1"})) is None  # nobody to own it
