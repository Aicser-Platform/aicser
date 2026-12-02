"""Docs and Slides tools against the real database: Markdown in and out, section edits, slide edits,
a version before every change, undo, and the same access rules as the apps."""

from __future__ import annotations

import uuid

import pytest
from fastapi import HTTPException

from src.core.tool_registry import ToolCaller, ToolError, ToolTier, get_undo, load_registered_tools
from src.modules.office_files import agent_tools as A
from src.modules.office_files import router as R

ME = str(uuid.uuid4())
ORG = str(uuid.uuid4())
CALLER = ToolCaller(user_id=ME, organization_id=ORG, run_id="run-1")

REPORT = """# Q3 review

Revenue grew **12%**.

## Highlights
- Asia up 11%
- Churn down

## Risks
Supply delays.

## Next steps
1. Expand in Vietnam
"""


@pytest.fixture
def access(monkeypatch):
    """The owner is ME; `roles` gives other people a share role."""
    roles = {}

    async def ids(_db, user_id):
        return {str(user_id)}

    async def role(_db, f, ids_):
        if str(f.user_id) in ids_:
            return "owner"
        return next((roles[i] for i in ids_ if i in roles), None)

    async def allowed(*a, **k):
        return None

    monkeypatch.setattr(R.sharing, "user_ids", ids)
    monkeypatch.setattr(R.sharing, "my_role", role)
    monkeypatch.setattr(R, "require_permission", allowed)
    return roles


def test_the_tools_are_registered_with_the_right_effects():
    reg = load_registered_tools()
    tiers = {n: reg.get(n).tier for n in ("docs_create", "docs_read", "docs_edit", "slides_create", "slides_read",
                                          "slides_edit", "office_file_versions", "office_restore_version")}
    assert tiers["docs_read"] == tiers["slides_read"] == tiers["office_file_versions"] == ToolTier.READ
    assert tiers["docs_create"] == tiers["slides_create"] == ToolTier.WORKSPACE
    assert tiers["docs_edit"] == tiers["slides_edit"] == tiers["office_restore_version"] == ToolTier.INTERNAL
    assert reg.get("docs_edit").preview is not None and reg.get("slides_edit").preview is not None
    assert get_undo(A._UNDO) is A.restore_version


@pytest.mark.asyncio
async def test_a_document_is_written_and_read_back_as_markdown(access):
    made = await A.docs_create(CALLER, {"title": "Q3 review", "markdown": REPORT})
    assert made["url"] == f"/docs/{made['file_id']}"
    assert [h["text"] for h in made["outline"]] == ["Q3 review", "Highlights", "Risks", "Next steps"]
    read = await A.docs_read(CALLER, {"file_id": made["file_id"]})
    assert read["role"] == "owner" and "**12%**" in read["markdown"] and "- Asia up 11%" in read["markdown"]
    assert read["words"] == made["words"] > 10


@pytest.mark.asyncio
async def test_section_edits_keep_a_version_and_undo_restores_it(access):
    fid = (await A.docs_create(CALLER, {"title": "Q3 review", "markdown": REPORT}))["file_id"]
    edited = await A.docs_edit(CALLER, {"file_id": fid, "operations": [
        {"op": "replace_section", "heading": "Risks", "markdown": "Supply delays are **resolved**."},
        {"op": "insert_after_heading", "heading": "Highlights", "markdown": "- EU flat"},
        {"op": "append", "markdown": "## Appendix\nMethod notes."},
        {"op": "replace_text", "find": "Vietnam", "replace": "Vietnam and Thailand"},
        {"op": "set_title", "title": "Q3 review (final)"},
    ]})
    assert len(edited["changes"]) == 5 and edited["version"] == 2
    text = (await A.docs_read(CALLER, {"file_id": fid}))["markdown"]
    assert "**resolved**" in text and "Supply delays." not in text
    assert text.index("- EU flat") < text.index("## Risks")  # at the end of Highlights, before Risks
    assert text.rstrip().endswith("Method notes.") and "Vietnam and Thailand" in text
    assert (await A.docs_read(CALLER, {"file_id": fid}))["title"] == "Q3 review (final)"

    versions = await A.office_versions(CALLER, {"file_id": fid})
    assert versions["versions"][0]["version"] == 1 and "Rewrote the section" in versions["versions"][0]["summary"]
    assert versions["versions"][0]["source"] == "agent"

    undo = edited["undo"]
    await get_undo(undo["handler"])(CALLER, undo["args"])
    back = await A.docs_read(CALLER, {"file_id": fid})
    assert back["title"] == "Q3 review" and "Supply delays." in back["markdown"] and back["version"] == 3
    after_undo = await A.office_versions(CALLER, {"file_id": fid})
    assert after_undo["versions"][0]["source"] == "restore"  # the undone state is kept too


@pytest.mark.asyncio
async def test_unknown_or_ambiguous_sections_explain_themselves(access):
    fid = (await A.docs_create(CALLER, {"title": "Doc", "markdown": "# One\n\n## Plan A\n\n## Plan B\n"}))["file_id"]
    with pytest.raises(ToolError, match='No heading "Budget". Headings: "One", "Plan A", "Plan B"'):
        await A.docs_edit(CALLER, {"file_id": fid, "operations": [{"op": "delete_section", "heading": "Budget"}]})
    with pytest.raises(ToolError, match="several headings"):
        await A.docs_edit(CALLER, {"file_id": fid, "operations": [{"op": "delete_section", "heading": "Plan"}]})
    with pytest.raises(ToolError, match="isn't in the document"):
        await A.docs_edit(CALLER, {"file_id": fid, "operations": [{"op": "replace_text", "find": "zzz", "replace": "y"}]})
    assert (await A.docs_read(CALLER, {"file_id": fid}))["version"] == 1  # nothing saved


@pytest.mark.asyncio
async def test_preview_shows_the_change_without_saving(access):
    fid = (await A.docs_create(CALLER, {"title": "Q3", "markdown": REPORT}))["file_id"]
    preview = await A.preview_docs_edit(CALLER, {"file_id": fid, "operations": [
        {"op": "delete_section", "heading": "Risks"}]})
    assert preview["changes"][0]["field"] == 'Removed the section "Risks"'
    assert (await A.docs_read(CALLER, {"file_id": fid}))["version"] == 1


@pytest.mark.asyncio
async def test_the_apps_access_rules_apply(access):
    fid = (await A.docs_create(CALLER, {"title": "Mine", "markdown": "# Mine"}))["file_id"]
    someone = ToolCaller(user_id=str(uuid.uuid4()), organization_id=ORG)
    with pytest.raises(ToolError, match="not found"):
        await A.docs_read(someone, {"file_id": fid})
    access[someone.user_id] = "view"
    assert (await A.docs_read(someone, {"file_id": fid}))["role"] == "view"
    with pytest.raises(ToolError, match="Make a copy"):
        await A.docs_edit(someone, {"file_id": fid, "operations": [{"op": "append", "markdown": "x"}]})
    with pytest.raises(ToolError, match="not a presentation"):
        await A.slides_read(CALLER, {"file_id": fid})


@pytest.mark.asyncio
async def test_an_open_editor_saving_an_old_version_is_told_to_reload(access):
    """The agent's change bumps the version, so the editor's next autosave can't overwrite it."""
    from src.modules.data.services.governed_sql import Caller
    from src.modules.office_files.schemas import OfficeFileUpdate
    from src.db.session import async_session

    fid = (await A.docs_create(CALLER, {"title": "Live", "markdown": "# Live"}))["file_id"]
    await A.docs_edit(CALLER, {"file_id": fid, "operations": [{"op": "append", "markdown": "From the agent."}]})
    async with async_session() as db:
        with pytest.raises(HTTPException) as stale:
            await R.update_file(fid, OfficeFileUpdate(version=1, body={"content": {"type": "doc"}}),
                                current_token={"sub": ME, "organization_id": ORG}, db=db)
    assert stale.value.status_code == 409


@pytest.mark.asyncio
async def test_a_presentation_is_built_read_and_edited_slide_by_slide(access):
    made = await A.slides_create(CALLER, {"title": "Board update", "theme": "ocean", "slides": [
        {"title": "Board update", "subtitle": "November"},
        {"title": "Results", "bullets": ["Revenue +12%", "Churn 2.1%"], "notes": "Lead with revenue."},
        {"title": "Asia vs EU", "bullets": ["Asia +11%"], "right_bullets": ["EU flat"]},
    ]})
    assert made["slides"] == 3 and made["theme"] == "ocean" and made["url"].startswith("/slides/")
    outline = (await A.slides_read(CALLER, {"file_id": made["file_id"]}))["slides"]
    assert [s["layout"] for s in outline] == ["title", "title-content", "two-content"]
    assert outline[1]["bullets"] == ["Revenue +12%", "Churn 2.1%"] and outline[1]["notes"] == "Lead with revenue."
    assert outline[2]["right_bullets"] == ["EU flat"]

    edited = await A.slides_edit(CALLER, {"file_id": made["file_id"], "operations": [
        {"op": "add_slide", "position": 2, "slide": {"layout": "section", "title": "Part 1"}},
        {"op": "update_slide", "number": 3, "slide": {"bullets": ["Revenue +13%", "Churn 2.0%"]}},
        {"op": "set_notes", "number": 4, "notes": "Compare regions."},
        {"op": "move_slide", "from": 4, "to": 1},
        {"op": "delete_slide", "number": 2},
        {"op": "set_theme", "theme": "not-a-theme"},
    ]})
    after = edited["slides"]
    assert [s["title"] for s in after] == ["Asia vs EU", "Part 1", "Results"]
    assert after[2]["bullets"] == ["Revenue +13%", "Churn 2.0%"] and after[0]["notes"] == "Compare regions."
    assert (await A.slides_read(CALLER, {"file_id": made["file_id"]}))["theme"] == "ocean"  # unknown theme ignored

    await get_undo(edited["undo"]["handler"])(CALLER, edited["undo"]["args"])
    restored = (await A.slides_read(CALLER, {"file_id": made["file_id"]}))["slides"]
    assert [s["title"] for s in restored] == ["Board update", "Results", "Asia vs EU"]


@pytest.mark.asyncio
async def test_slide_numbers_out_of_range_are_refused(access):
    fid = (await A.slides_create(CALLER, {"title": "Deck", "slides": [{"title": "Only"}]}))["file_id"]
    with pytest.raises(ToolError, match="There is no slide 3; the presentation has 1"):
        await A.slides_edit(CALLER, {"file_id": fid, "operations": [{"op": "update_slide", "number": 3, "slide": {}}]})
    with pytest.raises(ToolError, match="at least one slide"):
        await A.slides_edit(CALLER, {"file_id": fid, "operations": [{"op": "delete_slide", "number": 1}]})
