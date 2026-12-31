"""Work the agent made is reviewed against an expert's standard before it finishes."""

import asyncio
import json

import pytest

WR = pytest.importorskip("ee.modules.agent.work_review")


def _call(i, name, args):
    return {"role": "assistant", "content": None, "tool_calls": [
        {"id": f"c{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}


def _result(i, payload):
    return {"role": "tool", "tool_call_id": f"c{i}", "content": json.dumps(payload)}


def _messages():
    return [
        {"role": "user", "content": "Write a board pack on Q3 loans"},
        _call(1, "run_query", {"sql": "SELECT 1"}), _result(1, {"rows": [[120, 5106362]]}),
        _call(2, "docs_create", {"title": "Q3"}), _result(2, {"file_id": "d1", "title": "Q3"}),
        _call(3, "docs_read", {"file_id": "d1"}), _result(3, {"markdown": "Loans grew to 999,999"}),
        _call(4, "slides_edit", {"file_id": "s1"}), _result(4, {"error": "No slide 9"}),
        _call(5, "write_sheet", {"workbook_id": "w1"}), _result(5, {"cells_written": 4}),
        _call(6, "docs_edit", {"file_id": "d1"}), _result(6, {"file_id": "d1", "version": 3}),
    ]


def test_changed_work_lists_each_file_once_and_skips_failures():
    msgs = _messages()
    assert WR.changed_work(msgs) == [("document", "d1"), ("sheet", "w1")]  # the failed slides_edit isn't work
    assert WR.changed_work(msgs, since=len(msgs) - 2) == [("document", "d1")]  # only what changed since


def test_the_work_is_never_evidence_for_itself():
    texts = WR.evidence_texts(_messages())
    assert any("5106362" in t for t in texts)
    assert not any("999,999" in t for t in texts)  # docs_read shows the document itself


def test_deck_shape_problems():
    long_body = "\n".join(f"Point {i} with quite a lot of words that keep going and going" for i in range(9))
    body = {"slides": [
        {"layout": "title", "elements": [{"placeholder": "title", "text": "Q3", "x": 40, "y": 40, "w": 880, "h": 120,
                                           "style": {"fontSize": 40}}]},
        {"layout": "titleContent", "notes": "", "elements": [
            {"placeholder": "title", "text": "Loans", "x": 40, "y": 30, "w": 880, "h": 70, "style": {"fontSize": 32}},
            {"placeholder": "body", "text": long_body, "x": 40, "y": 120, "w": 880, "h": 200, "style": {"fontSize": 10}}]},
        {"layout": "titleContent", "notes": "Say this", "elements": [
            {"placeholder": "body", "text": "One\nTwo", "x": 40, "y": 120, "w": 880, "h": 360, "style": {"fontSize": 20}}]},
        {"layout": "titleContent", "notes": "Say this", "elements": [
            {"placeholder": "body", "text": "\n".join(long_body.split("\n")[:5]), "x": 40, "y": 120, "w": 880, "h": 120,
             "style": {"fontSize": 24}}]},
    ]}
    problems = WR.deck_problems(body)
    text = " ".join(problems)
    assert "Slide 2: 9 bullets" in text and "Slide 2: no speaker notes" in text and "too small" in text
    assert "Slide 4: the body text needs about" in text and "at 24 pt but its box holds 2" in text  # can't fit 120 px
    assert not any(p.startswith(("Slide 1", "Slide 3")) for p in problems)  # a title slide needs no notes


def test_a_long_deck_without_numbers_and_a_long_document_without_a_header():
    slides = [{"layout": "title", "elements": [{"text": "Q3", "style": {"fontSize": 40}, "x": 40, "y": 40, "w": 800, "h": 80}]}]
    slides += [{"layout": "blank", "notes": "Say this", "elements": []} for _ in range(2)]
    problems = WR.deck_problems({"slides": slides})
    assert any("no slide numbers" in p for p in problems)
    numbered = WR.deck_problems({"slides": slides, "footer": {"slideNumbers": True}})
    assert not any("no slide numbers" in p for p in numbered)
    prose = "# One\n\n# Two\n\n# Three\n\n# Four\n\n" + ("word " * 20)
    assert any("page numbers" in p for p in WR.document_problems(prose, {}))
    assert WR.document_problems(prose, {"pageNumbers": "footer", "header": "Q3"}) == []
    assert WR.document_problems("A short note.", {}) == []


def test_sheet_problems():
    sheet = {"sheets": [{"sheet": "Model", "rows": 80, "first_row": ["", ""], "frozen": {"rows": 0},
                         "error_cells": [{"cell": "C9", "shows": "#DIV/0!", "formula": "=B9/A9"}]},
                        {"sheet": "Empty", "empty": True}]}
    problems = WR.sheet_problems(sheet)
    assert any("C9 shows #DIV/0!" in p and "=B9/A9" in p for p in problems)
    assert any("first row is empty" in p for p in problems) and any("freeze the top row" in p for p in problems)


def test_figures_nothing_backs_up():
    out = WR.figure_problems("Loans reached $5.1M across 120 loans, up 37.4%.", ['{"rows": [[120, 5106362]]}'], [])
    assert len(out) == 1 and "37.4%" in out[0] and "5.1M" not in out[0]
    assert WR.figure_problems("Anything 42%", [], []) == []  # nothing read: nothing to check against


class _Model:
    def __init__(self, reply):
        self.reply, self.seen = reply, []

    async def generate_completion(self, **kw):
        self.seen.append(kw)
        return {"success": True, "content": self.reply}


def test_expert_review_and_note(monkeypatch):
    model = _Model(json.dumps({"kind": "board pack", "audience": "the board", "standards": ["Lead with the answer"],
                               "issues": [{"where": "Summary", "problem": "Opens with method, not the finding.",
                                           "fix": "State the Q3 result and its driver in the first sentence."}],
                               "ready": False}))
    monkeypatch.setattr("ee.modules.ai.services.model_tiering.resolve_model_for_node", lambda *a, **k: "m",
                        raising=False)

    async def fake_load(caller, kind, ident):
        return {"kind": kind, "id": ident, "title": "Q3", "text": "## Method\nWe queried…"}

    monkeypatch.setattr(WR, "load", fake_load)
    findings = asyncio.run(WR.review(model, None, "Board pack on Q3", [("document", "d1")], [], []))
    assert findings[0]["problems"] == ["Summary: Opens with method, not the finding. Fix: State the Q3 result and its "
                                       "driver in the first sentence."]
    assert model.seen[0]["response_format"] == {"type": "json_object"}
    assert "Board pack on Q3" in model.seen[0]["prompt"]
    note = WR.note(findings)
    assert note.startswith("[Note from Aicser]") and 'Document "Q3" (id d1):' in note

    ready = _Model(json.dumps({"issues": [], "ready": True}))
    assert asyncio.run(WR.review(ready, None, "x", [("document", "d1")], [], [])) == []


def test_review_gate_rounds(monkeypatch):
    loop = pytest.importorskip("ee.modules.agent.loop")

    class Run:
        id, goal = "r1", "Board pack"

    calls = []

    async def fake_review(llm, caller, request, work, evidence, results, **kw):
        calls.append(work)
        return [{"kind": "document", "id": "d1", "title": "Q3", "problems": ["Fix the summary."]}]

    async def no_arts(run_id):
        return []

    async def no_step(*a, **k):
        return None

    monkeypatch.setattr(WR, "review", fake_review)
    monkeypatch.setattr(loop.W, "list_artifacts", no_arts)
    monkeypatch.setattr(loop.W, "add_step", no_step)
    run, msgs = Run(), _messages()
    first = asyncio.run(loop._review_work(run, None, msgs, None))
    assert first and "Fix the summary." in first and calls == [[("document", "d1"), ("sheet", "w1")]]
    assert asyncio.run(loop._review_work(run, None, msgs, None)) is None  # nothing changed since the review
    msgs += [_call(7, "docs_edit", {"file_id": "d1"}), _result(7, {"file_id": "d1"})]
    assert asyncio.run(loop._review_work(run, None, msgs, None))  # changed again: reviewed again
    msgs += [_call(8, "docs_edit", {"file_id": "d1"}), _result(8, {"file_id": "d1"})]
    assert asyncio.run(loop._review_work(run, None, msgs, None)) is None  # rounds used up


def test_visual_review_looks_at_each_drawn_slide(monkeypatch):
    import src.modules.exports.slide_images as SI

    async def fake_render(body, **kw):
        return [b"\xff\xd8jpeg"] * 10  # ten slides drawn

    monkeypatch.setattr(SI, "render_slide_images", fake_render)

    class Seeing(_Model):
        available_models = {"text": {"model": "deepseek-v4-flash"}, "eyes": {"model": "x", "supports_vision": True}}
        default_model = "text"

    model = Seeing(json.dumps({"issues": [{"slide": 9, "problem": "Title runs off the right edge.",
                                           "fix": "Shorten it to one line."}]}))
    work = {"kind": "deck", "title": "Q3", "body": {"slides": [{}] * 10}}
    problems = asyncio.run(WR.visual_review(model, work))
    assert len(model.seen) == 2  # eight slides per look
    assert all(call["model_id"] == "eyes" for call in model.seen)  # the default can't see: one that can
    images = [p for p in model.seen[1]["messages"][1]["content"] if p["type"] == "image_url"]
    assert len(images) == 2 and images[0]["image_url"]["url"].startswith("data:image/jpeg;base64,")
    assert "Slide 9:" in [p["text"] for p in model.seen[1]["messages"][1]["content"] if p["type"] == "text"][1]
    assert problems[0] == "Slide 9 (as drawn): Title runs off the right edge. Fix: Shorten it to one line."

    class Blind(_Model):
        available_models = {"text": {"model": "deepseek-v4-flash"}}
        default_model = "text"

    assert asyncio.run(WR.visual_review(Blind("{}"), work)) == []  # no model can see: skipped
    assert asyncio.run(WR.visual_review(model, {"kind": "document", "body": {}})) == []

    async def no_browser(body, **kw):
        return []

    monkeypatch.setattr(SI, "render_slide_images", no_browser)
    assert asyncio.run(WR.visual_review(Seeing("{}"), work)) == []


def test_eval_judges_the_deliverable(monkeypatch):
    E = pytest.importorskip("ee.modules.agent.evals.run_agent_eval")
    import ee.modules.ai.services.litellm_service as L

    class Run:
        messages = [_call(1, "slides_create", {}), _result(1, {"file_id": "s1"})]

    async def fake_load(caller, kind, ident):
        return {"kind": "deck", "id": ident, "title": "Pitch", "text": "Problem\nSolution", "body": {"slides": [{}] * 6}}

    async def fake_review(llm, caller, request, work, evidence, results):
        return [{"kind": "deck", "id": "s1", "problems": ["a", "b", "c"]}]

    monkeypatch.setattr(WR, "load", fake_load)
    monkeypatch.setattr(WR, "review", fake_review)
    monkeypatch.setattr(L, "LiteLLMService", lambda: None)
    task = {"goal": "pitch", "expect_deliverable": {"kind": "deck", "min_slides": 10, "language": "km"}}
    out = asyncio.run(E.judge_deliverable(task, Run(), {"user_id": "u", "org": "o"}))
    assert "not written in Khmer" in out["problems"]
    assert "6 slides; asked for at least 10" in out["problems"]
    assert any(p.startswith("an expert would still fix 3 things") for p in out["problems"])
    assert out["summary"]["issues_left"] == ["a", "b", "c"]
    none = asyncio.run(E.judge_deliverable({"goal": "x", "expect_deliverable": {"kind": "sheet"}}, Run(),
                                           {"user_id": "u", "org": "o"}))
    assert none["problems"] == ["made no sheet"]


@pytest.mark.asyncio
async def test_a_dashboard_is_looked_at_as_drawn(monkeypatch):
    import io
    import types

    from PIL import Image

    from src.modules.agent import work_review as WR
    import src.modules.exports.dashboard_report as DR

    buf = io.BytesIO()
    Image.new("RGB", (2880, 1800), "white").save(buf, "PNG")

    async def picture(dashboard_id, user_id, org_id=None):
        assert (dashboard_id, user_id) == ("d1", "u1")
        return buf.getvalue()

    sent = {}

    class LLM:
        available_models = {"vision": {"model": "gpt-4o", "supports_vision": True}}
        default_model = "vision"

        async def generate_completion(self, **kw):
            sent.update(kw)
            return {"content": '{"issues": [{"where": "Revenue chart", "problem": "Labels overlap", "fix": "Rotate them"}]}'}

    monkeypatch.setattr(DR, "render_dashboard_picture", picture)
    caller = types.SimpleNamespace(user_id="u1", organization_id="o1")
    out = await WR.dashboard_visual_review(LLM(), caller, {"id": "d1", "title": "Sales"})
    assert out == ["Revenue chart (as drawn): Labels overlap Fix: Rotate them"]
    url = sent["messages"][1]["content"][1]["image_url"]["url"]
    assert url.startswith("data:image/jpeg;base64,")  # shrunk to a readable JPEG
