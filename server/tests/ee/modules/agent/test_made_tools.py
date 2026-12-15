"""Tools people save from the agent's scripts (made_tools.py): only a tested, unchanged draft is saved, the person decides
every time, and a run never reaches past what the tool declared or what the task allows."""

import dataclasses
import types
import uuid

import pytest

from src.core import run_envelope
from src.core.tool_registry import (ASK_EVERY_TIME, HAND_BACK, ToolCaller, ToolError, ToolSpec, ToolTier, approval_for,
                                    get_tool_registry)
from src.modules.agent import made_tools as M
from src.modules.tools import router as T

ME, OTHER, ORG = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
CALLER = ToolCaller(user_id=ME, organization_id=ORG)
DRAFT = {"name": "branch_totals", "description": "Total sales for each branch over a month.", "code": "len(args['rows'])",
         "inputs": [{"name": "rows", "type": "array", "description": "Sales rows"}],
         "uses_tools": ["list_orders"], "uses_sources": ["src-1"]}


def _spec(name, tier):
    return ToolSpec(name=name, description="d", input_schema={"type": "object", "properties": {}}, handler=None, tier=tier)


@pytest.fixture
def box(monkeypatch):
    """A stand-in sandbox and cache that remember what they were given."""
    seen = types.SimpleNamespace(code=[], limits=[], code_tools=[], reply={"status": "ok", "output": {"text": "3"}}, cache={})

    async def run(user_id, code, **kw):
        seen.code.append(code)
        seen.limits.append(run_envelope.current())
        seen.code_tools.append(kw.get("code_tools"))
        return seen.reply

    async def permitted(caller):
        return {"list_orders": _spec("list_orders", ToolTier.READ), "edit_record": _spec("edit_record", ToolTier.INTERNAL),
                "run_python": _spec("run_python", ToolTier.WORKSPACE), "my__old": _spec("my__old", ToolTier.READ)}, {}

    monkeypatch.setattr("ee.modules.notebook_runs.service.run_python_as", run)
    monkeypatch.setattr(T, "_permitted", permitted)
    monkeypatch.setattr("src.core.cache.cache", types.SimpleNamespace(
        get=seen.cache.get, set=lambda k, v, ttl=None: seen.cache.__setitem__(k, v)))
    return seen


def _saved(**over):
    draft = M.clean_draft(DRAFT)
    return {**draft, "id": str(uuid.uuid4()), "tool": "my__branch_totals", "scope": "user", "owner_id": ME, "enabled": True,
            "version": 1, "fingerprint": M.fingerprint(draft), **over}


# ── Who decides ──


def test_saving_is_asked_every_time_whatever_was_pre_approved():
    spec = get_tool_registry().get("save_new_tool")
    assert approval_for(spec) == ASK_EVERY_TIME
    assert approval_for(spec, pre_approved={"save_new_tool"}) == ASK_EVERY_TIME
    gone = dataclasses.replace(_spec("gone", ToolTier.IRREVERSIBLE), always_ask=True)
    assert approval_for(gone) == HAND_BACK


@pytest.mark.asyncio
async def test_the_person_sees_the_code_its_reach_and_the_test(box, monkeypatch):
    async def none(*a):
        return None

    monkeypatch.setattr(M, "_own", none)
    shown = {c["field"]: c["after"] for c in (await M.preview_save(CALLER, DRAFT))["changes"]}
    assert shown["Code"] == DRAFT["code"] and shown["Tools it may use"] == "list_orders"
    assert shown["Connections it may read"] == "src-1" and "Not tried" in shown["Test"]
    await M.try_new_tool(CALLER, {**DRAFT, "sample": {"rows": [1, 2, 3]}})
    shown = {c["field"]: c["after"] for c in (await M.preview_save(CALLER, DRAFT))["changes"]}
    assert '"3"' in shown["Test"]


@pytest.mark.asyncio
@pytest.mark.parametrize("change", [{"code": "0"}, {"uses_sources": ["src-1", "src-2"]}, {"uses_tools": []},
                                    {"description": "Something else entirely, said here."}, {"inputs": []}])
async def test_only_the_exact_draft_that_passed_can_be_saved(box, change):
    await M.try_new_tool(CALLER, {**DRAFT, "sample": {"rows": []}})
    with pytest.raises(ToolError, match="hasn't passed a test"):
        await M.save_new_tool(CALLER, {**DRAFT, **change})
    with pytest.raises(ToolError, match="hasn't passed a test"):  # somebody else's test is not theirs
        await M.save_new_tool(ToolCaller(user_id=OTHER, organization_id=ORG), DRAFT)


@pytest.mark.asyncio
async def test_a_draft_that_fails_gets_no_receipt(box):
    box.reply = {"status": "failed", "output": {"text": "KeyError: 'rows'"}}
    with pytest.raises(ToolError, match="KeyError"):
        await M.try_new_tool(CALLER, {**DRAFT, "sample": {"rows": []}})
    assert not box.cache


# ── What a draft may be ──


@pytest.mark.parametrize("change", [
    {"name": "x"}, {"name": "Drop Table"}, {"description": "short"}, {"code": "def ("}, {"code": ""},
    {"inputs": [{"name": "a b", "type": "string"}]}, {"inputs": [{"name": "a", "type": "file"}]}, {"inputs": ["a"]},
    {"uses_tools": "list_orders"}, {"code": "key = 'AKIAIOSFODNN7EXAMPLE'\nkey"}])
def test_a_draft_that_cannot_be_kept_is_refused(change):
    with pytest.raises(ToolError):
        M.clean_draft({**DRAFT, **change})


def test_a_script_may_await_at_the_top():
    assert M.clean_draft({**DRAFT, "code": "r = await aicser.api.list_orders()\nr"})


@pytest.mark.asyncio
@pytest.mark.parametrize("name", ["edit_record", "run_python", "my__old", "no_such_tool"])
async def test_it_may_not_declare_tools_that_need_approval_or_run_code(box, name):
    with pytest.raises(ToolError, match="uses_tools"):
        await M.try_new_tool(CALLER, {**DRAFT, "uses_tools": [name], "sample": {"rows": []}})
    assert not box.code


def test_narrowing_never_opens_what_the_task_closed():
    env = run_envelope.Envelope
    for base in (None, env(), env(sources=frozenset({"a"})), env(libraries=frozenset({"a"})),
                 env(sources=frozenset({"b"}), libraries=frozenset({"c"})), env(tools=frozenset({"t"}), max_tier=0)):
        was = base or env()
        now = run_envelope.load(run_envelope.dump(
            run_envelope.narrowed(base, tools=["t", "u"], sources=["a", "c"], max_tier=1)))
        for s in "abc":
            assert not now.allows_source(s) or (was.allows_source(s) and s in "ac")
            assert not now.allows_library(s) or (was.allows_library(s) and s in "ac")
        for t in "tuv":
            assert not now.allows_tool(t, 1) or (was.allows_tool(t, 1) and t in "tu")


# ── A run ──


@pytest.mark.asyncio
async def test_a_run_reaches_only_what_it_declared_inside_the_tasks_own_limits(box):
    task = run_envelope.Envelope(sources=frozenset({"src-2"}), disabled=frozenset({"list_orders"}), max_tier=0)
    with run_envelope.use(task):
        await M._run(CALLER, _saved(), {"rows": []}, 1)
        assert run_envelope.current() is task
    limits = box.limits[0]
    assert not limits.allows_tool("list_orders", 0) and not limits.allows_tool("edit_record", 0)
    assert not limits.allows_source("src-1") and not limits.allows_source("src-2") and limits.max_tier == 0

    await M._run(CALLER, _saved(uses_tools=[], uses_sources=[]), {"rows": []}, 1)
    assert not box.limits[1].allows_source("src-1") and not box.limits[1].allows_tool("list_orders", 0)
    assert box.code_tools == [True, False]


@pytest.mark.asyncio
async def test_values_are_data_and_never_code(box):
    nasty = "'); import os; os.abort() #"
    await M._run(CALLER, _saved(), {"rows": [nasty]}, 1)
    assert nasty not in box.code[0]
    with pytest.raises(ToolError):
        await M._run(CALLER, _saved(), {"rows": [], "extra": 1}, 1)


@pytest.mark.asyncio
@pytest.mark.parametrize("state, why", [(None, "removed"), ({"enabled": False}, "switched off"), ({"code": "0"}, "altered"),
                                        ({"uses_sources": ["src-9"]}, "altered")])
async def test_removed_switched_off_or_altered_tools_do_not_run(box, monkeypatch, state, why):
    async def get(*a):
        return None if state is None else _saved(**state)

    monkeypatch.setattr(M, "get_made", get)
    with pytest.raises(ToolError, match=why):
        await M.run_made(CALLER, "id", {"rows": []})
    assert not box.code


def test_a_shared_copy_only_reads():
    assert M.tier_for(_saved(), ME) == ToolTier.WORKSPACE
    assert M.tier_for(_saved(scope="org"), ME) == M.tier_for(_saved(scope="org"), OTHER) == ToolTier.READ


@pytest.mark.asyncio
async def test_saved_tools_are_offered_to_the_agent_and_can_be_switched_off_everywhere(monkeypatch):
    async def mine(*a):
        return [_saved(owner_id=OTHER, scope="org", id="theirs"), _saved(id="mine"), _saved(name="off", tool="my__off", enabled=False)]

    monkeypatch.setattr(M, "list_made", mine)
    specs = await M.made_tool_specs(CALLER)
    assert [s.name for s in specs] == ["my__branch_totals"] and "Your saved tool" in specs[0].description
    assert specs[0].surfaces == {"agent"}
    monkeypatch.setenv("AISER_AGENT_MADE_TOOLS", "0")
    assert await M.made_tool_specs(CALLER) == []
    with pytest.raises(ToolError, match="switched off"):
        await M.run_made(CALLER, "mine", {})


@pytest.mark.asyncio
@pytest.mark.parametrize("name", ["my__branch_totals", "try_new_tool", "save_new_tool"])
async def test_a_script_cannot_call_saved_tools_or_write_the_next_one(name):
    with pytest.raises(T.ToolRefused):
        await T.call_as(CALLER, name, {}, client=T.CODE_CLIENT)


@pytest.mark.asyncio
async def test_a_request_is_offered_the_persons_own_tool_even_when_meaning_search_is_down(monkeypatch):
    from src.core import tool_search
    from src.modules.agent import loop as L

    async def down(*a):
        raise RuntimeError("no embeddings")

    monkeypatch.setattr(tool_search, "_tool_vectors", down)

    async def mine(*a):
        return [_saved()]

    monkeypatch.setattr(M, "list_made", mine)
    own = (await M.made_tool_specs(CALLER))[0]
    core = ToolSpec(name="web_search", description="Search the web.", input_schema={"type": "object", "properties": {}},
                    handler=None, tier=ToolTier.READ)
    hits, others = await L._closest_tools("the total sales of every branch", [core.to_function_schema()],
                                          {"web_search": core, own.name: own})
    assert others == [own.name]


@pytest.mark.asyncio
async def test_a_tool_saved_in_a_task_is_callable_in_that_task(monkeypatch):
    from src.modules.agent import loop as L

    async def mine(*a):
        return [_saved()]

    async def policy(caller):
        return {}

    async def entitled(caller, specs, **kw):
        return {s.name: s for s in specs}

    monkeypatch.setattr(M, "list_made", mine)
    monkeypatch.setattr(L, "run_policy", policy)
    monkeypatch.setattr("src.core.tool_access.entitled_tools", entitled)
    run = types.SimpleNamespace(context={"found_tools": ["a"]})
    run.__dict__.update(_schemas=[], _all_specs={})
    await L._offer_saved_tool(run, CALLER, "my__branch_totals")
    await L._offer_saved_tool(run, CALLER, "my__branch_totals")
    assert [s["function"]["name"] for s in run._schemas] == ["my__branch_totals"]
    assert "my__branch_totals" in run._all_specs and run.context["found_tools"] == ["a", "my__branch_totals"]
