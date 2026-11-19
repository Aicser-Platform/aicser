"""One access rule for every surface, and finding tools by need."""

from __future__ import annotations

from unittest.mock import AsyncMock, patch

import pytest

from src.core.tool_access import entitled_tools
from src.core.tool_registry import ToolCaller, ToolSpec, ToolTier
from src.core.tool_search import describe, search_tools

CALLER = ToolCaller(user_id="u1", organization_id="o1")


async def _noop(caller, args):
    return {}


def _spec(name, description, tier=ToolTier.READ, **kw):
    return ToolSpec(name, description, {"type": "object", "properties": {}}, _noop, tier, **kw)


PIPELINES = _spec("pipeline__list_pipelines", "Data pipelines in the organization with their last run.", core=False)
RUN = _spec("pipeline__run_pipeline", "Start a pipeline run now.", ToolTier.INTERNAL, core=False)
LINEAGE = _spec("catalog__asset_lineage", "Upstream and downstream lineage of a table or dashboard.", core=False)
SLIDES = _spec("office_files__list_files", "Docs documents and Slides presentations you can open.", core=False)
PAID = _spec("warehouse__query", "Query the warehouse.", feature="lakehouse")
ADMIN = _spec("organizations__remove_member", "Remove a member.", ToolTier.INTERNAL, permission_code="org:manage")
SEND = _spec("send_email", "Send an email.", ToolTier.EXTERNAL)


@pytest.fixture
def checks():
    state = {"features": {"lakehouse": False}, "perms": {"org:manage": False}, "disabled": set(), "sandbox": False}

    async def feature(org, feat, cache):
        return state["features"].get(feat, True)

    async def perm(caller, code):
        return state["perms"].get(code, True)

    async def disabled(org):
        return set(state["disabled"])

    async def sandbox(org):
        return state["sandbox"]

    with patch("src.core.tool_access.feature_on", new=feature), \
            patch("src.core.tool_access.has_permission", new=perm), \
            patch("src.core.tool_access.disabled_capabilities", new=disabled), \
            patch("src.core.tool_access.in_sandbox", new=sandbox):
        yield state


@pytest.mark.asyncio
async def test_plan_permission_admin_and_tier_all_apply(checks):
    pool = [PIPELINES, PAID, ADMIN, SEND, RUN]
    got = await entitled_tools(CALLER, pool, max_tier=4)
    assert set(got) == {"pipeline__list_pipelines", "send_email", "pipeline__run_pipeline"}

    checks["features"]["lakehouse"] = True
    checks["perms"]["org:manage"] = True
    checks["disabled"] = {"send_email"}
    got = await entitled_tools(CALLER, pool, max_tier=2, disabled_extra=["pipeline__run_pipeline"])
    assert set(got) == {"pipeline__list_pipelines", "warehouse__query", "organizations__remove_member"}


@pytest.mark.asyncio
async def test_a_sandbox_only_gets_what_the_sandbox_allows(checks):
    checks["sandbox"] = True
    with patch("src.core.tool_access._sandbox_allows", new=lambda spec: spec.tier <= ToolTier.WORKSPACE):
        got = await entitled_tools(CALLER, [PIPELINES, SEND, RUN])
    assert set(got) == {"pipeline__list_pipelines"}


@pytest.mark.asyncio
async def test_failed_lookups_never_grant_access():
    from src.core import tool_access

    with patch("src.enterprise.modules.authentication.rbac.rbac_service.RBACService.check_permission",
               new=AsyncMock(side_effect=RuntimeError("db down"))):
        assert await tool_access.has_permission(CALLER, "org:manage") is False
    assert await tool_access.has_permission(ToolCaller(user_id="u1", organization_id=None), "org:manage") is False


@pytest.mark.asyncio
async def test_words_alone_find_the_right_tool(monkeypatch):
    async def no_embeddings(texts):
        return [None] * len(texts)

    monkeypatch.setattr("src.core.tool_search._embed", no_embeddings)
    pool = [PIPELINES, RUN, LINEAGE, SLIDES]
    assert (await search_tools("which pipelines failed last night", pool))[0][0] is PIPELINES
    assert (await search_tools("where does this table's data come from? lineage", pool))[0][0] is LINEAGE
    assert (await search_tools("open my presentation slides", pool))[0][0] is SLIDES
    assert await search_tools("", pool) == []


@pytest.mark.asyncio
async def test_meaning_outranks_missing_words(monkeypatch):
    """'where does this number come from' shares no word with lineage, but means it."""
    meaning = {"lineage": [1.0, 0.0], "pipeline": [0.0, 1.0], "slides": [0.0, 0.0]}

    async def embed(texts):
        out = []
        for t in texts:
            t = t.lower()
            if "lineage" in t or "come from" in t:
                out.append(meaning["lineage"])
            elif "pipeline" in t:
                out.append(meaning["pipeline"])
            else:
                out.append([0.1, 0.1])
        return out

    monkeypatch.setattr("src.core.tool_search._embed", embed)
    monkeypatch.setattr("src.core.tool_search._vectors", {})
    hits = await search_tools("where does this number come from", [PIPELINES, LINEAGE, SLIDES])
    assert hits[0][0] is LINEAGE


def test_results_say_what_a_tool_can_change():
    assert describe(PIPELINES)["effect"] == "reads only"
    assert describe(RUN)["effect"] == "changes shared work (asks first)"


@pytest.mark.asyncio
async def test_common_words_do_not_outweigh_the_word_that_matters(monkeypatch):
    """'data' and 'list' are in many tools; 'pipelines' names the one wanted."""
    async def no_embeddings(texts):
        return [None] * len(texts)

    monkeypatch.setattr("src.core.tool_search._embed", no_embeddings)
    master = _spec("master_data__list_entities", "Master-data entities that merge duplicate records: data sources "
                   "and rules.", core=False)
    others = [_spec(f"x{i}__list_data", "List data of a kind.", core=False) for i in range(6)]
    hits = await search_tools("list data pipelines and their last run", [master, PIPELINES, *others])
    assert hits[0][0] is PIPELINES


@pytest.mark.asyncio
async def test_meaning_scores_are_spread_within_the_pool(monkeypatch):
    """Embeddings put every tool close together; the one nearest in meaning must still win clearly."""
    async def embed(texts):
        return [[1.0, 0.30] if "lineage" in t.lower() or "come from" in t.lower() else [1.0, 0.25] for t in texts]

    monkeypatch.setattr("src.core.tool_search._embed", embed)
    monkeypatch.setattr("src.core.tool_search._vectors", {})
    hits = await search_tools("where does this number come from", [PIPELINES, SLIDES, LINEAGE])
    assert hits[0][0] is LINEAGE and hits[0][1] >= 0.6
    assert all(score < 0.3 for _spec, score in hits[1:])  # the far-off ones drop away (or out)
