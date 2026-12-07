"""Ask's Word/PDF come from the report's Docs document; decks have a plan even when the planner can't run."""

import asyncio

import pytest

from ee.modules.ai.services import export_artifacts_service as X

CTX = {
    "query": "Sales by region?",
    "executive_summary": "South leads.",
    "insights": [{"title": "South leads", "description": "5 vs 3"}, "North is flat"],
    "recommendations": [{"action": "Stock South", "owner": "Sales"}, "Review North"],
    "organization_id": "org-1",
    "conversation_id": "c-1",
}


def test_simple_plan_uses_only_what_the_analysis_says():
    plan = X._simple_plan(dict(CTX), [{"title": "Sales by region"}])
    layouts = [s["layout"] for s in plan["slides"]]
    assert layouts[0] == "cover" and "chart" in layouts and layouts[-1] == "recommendations"
    found = next(s for s in plan["slides"] if s["layout"] == "executive_summary")
    assert found["bullets"] == ["South leads", "North is flat"]
    recs = plan["slides"][-1]["items"]
    assert recs[0] == {"action": "Stock South", "owner": "Sales"} and recs[1] == {"action": "Review North"}


def test_simple_plan_with_nothing_to_say_is_none():
    assert X._simple_plan({"query": "x"}, []) is None


@pytest.fixture
def no_llm(monkeypatch, tmp_path):
    async def none(*a, **k):
        return None

    async def no_images(ctx):
        return []

    monkeypatch.setattr(X, "_llm_plan_report", none)
    monkeypatch.setattr(X, "_brand", none)
    monkeypatch.setattr(X, "chart_images", no_images)
    monkeypatch.setattr(X, "_artifact_dir", lambda org, conv: tmp_path)
    monkeypatch.setattr(X, "_write_artifact_index", lambda **k: None)
    monkeypatch.setattr(X, "_register_artifact", lambda org, conv, fn, mime, p: {"artifact_id": "a1", "filename": fn})


def test_report_document_carries_findings_and_recommendations(no_llm):
    title, body = asyncio.run(X._report_document(dict(CTX)))
    text = str(body["content"])
    assert title == "Sales by region?" and "South leads" in text and "Stock South" in text
    assert body["page"]["pageNumbers"] == "footer"


def test_word_comes_from_the_docs_editor_and_falls_back_when_no_browser(no_llm, monkeypatch):
    from src.modules.exports import slide_images as S

    seen = {}

    async def docx(body, title):
        seen["title"] = title
        return b"PK-docx"

    monkeypatch.setattr(S, "render_docx", docx)
    out = asyncio.run(X._report_from_docs(dict(CTX), "docx"))  # no user_id → no Docs file, still a download
    assert out["success"] and out["filename"].endswith(".docx") and seen["title"] == "Sales by region?"
    assert "doc_file" not in out

    async def nothing(body, title):
        return None

    monkeypatch.setattr(S, "render_doc_pdf", nothing)
    assert asyncio.run(X._report_from_docs(dict(CTX), "pdf")) is None
