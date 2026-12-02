"""The tools API the CLI uses: listing, searching, running as the person, confirming changes in the
terminal, refusing what only a person may do, and undo."""

from __future__ import annotations

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from src.core.tool_registry import ToolCaller, ToolRegistry, ToolSpec, ToolTier, register_undo
from src.modules.tools import router as R

CALLER = ToolCaller(user_id="u1", organization_id="o1")
ran: list = []


async def _list(caller, args):
    return {"pipelines": [{"id": "p1"}]}


async def _run(caller, args):
    ran.append(args)
    return {"run_id": "r1", "undo": {"handler": "test_cancel_run", "args": {"run_id": "r1"}}}


async def _preview(caller, args):
    return {"title": f"Run {args.get('pipeline_id')}", "changes": [{"field": "status", "before": "idle", "after": "running"}]}


async def _cancel(caller, args):
    ran.append(("cancelled", args["run_id"]))
    return {"cancelled": args["run_id"]}


async def _nothing(caller, args):
    return {}


@pytest.fixture
def app(monkeypatch):
    ran.clear()
    reg = ToolRegistry()
    obj = {"type": "object", "properties": {}}
    reg.register(ToolSpec("list_data_sources", "Data sources you can query.", obj, _nothing))
    reg.register(ToolSpec("pipeline__list_pipelines", "Data pipelines with their last run.", obj, _list, core=False))
    reg.register(ToolSpec("pipeline__trigger_run", "Start a pipeline run now.",
                          {"type": "object", "properties": {"pipeline_id": {"type": "string"}}}, _run,
                          ToolTier.INTERNAL, core=False, preview=_preview))
    reg.register(ToolSpec("delete_everything", "Delete the organization.", obj, _nothing, ToolTier.IRREVERSIBLE))
    reg.register(ToolSpec("org_admin_report", "Admin report.", obj, _nothing, permission_code="org:manage"))
    register_undo("test_cancel_run", _cancel)
    monkeypatch.setattr(R, "load_registered_tools", lambda: reg)
    monkeypatch.setattr("src.core.route_tools.ensure_route_tools", lambda: 0)

    async def policy(caller):
        return {"pre_approved": [], "max_tier": 4, "device": {}}

    async def yes(*a, **k):
        return True

    async def perm(caller, code):
        return code != "org:manage"

    async def none(*a, **k):
        return set()

    async def no(*a, **k):
        return False

    async def no_embeddings(texts):
        return [None] * len(texts)

    monkeypatch.setattr(R, "org_tool_policy", policy)
    monkeypatch.setattr("src.core.tool_access.feature_on", yes)
    monkeypatch.setattr("src.core.tool_access.has_permission", perm)
    monkeypatch.setattr("src.core.tool_access.disabled_capabilities", none)
    monkeypatch.setattr("src.core.tool_access.in_sandbox", no)
    monkeypatch.setattr("src.core.tool_search._embed", no_embeddings)
    a = FastAPI()
    a.include_router(R.router, prefix="/api/tools")
    a.dependency_overrides[R.current_caller] = lambda: CALLER
    return a


async def _http(app, method, path, **kw):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        return await c.request(method, path, headers={"x-aicser-client": "cli"}, **kw)


@pytest.mark.asyncio
async def test_lists_only_what_the_person_may_use_core_first(app):
    body = (await _http(app, "GET", "/api/tools")).json()
    assert [t["name"] for t in body["tools"]] == ["list_data_sources", "pipeline__list_pipelines", "pipeline__trigger_run"]
    assert body["total"] == 3 and "input_schema" not in body["tools"][0]
    assert body["tools"][2]["effect"] == "changes shared work (asks first)"


@pytest.mark.asyncio
async def test_search_and_describe(app):
    hits = (await _http(app, "GET", "/api/tools", params={"q": "which pipelines ran"})).json()["tools"]
    assert hits[0]["name"] == "pipeline__list_pipelines" and "input_schema" in hits[0]
    assert (await _http(app, "GET", "/api/tools/pipeline__trigger_run")).json()["tier"] == 2
    assert (await _http(app, "GET", "/api/tools/org_admin_report")).status_code == 404


@pytest.mark.asyncio
async def test_reading_runs_and_a_change_waits_for_confirmation(app):
    read = (await _http(app, "POST", "/api/tools/pipeline__list_pipelines/call", json={})).json()
    assert read["status"] == "ok" and read["result"]["pipelines"][0]["id"] == "p1"

    asked = (await _http(app, "POST", "/api/tools/pipeline__trigger_run/call",
                         json={"arguments": {"pipeline_id": "p1"}})).json()
    assert asked["status"] == "confirmation_required" and asked["preview"]["title"] == "Run p1" and ran == []

    done = (await _http(app, "POST", "/api/tools/pipeline__trigger_run/call",
                        json={"arguments": {"pipeline_id": "p1"}, "confirm": True})).json()
    assert done["status"] == "ok" and ran == [{"pipeline_id": "p1"}]
    assert done["undo"] == {"handler": "test_cancel_run", "args": {"run_id": "r1"}}

    undone = (await _http(app, "POST", "/api/tools/undo", json=done["undo"])).json()
    assert undone["result"] == {"cancelled": "r1"} and ran[-1] == ("cancelled", "r1")


@pytest.mark.asyncio
async def test_what_only_a_person_may_do_is_never_run(app):
    assert (await _http(app, "POST", "/api/tools/delete_everything/call", json={"confirm": True})).status_code == 404
    assert (await _http(app, "POST", "/api/tools/org_admin_report/call", json={"confirm": True})).status_code == 404
    assert (await _http(app, "POST", "/api/tools/undo", json={"handler": "nope", "args": {}})).status_code == 404
