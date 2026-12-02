"""The baseline a newcomer gets from one prompt: decks shaped as a designer would before review, dashboards
made of the charts asked for, refining the task's own work without a second approval, step numbers that
survive two writers, and the eval's own checks reading real chart data."""

from __future__ import annotations

import types
from unittest.mock import AsyncMock

import pytest

from src.modules.office_files import slides_build as SB


# ── Decks ────────────────────────────────────────────────────────────────────────────────────────────

def test_a_slide_of_seven_bullets_becomes_two_even_slides_with_the_notes():
    bullets = [f"Point {i}" for i in range(1, 8)]
    body = SB.new_presentation([{"title": "Risks", "bullets": bullets, "notes": "Say why each matters."}])
    slides = body["slides"]
    assert len(slides) == 2
    outline = SB.outline(body)
    assert [len(s["bullets"]) for s in outline] == [4, 3]
    assert [s["title"] for s in outline] == ["Risks (1/2)", "Risks (2/2)"]
    assert all(s["notes"] == "Say why each matters." for s in outline)
    assert sum((s["bullets"] for s in outline), []) == bullets  # nothing lost, order kept


def test_five_bullets_and_two_column_slides_stay_as_written():
    five = SB.new_presentation([{"title": "Plan", "bullets": ["a", "b", "c", "d", "e"]}])
    assert len(five["slides"]) == 1 and SB.outline(five)[0]["title"] == "Plan"
    two = SB.new_presentation([{"title": "Compare", "bullets": list("abcdefg"), "right_bullets": ["x"]}])
    assert len(two["slides"]) == 1


def test_a_long_title_shrinks_to_fit_but_never_below_a_readable_size():
    long = ("Quarterly sales review: the evidence we have, its limits, what changed since the last meeting "
            "and the three decisions the board is asked to take")
    slide = SB.build_slide({"title": long, "bullets": ["one"]})
    title = next(e for e in slide["elements"] if e["placeholder"] == "title")
    size = title["style"]["fontSize"]
    # Too long for any readable size: it stops at the floor and the review asks for a shorter title.
    assert size == 26 and not SB.fits(long, title["w"], title["h"], size)
    short = SB.build_slide({"title": "Revenue", "bullets": ["one"]})
    assert next(e for e in short["elements"] if e["placeholder"] == "title")["style"]["fontSize"] == 34


def test_a_two_line_title_fits_its_box_at_a_readable_size():
    two_lines = "Stall-level opportunity sizing for the three Phnom Penh markets we surveyed this year"
    slide = SB.build_slide({"title": two_lines, "bullets": ["one"]})
    title = next(e for e in slide["elements"] if e["placeholder"] == "title")
    assert title["style"]["fontSize"] >= 26 and SB.fits(two_lines, title["w"], title["h"], title["style"]["fontSize"])
    body = next(e for e in slide["elements"] if e["placeholder"] == "body")
    assert title["y"] + title["h"] <= body["y"]  # the taller title never runs into the bullets


def test_adding_a_long_slide_through_an_edit_splits_it_too():
    from src.modules.office_files.agent_tools import apply_slide_operations

    body = SB.new_presentation([{"layout": "title", "title": "Deck"}])
    out, _title, changes = apply_slide_operations(body, "Deck", [
        {"op": "add_slide", "slide": {"title": "Steps", "bullets": [str(i) for i in range(11)]}}])
    assert len(out["slides"]) == 4  # the title slide, then 11 bullets as 4 + 4 + 3
    assert "split to five bullets each" in changes[0]


# ── Grounding: labels are not measured figures ───────────────────────────────────────────────────────

def test_a_version_label_is_not_a_figure_to_back():
    from src.modules.agent.grounding import _figures

    assert _figures("Version 1.0, step 2.00") == []
    assert [f[0] for f in _figures("Revenue was 1.5 million and 317,949 orders")]  # real figures still checked


# ── Dashboards made of the charts asked for ──────────────────────────────────────────────────────────

def test_charts_sit_two_to_a_row_and_an_odd_last_one_spans_it():
    from src.modules.ai.agent_actions import _grid

    assert _grid(3) == [{"x": 0, "y": 0, "w": 6, "h": 5}, {"x": 6, "y": 0, "w": 6, "h": 5},
                        {"x": 0, "y": 5, "w": 12, "h": 5}]
    assert _grid(2)[1] == {"x": 6, "y": 0, "w": 6, "h": 5}


@pytest.mark.asyncio
async def test_named_charts_go_to_the_exact_dashboard_not_a_generated_one(monkeypatch):
    from src.core.tool_registry import ToolCaller
    from src.modules.ai import agent_actions as A

    made = AsyncMock(return_value={"dashboard": {"id": "d1"}})
    generate = AsyncMock()
    monkeypatch.setattr(A, "_dashboard_of_charts", made)
    monkeypatch.setattr("ee.modules.ai.services.analyze_service.run_analyze_sync", generate)
    caller = ToolCaller(user_id="u1", organization_id="o1")
    await A.create_dashboard(caller, {"title": "Lending overview", "chart_ids": ["c1", "c2", "c1"]})
    made.assert_awaited_once()
    assert made.await_args.args[1:3] == ("Lending overview", ["c1", "c2"])  # in order, once each
    generate.assert_not_awaited()


@pytest.mark.asyncio
async def test_a_dashboard_needs_charts_or_a_description():
    from src.core.tool_registry import ToolCaller, ToolError
    from src.modules.ai.agent_actions import create_dashboard

    with pytest.raises(ToolError, match="chart_ids"):
        await create_dashboard(ToolCaller(user_id="u1", organization_id="o1"), {"title": "Empty"})


# ── Refining the task's own work ─────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_what_this_task_made_is_known_but_what_it_only_changed_is_not(monkeypatch):
    from src.modules.agent import loop as L

    deck, dash, other, chart = ("33d6fdd3-3bc2-4db3-ae15-b0d8cc22929e", "6f164724-e330-4f3c-ab15-a4a5efd356ca",
                                "11111111-2222-3333-4444-555555555555", "abcdefab-cdef-abcd-efab-cdefabcdefab")
    run = types.SimpleNamespace(outputs=[
        {"kind": "slides", "href": f"/slides/{deck}", "tool": "slides_create"},
        {"kind": "dashboard", "href": f"/dashboards?id={dash}"},
        {"kind": "chart", "id": chart},
        {"kind": "change", "href": f"/slides/{other}", "tool": "slides_edit"},
    ])
    monkeypatch.setattr(L.W, "get_run", AsyncMock(return_value=run))
    assert await L._made_here("r1") == {deck, dash, chart}


# ── Step numbers with two writers ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_a_step_number_another_writer_took_is_retried_with_the_next(monkeypatch):
    from sqlalchemy.exc import IntegrityError

    from src.modules.agent import workspace as W

    taken = {1}
    added = []

    class Session:
        def __init__(self):
            self.pending = None

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def execute(self, _stmt):
            # The first read is stale (another writer is about to take 2); the retry sees it.
            return types.SimpleNamespace(scalar_one=lambda: 1 if not added else max(taken))

        def add(self, step):
            self.pending = step

        async def commit(self):
            if self.pending.seq in taken | {2}:
                taken.add(2)
                added.append("collision")
                raise IntegrityError("insert", {}, Exception("uq_agent_run_steps_run_seq"))
            taken.add(self.pending.seq)

        async def rollback(self):
            pass

    monkeypatch.setattr(W, "async_session", Session)
    seq = await W.add_step("6360d069-90e5-4539-a020-1f2866cab97d", kind="note", summary="Resumed")
    assert seq == 3 and added == ["collision"]


# ── The eval reads charts as drawn ───────────────────────────────────────────────────────────────────

def test_the_eval_counts_a_drawn_charts_points():
    from src.modules.agent.evals.run_agent_eval import _rows

    assert _rows({"x": ["Jan", "Feb"], "series": [{"name": "Revenue", "data": [1, 2]}]}) == 2
    assert _rows({"value": 6558935.94, "y": [1, 2, 3]}) == 3
    assert _rows({"value": 0}) == 1
    assert _rows({"x": [], "y": [], "series": []}) == 0
    assert _rows({"rows": [{"a": 1}]}) == 1


# ── Apps made through their routes show as apps ──────────────────────────────────────────────────────

def test_an_app_made_through_its_route_is_a_card_on_the_run():
    from src.modules.agent.workspace import output_of

    made = output_of("apps__create_app", {"name": "Loans"},
                     {"status": 201, "data": {"id": "a1", "name": "Equipment loans", "spec": {"entities": []}}})
    assert made == {"kind": "app", "title": "Equipment loans", "href": "/apps?app=a1", "id": "a1",
                    "tool": "apps__create_app"}
    assert output_of("apps__create_app", {}, {"status": 400, "data": {"detail": "Give a template"}}) is None


def test_an_entity_is_found_by_the_words_people_use():
    from src.modules.apps.spec import normalize, parse

    app = parse(normalize({"name": "Loans", "entities": [
        {"name": "Equipment Loan", "fields": [{"name": "item", "type": "text"}]}]}))
    loan = app.entity("equipment_loan")
    assert loan and app.entity("Equipment Loan") is loan and app.entity("equipment loans") is loan
    assert app.entity("Borrower") is None


# ── Editing text quoted the way the document reads ───────────────────────────────────────────────────

def test_text_quoted_with_its_bold_part_is_found_and_keeps_its_formatting():
    from src.modules.office_files import markdown_doc as M
    from src.modules.office_files.agent_tools import apply_doc_operations

    doc = {"type": "doc", "content": M.markdown_to_blocks("- **At least annually:** Review each performing loan.")}
    out, _t, changes = apply_doc_operations(doc, "Policy", [{"op": "replace_text",
        "find": "**At least annually:** Review each performing loan",
        "replace": "**Every 12 months:** Review each performing loan"}])
    assert M.doc_to_markdown(out).strip() == "- **Every 12 months:** Review each performing loan."
    assert changes and changes[0].startswith("Replaced")


def test_text_added_at_the_end_goes_above_where_people_sign():
    from src.modules.office_files import markdown_doc as M
    from src.modules.office_files.agent_tools import apply_doc_operations
    from src.modules.office_files.fields import signature_fields

    doc = {"type": "doc", "content": M.markdown_to_blocks(
        "# Remote work policy\n\n## Eligibility\n\nStaff after probation.\n\n## Approval\n\n"
        "[[signature:owner-sign-01|Managing partner|sign]]")}
    assert signature_fields(doc)  # the place to sign is a real field
    out, _t, _c = apply_doc_operations(doc, "Policy", [{"op": "append", "markdown": "## Definitions\n\nA remote day is …"}])
    md = M.doc_to_markdown(out)
    assert md.index("## Definitions") < md.index("## Approval") < md.index("[[signature:")
    plain = {"type": "doc", "content": M.markdown_to_blocks("# Notes\n\nOne.")}
    out, _t, _c = apply_doc_operations(plain, "Notes", [{"op": "append", "markdown": "Two."}])
    assert M.doc_to_markdown(out).rstrip().endswith("Two.")


# ── Figures read as the work states them ─────────────────────────────────────────────────────────────

def test_changes_within_a_row_and_a_unit_stated_once_are_backed():
    from src.modules.agent.grounding import ground_answer

    rows = {"rows": [{"channel": "TikTok", "sales_25": 28171.0, "sales_26": 103283.59},
                     {"channel": "Facebook", "sales_25": 52000.0, "sales_26": 32900.0}]}
    text = ("TikTok: $103.3k vs $28.2k, up $75.1k (+266.6%).\n"
            "Channel sales, 2026 ($k, Jan–Oct)\nTikTok  103.3  ████\nFacebook  32.9  ██")
    assert ground_answer(text, [], [rows])["unverified"] == []
    assert ground_answer("Market of $1.51B", [], [rows])["unverified"] == ["$1.51B"[1:]]


def test_a_term_the_work_sets_is_not_a_figure_to_back():
    from src.modules.agent.grounding import _figures

    assert _figures("Run 90-day recovery tests on a 3-year plan") == []


# ── What the task made survives its history being folded ─────────────────────────────────────────────

def test_the_work_a_task_made_is_read_from_its_cards():
    from src.modules.agent.work_review import work_in_outputs

    sheet, deck = "b8db02d9-5405-4bc9-8b4b-bb910db6397e", "e0df81a0-dbc8-4ec2-b6d8-64d184414c0d"
    cards = [{"kind": "sheet", "tool": "create_sheet", "href": f"/sheets/{sheet}"},
             {"kind": "change", "tool": "write_sheet", "href": f"/sheets/{sheet}"},
             {"kind": "change", "tool": "slides_edit", "href": f"/slides/{deck}"},
             {"kind": "chart", "tool": "save_chart", "href": "/chart-designer?chart=x"}]
    assert work_in_outputs(cards) == [("sheet", sheet), ("deck", deck)]


# ── Optional context never holds a question up ───────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_slow_vocabulary_lookup_is_skipped_not_waited_for(monkeypatch):
    import asyncio

    from ee.modules.ai.nodes import graph_retrieval_node as G
    from ee.modules.ontology import service as O

    async def slow(*_a, **_k):
        await asyncio.sleep(5)
        return {"prompt_block": "late"}

    monkeypatch.setattr(O.ontology_service, "expand_for_question", slow)
    monkeypatch.setattr(G, "GRAPH_RETRIEVE_BUDGET_S", 0.2)

    class Session:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

    monkeypatch.setattr("src.db.session.async_session", Session)
    state = {"query": "Why did sales fall?", "organization_id": "o1", "user_id": "u1"}
    started = asyncio.get_event_loop().time()
    out = await G.graph_retrieval_node(state)
    assert asyncio.get_event_loop().time() - started < 1.5 and out["graph_context"] == ""


# ── An uploaded file is a table the agent can see ────────────────────────────────────────────────────

def test_a_single_uploaded_file_reads_as_one_table_and_its_settings_never_as_tables():
    from ee.modules.ai.utils.schema_for_llm import _extract_tables, has_usable_schema

    cols = [{"name": "date", "type": "date"}, {"name": "store", "type": "string"}]
    sg = {"columns": cols, "types": {"date": "date"}, "row_count": 2196, "storage": {"format": "parquet"}}
    assert _extract_tables(sg) == [{"name": "data", "columns": cols, "row_count": 2196}]
    stall = {**sg, "pii_policy": {"columns": ["phone"], "mode": "mask"}}
    assert [t["name"] for t in _extract_tables(stall)] == ["data"] and has_usable_schema(stall)
    old = {"loans": {"columns": cols}, "pii_policy": {"columns": ["x"]}}
    assert [t["name"] for t in _extract_tables(old)] == ["loans"]


def test_a_task_scheduled_through_its_route_is_a_card():
    from src.modules.agent.workspace import output_of

    made = output_of("agent__create_schedule", {}, {"status": 200, "data": {
        "id": "s1", "name": "Saturday store out-of-stock check", "frequency": "weekly", "weekday": 5}})
    assert made and made["kind"] == "automation" and made["title"] == "Saturday store out-of-stock check"


def test_a_wrap_up_that_restates_the_answer_is_not_added_again():
    from src.modules.agent.loop import kept_answer

    answer = ("Sales on 21 November were SGD 35,370, down SGD 4,012 (10.2%) from 14 November. Rice cookers were down "
              "SGD 2,848; in-store sales SGD 3,654. Tampines sold SGD 2,492 of rice cookers the week before.")
    wrap = "The findings: sales were SGD 35,370, down SGD 4,012 (10.2%); in-store SGD 3,654; Tampines SGD 0."
    assert kept_answer(answer, wrap) == answer
    more = "Also: Orchard fell SGD 911 and Woodlands SGD 553, while Jurong East rose SGD 882."
    assert kept_answer(answer, more) == f"{answer}\n\n{more}"


def test_a_wrap_up_that_revises_the_answer_replaces_it():
    # The first answer's product table was wrong; the wrap-up restated the totals with corrected product figures.
    # Both together read as two answers that disagree: the revision is the one shown.
    from src.modules.agent.loop import kept_answer

    answer = ("Sales were SGD 35,370 on Saturday, down SGD 4,012 (10.2%). Units fell from 588 to 550. Rice cookers "
              "-SGD 12,193, air fryers -SGD 11,610, sheet sets -SGD 5,520, knife sets -SGD 4,130. Tampines sold no "
              "rice cookers and had zero stock; most stores still had stock, so stock-outs explain only part.")
    wrap = ("Sales were SGD 35,370, compared with SGD 39,382, down SGD 4,012 (10.19%). Units fell from 588 to 550. "
            "Rice cookers were down SGD 2,193 and air fryers SGD 2,322.")
    assert kept_answer(answer, wrap) == wrap
