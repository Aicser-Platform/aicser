"""Decks planned from the request, held to the evidence, drawn in the brand."""

import asyncio
import struct
import zlib

from ee.modules.ai.services import deck_builder as B
from ee.modules.ai.services import deck_planner as P


def _png(w=40, h=20):
    raw = b"".join(b"\x00" + b"\x10\x80\xc0" * w for _ in range(h))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


CHARTS = [
    {"title": "Revenue by segment", "option": {"series": [{"type": "bar", "data": [4612, 1200, 800]}], "xAxis": {"data": ["VIP", "Mid", "Low"]}}},
    {"title": "Churn by tenure", "option": {"series": [{"type": "line", "data": [0.31, 0.12]}]}},
    {"title": "Unused chart", "option": {"series": [{"type": "pie", "data": [{"value": 5}]}]}},
]
CTX = {
    "query": "Customer analytics with actionable recommendations as a 20 page deck for leadership",
    "executive_summary": "VIP customers are 10% of customers and drive 46% of revenue. Churn is 31% in the first year.",
    "insights": [{"title": "VIP concentration", "description": "Top 10% drive 46% of revenue"}],
    "recommendations": [{"action": "Launch a VIP retention programme", "impact": "protect 46% of revenue"}],
    "query_result": [{"segment": "VIP", "revenue": 4612.4}],
}


def test_figures_must_come_from_the_analysis():
    facts = P.gather_facts(CTX, CHARTS)
    assert P._supported(46, facts["numbers"]) and P._supported(0.31 * 100, facts["numbers"])
    assert P._supported(4.6e3, facts["numbers"])        # $4.6K ≈ 4,612
    assert not P._supported(73, facts["numbers"])       # invented
    assert P._claimed_numbers("3 actions for 2026") == []  # counts and years aren't data claims


def test_plan_is_checked_before_drawing():
    raw = {
        "title": "Customer analytics", "requested_slides": 20,
        "slides": [
            {"layout": "executive_summary", "title": "VIPs drive 46% of revenue", "bullets": ["VIPs drive 46% of revenue", "Margin grew 73%"]},
            {"layout": "chart", "title": "Churn hits 31% in year one", "chart": 1, "bullets": ["31% churn in year one"]},
            {"layout": "chart", "title": "Made-up 88% uplift", "chart": 0, "bullets": []},
            {"layout": "chart", "title": "Ghost chart", "chart": 9},
            {"layout": "recommendations", "title": "Protect the VIP base", "items": [{"action": "Launch a VIP retention programme", "priority": "high"}, {"action": "Cut prices 50%"}]},
        ],
    }
    plan = P.check_plan(raw, P.gather_facts(CTX, CHARTS), CHARTS, CTX)
    s = plan["slides"]
    assert s[0]["layout"] == "cover"
    assert s[1]["bullets"] == ["VIPs drive 46% of revenue"]           # 73% dropped
    assert s[3]["title"] == "Revenue by segment"                       # unsupported 88% → topic
    assert not any(x.get("title") == "Ghost chart" for x in s)         # no chart, no content → gone
    assert [i["action"] for i in s[4]["items"]] == ["Launch a VIP retention programme"]
    assert any(x.get("exhibit") and x["chart"] == 2 for x in s)        # unused chart kept as exhibit
    assert s[-1]["layout"] == "appendix"
    assert plan["check"]["requested_slides"] == 20 and "20" in plan["check"]["shortfall"]
    assert plan["check"]["bullets_removed"] == 2 and plan["check"]["titles_softened"] == 1


def test_requested_length_only_raises_report_depth():
    assert P.tier_for_length(20, "standard") == "long"
    assert P.tier_for_length(10, "brief") == "standard"
    assert P.tier_for_length(5, "long") == "long"
    assert P.tier_for_length(None, "standard") == "standard"


def _plan():
    return P.check_plan({"title": "Customer analytics", "subtitle": "Q3 review", "audience": "Leadership", "slides": [
        {"layout": "cover", "title": "Customer analytics"},
        {"layout": "chart", "title": "VIPs drive 46% of revenue", "chart": 0, "bullets": ["Top 10% drive 46%"], "notes": "Say this."},
        {"layout": "recommendations", "title": "Protect the VIP base", "items": [{"action": "Launch a VIP retention programme", "priority": "high"}]},
        {"layout": "closing", "title": "Thank you"},
    ]}, P.gather_facts(CTX, CHARTS), CHARTS, CTX)


def test_one_deck_the_slides_file_and_the_download_are_the_same(monkeypatch, tmp_path):
    from ee.modules.ai.services import deck_slides as DS
    from ee.modules.ai.services import export_artifacts_service as E
    from src.modules.exports import slide_images as SI

    plan = _plan()
    seen = {}

    async def fake_plan(ctx, charts, brief=""):
        return plan

    async def fake_pngs(ctx, charts):
        return [_png() for _ in charts]

    async def fake_body(plan_, pngs, ctx):
        return DS.presentation(plan_, pngs, None)

    async def fake_pptx(body, title):
        seen["pptx_body"] = body
        return b"PK-pptx"

    async def fake_save(plan_, pngs, ctx, body=None):
        seen["slides_body"] = body
        return {"file_id": "f1", "url": "/slides/f1", "title": "Customer analytics"}

    monkeypatch.setattr(P, "plan_deck", fake_plan)
    monkeypatch.setattr(E, "chart_pngs", fake_pngs)
    monkeypatch.setattr(DS, "branded_presentation", fake_body)
    monkeypatch.setattr(DS, "save_as_slides", fake_save)
    monkeypatch.setattr(SI, "render_pptx", fake_pptx)
    monkeypatch.setattr(E, "_ARTIFACTS_ROOT", tmp_path)
    monkeypatch.setattr(E, "chart_options", lambda ctx: CHARTS)
    out = asyncio.run(E._generate_planned_deck({**CTX, "organization_id": "o1", "user_id": "u1"}))
    assert out["success"] and out["slides_file"]["file_id"] == "f1" and ".pptx" in out["message"]
    assert seen["pptx_body"] is seen["slides_body"]  # one presentation, two ways to open it
    designs = [s["design"] for s in seen["slides_body"]["slides"]]
    assert designs[0] == "title" and "chart" in designs and "actions" in designs
    assert any(s["notes"] == "Say this." for s in seen["slides_body"]["slides"])


def test_brand_palette_goes_onto_charts():
    opt = B.brand_chart_option({"series": []}, ["#ff6600", "#112233"], "Georgia")
    assert opt["color"] == ["#ff6600", "#112233"] and opt["textStyle"]["fontFamily"] == "Georgia"


def test_deliverable_runs_the_analysis_first_only_when_there_is_none(monkeypatch):
    import ee.modules.ai.kernel.capability_registry as reg
    from ee.modules.ai.nodes import skill_executor_node as X

    calls = []

    async def fake_report(ctx):
        calls.append(ctx["workflow_state"]["query"])
        ws = ctx["workflow_state"]
        ws.update({"report_sections": [{"title": "Churn", "status": "complete"}], "executive_summary": "done"})
        return {"success": True, "workflow_state": ws}

    async def quiet(*a, **k):
        return None

    monkeypatch.setattr(reg, "_exec_executive_report", fake_report)
    monkeypatch.setattr(X, "_emit_skill_step_event", quiet)
    services = {"multi_query_service": object(), "data_service": object()}

    state, ctx = {"query": "20 page deck", "data_source_id": "ds"}, dict(services)
    asyncio.run(X._ensure_analysis_for_deliverable(state, ctx, None))
    assert calls == ["20 page deck"] and ctx["report_sections"] and state["executive_summary"] == "done"

    asyncio.run(X._ensure_analysis_for_deliverable({"query": "q", "data_source_id": "ds"}, {**services, "query_result": [{"a": 1}]}, None))
    asyncio.run(X._ensure_analysis_for_deliverable({"query": "q"}, dict(services), None))  # no data source
    assert len(calls) == 1


def test_a_deck_without_data_states_no_figures():
    plan = P.check_plan({"title": "Retention strategy", "slides": [
        {"layout": "bullets", "title": "Churn costs firms 25% of revenue", "bullets": ["Segment customers by value", "Most firms lose 30% a year"]},
    ]}, P.gather_facts({}, []), [], {"query": "a retention strategy deck"})
    content = next(s for s in plan["slides"] if s["layout"] == "bullets")
    assert content["bullets"] == ["Segment customers by value"]
    assert "25" not in content["title"]
