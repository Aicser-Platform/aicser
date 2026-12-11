"""Unit tests for dashboard work_review checks, new output cards, and working_notes."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from ee.modules.agent import loop, work_review as WR, workspace as W


def test_dashboard_problems_catches_empty_untitled_and_overlapping_charts():
    assert "no charts" in WR.dashboard_problems({"charts": []})[0]

    problems = WR.dashboard_problems({
        "charts": [
            {"title": "Untitled", "layout": {"x": 0, "y": 0, "w": 6, "h": 4}},
            {"title": "NPL Trend", "row_count": 0, "layout": {"x": 3, "y": 0, "w": 6, "h": 4}},
        ]
    })
    assert any("generic title" in p for p in problems)
    assert any("0 rows" in p for p in problems)
    assert any("overlap" in p for p in problems)

    clean = WR.dashboard_problems({
        "charts": [
            {"title": "Total Loans", "row_count": 1, "layout": {"x": 0, "y": 0, "w": 6, "h": 4}},
            {"title": "NPL Trend", "row_count": 12, "layout": {"x": 6, "y": 0, "w": 6, "h": 4}},
        ]
    })
    assert clean == []


def test_work_in_outputs_tracks_dashboards():
    dash_id = "11111111-2222-3333-4444-555555555555"
    found = WR.work_in_outputs([
        {"tool": "create_dashboard", "href": f"/dashboards?id={dash_id}"},
        {"tool": "refine_dashboard", "href": f"/dashboards?id={dash_id}"},
    ])
    assert found == [("dashboard", dash_id)]


def test_output_of_extracts_report_refined_dashboard_and_image():
    rep = W.output_of(
        "create_report",
        {"request": "Q3 NPL"},
        {"report": {"title": "Q3 NPL Report", "conversationId": "c1", "messageId": "m1"}, "executive_summary": "NPL 5.8%"},
    )
    assert rep == {
        "kind": "report",
        "title": "Q3 NPL Report",
        "href": "/report/c1/m1",
        "summary": "NPL 5.8%",
        "tool": "create_report",
    }

    dash = W.output_of("refine_dashboard", {"title": "Ops"}, {"dashboard_id": "d-1", "href": "/dashboards?id=d-1"})
    assert dash == {"kind": "dashboard", "title": "Ops", "href": "/dashboards?id=d-1", "tool": "refine_dashboard"}

    img = W.output_of(
        "generate_image",
        {"prompt": "Modern fintech poster"},
        {"status": "ok", "prompt": "Modern fintech poster", "images": [{"url": "https://cdn.example.com/p.png"}]},
    )
    assert img == {"kind": "image", "title": "Modern fintech poster", "href": "https://cdn.example.com/p.png", "tool": "generate_image"}


@pytest.mark.asyncio
async def test_working_notes_roundtrip(monkeypatch):
    saved = {}

    async def fake_update_run(run_id, **kw):
        saved.update(kw)

    monkeypatch.setattr(W, "update_run", fake_update_run)
    run = SimpleNamespace(id="r1", context={})
    caller = SimpleNamespace(user_id="u1", organization_id="o1", project_id=None)

    res1, _ = await loop._runtime_tool(run, caller, "working_notes", {"action": "write", "content": "Key handle: result://2"})
    assert res1 == {"saved": True, "length": len("Key handle: result://2")}

    res2, _ = await loop._runtime_tool(run, caller, "working_notes", {"action": "append", "content": "NPL = 5.8%"})
    assert res2["saved"] is True

    read, _ = await loop._runtime_tool(run, caller, "working_notes", {"action": "read"})
    assert read["notes"] == "Key handle: result://2\nNPL = 5.8%"
