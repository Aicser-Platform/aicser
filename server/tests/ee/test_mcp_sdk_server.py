"""Aicser's MCP server, driven by the official MCP SDK client — older (2025) and newer (2026)
clients alike: what's listed, finding tools, governance, approvals, prompts, resources, sign-in."""

from __future__ import annotations

from typing import Any, Dict

import httpx2
import mcp_types as types
import pytest
from fastapi import FastAPI, Request
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

from src.core.tool_registry import ToolCaller, ToolRegistry, ToolSpec, ToolTier

USER = "8cf102a8-fd93-40d1-bed3-50e42158d62a"
ORG = "2b0b7a2e-5f3c-4c7d-9a49-0d9f2f3e8c11"
CALLER = ToolCaller(user_id=USER, organization_id=ORG)
ran: list = []


async def _sources(caller, args):
    return {"data_sources": [{"id": "ds1", "name": "Sales", "type": "postgres"}]}


async def _describe(caller, args):
    return {"id": args["data_source_id"], "tables": [{"name": "orders", "columns": ["id", "amount"]}]}


async def _pipelines(caller, args):
    return {"pipelines": [{"id": "p1", "name": "orders_daily", "last_run": "succeeded"}]}


async def _run_pipeline(caller, args):
    ran.append(args)
    return {"run_id": "r1", "pipeline_id": args["pipeline_id"], "status": "queued"}


async def _preview_run(caller, args):
    return {"title": f"Run pipeline {args.get('pipeline_id')} now",
            "changes": [{"field": "status", "before": "idle", "after": "running"}]}


async def _nothing(caller, args):
    return {}


def _registry() -> ToolRegistry:
    reg = ToolRegistry()
    obj = {"type": "object", "properties": {}}
    reg.register(ToolSpec("list_data_sources", "Data sources you can query.", obj, _sources))
    reg.register(ToolSpec("describe_data_source", "Tables and columns of a data source.",
                          {"type": "object", "properties": {"data_source_id": {"type": "string"}}}, _describe))
    reg.register(ToolSpec("pipeline__list_pipelines", "Data pipelines in the organization with their last run.",
                          obj, _pipelines, core=False))
    reg.register(ToolSpec("pipeline__run_pipeline", "Start a data pipeline run now.",
                          {"type": "object", "properties": {"pipeline_id": {"type": "string"}},
                           "required": ["pipeline_id"]},
                          _run_pipeline, ToolTier.INTERNAL, core=False, preview=_preview_run))
    reg.register(ToolSpec("delete_everything", "Delete the organization.", obj, _nothing, ToolTier.IRREVERSIBLE))
    reg.register(ToolSpec("org_admin_report", "Admin report.", obj, _nothing, permission_code="org:manage"))
    reg.register(ToolSpec("agent_only", "Only for Aicser Agent.", obj, _nothing, surfaces=frozenset({"agent"})))
    return reg


@pytest.fixture(autouse=True)
def approval_store(monkeypatch):
    """Approval requests kept in memory (the real store is a Postgres table)."""
    import time
    import uuid as _uuid

    from src.modules.notifications import approval_requests as store

    rows: Dict[str, Dict[str, Any]] = {}

    async def create(kind, *, decider_id, title, summary=None, href=None, organization_id=None, requested_by=None,
                     payload=None, ttl_seconds=None, request_id=None):
        rid = _uuid.uuid4().hex
        rows[rid] = {"id": rid, "kind": kind, "decider_id": str(decider_id), "organization_id": str(organization_id or ""),
                     "title": title, "summary": summary, "href": (href or "").replace("{id}", rid), "payload": payload or {},
                     "status": "pending", "created_at": int(time.time()), "decided_at": None,
                     "expires_at": int(time.time()) + ttl_seconds if ttl_seconds else None, "requested_by": requested_by}
        return dict(rows[rid])

    async def get(rid):
        row = rows.get(str(rid))
        if row and row["status"] == "pending" and row["expires_at"] and row["expires_at"] < time.time():
            return {**row, "status": "expired"}
        return dict(row) if row else None

    async def decide(rid, user_id, approve):
        row = await get(rid)
        if not row or row["status"] != "pending" or row["decider_id"] != str(user_id):
            return None
        rows[rid].update(status="approved" if approve else "declined", decided_at=int(time.time()))
        return dict(rows[rid])

    monkeypatch.setattr(store, "create", create)
    monkeypatch.setattr(store, "get", get)
    monkeypatch.setattr(store, "decide", decide)
    return rows


@pytest.fixture
def mcp_app(monkeypatch):
    from ee.modules.mcp_server import router as R
    from ee.modules.mcp_server import server as S

    ran.clear()
    reg = _registry()
    audits: list = []
    monkeypatch.setattr(S, "get_tool_registry", lambda: reg)
    monkeypatch.setattr(S, "load_registered_tools", lambda: reg)
    monkeypatch.setattr("src.core.route_tools.ensure_route_tools", lambda: 0)
    monkeypatch.setattr("src.modules.ai.governed_tools.register_governed_tools", lambda: None)
    monkeypatch.setattr(S, "transport", S.McpTransport())  # one per test event loop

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

    async def audit(**kw):
        audits.append(kw)

    monkeypatch.setattr(S, "org_tool_policy", policy)
    monkeypatch.setattr("src.core.tool_access.feature_on", yes)
    monkeypatch.setattr("src.core.tool_access.has_permission", perm)
    monkeypatch.setattr("src.core.tool_access.disabled_capabilities", none)
    monkeypatch.setattr("src.core.tool_access.in_sandbox", no)
    monkeypatch.setattr("src.shared.middleware.audit_logger.log_audit_event", audit)

    async def no_embeddings(texts):
        return [None] * len(texts)

    monkeypatch.setattr("src.core.tool_search._embed", no_embeddings)

    signed_in: Dict[str, Any] = {"caller": CALLER}

    async def authenticate(request):
        return signed_in["caller"]

    monkeypatch.setattr(R, "_authenticate", authenticate)
    app = FastAPI()
    app.include_router(R.router, prefix="/mcp")
    app.state.audits = audits
    app.state.signed_in = signed_in
    return app


def _client(app, mode="legacy", elicit=None) -> Client:
    http = httpx2.AsyncClient(transport=httpx2.ASGITransport(app=app), base_url="http://aicser.test")
    return Client(streamable_http_client("http://aicser.test/mcp", http_client=http), mode=mode,
                  elicitation_callback=elicit)


def _data(result) -> Dict[str, Any]:
    return result.structured_content or {}


@pytest.mark.asyncio
async def test_listed_tools_are_core_tools_the_person_may_use_plus_the_gateway(mcp_app):
    async with _client(mcp_app) as client:
        names = {t.name for t in (await client.list_tools()).tools}
    assert names == {"list_data_sources", "describe_data_source", "find_tools", "use_tool"}


@pytest.mark.asyncio
async def test_find_tools_then_use_tool_reaches_the_rest_of_the_platform(mcp_app):
    async with _client(mcp_app) as client:
        found = _data(await client.call_tool("find_tools", {"query": "which pipelines ran last night"}))
        names = [t["name"] for t in found["tools"]]
        assert names[0] == "pipeline__list_pipelines"
        assert "delete_everything" not in names and "org_admin_report" not in names
        assert found["tools"][0]["input_schema"]["type"] == "object"
        listed = await client.call_tool("use_tool", {"name": "pipeline__list_pipelines", "arguments": {}})
    assert not listed.is_error and _data(listed)["pipelines"][0]["name"] == "orders_daily"
    assert mcp_app.state.audits[-1]["metadata"]["outcome"] == "ok"


@pytest.mark.asyncio
async def test_tools_the_person_may_not_use_cannot_be_called(mcp_app):
    from mcp.shared.exceptions import MCPError

    async with _client(mcp_app) as client:
        for name in ("org_admin_report", "delete_everything", "agent_only", "made_up"):
            result = await client.call_tool("use_tool", {"name": name})
            assert result.is_error and "find_tools" in result.content[0].text, name
            with pytest.raises(MCPError) as refused:  # MCP spec: an unknown tool is a protocol error
                await client.call_tool(name, {})
            assert refused.value.code == -32602, name


@pytest.mark.asyncio
async def test_older_clients_approve_in_aicser_and_the_call_runs_exactly_once(mcp_app):
    from ee.modules.mcp_server import approvals as A

    call = {"name": "pipeline__run_pipeline", "arguments": {"pipeline_id": "p1"}}
    async with _client(mcp_app) as client:
        first = _data(await client.call_tool("use_tool", call))
        assert first["status"] == "approval_required" and first["url"].endswith(first["approval_id"])
        assert ran == []
        record = await A.get_pending(first["approval_id"])
        assert record["title"] == "Run pipeline p1 now" and record["preview"]["changes"]

        waiting = _data(await client.call_tool("use_tool", {**call, "approval_id": first["approval_id"]}))
        assert waiting["status"] == "approval_pending" and ran == []

        assert await A.decide(first["approval_id"], "someone-else", True) is None  # only the person decides
        assert (await A.decide(first["approval_id"], USER, True))["status"] == "approved"

        other_args = await client.call_tool("use_tool", {"name": call["name"], "arguments": {"pipeline_id": "p2"},
                                                         "approval_id": first["approval_id"]})
        assert other_args.is_error and ran == []  # an approval covers its exact change only

        done = await client.call_tool("use_tool", {**call, "approval_id": first["approval_id"]})
        assert not done.is_error and _data(done)["status"] == "queued"
        again = await client.call_tool("use_tool", {**call, "approval_id": first["approval_id"]})
        assert again.is_error
    assert ran == [{"pipeline_id": "p1"}]


@pytest.mark.asyncio
async def test_declined_in_aicser_means_it_never_runs(mcp_app):
    from ee.modules.mcp_server import approvals as A

    call = {"name": "pipeline__run_pipeline", "arguments": {"pipeline_id": "p1"}}
    async with _client(mcp_app) as client:
        first = _data(await client.call_tool("use_tool", call))
        await A.decide(first["approval_id"], USER, False)
        result = await client.call_tool("use_tool", {**call, "approval_id": first["approval_id"]})
    assert _data(result)["status"] == "declined" if result.structured_content else "declined" in str(result.content)
    assert ran == []


@pytest.mark.asyncio
@pytest.mark.parametrize("answer, runs", [(True, 1), (False, 0)])
async def test_newer_clients_ask_the_person_in_the_client(mcp_app, answer, runs):
    asked = []

    async def elicit(context, params):
        asked.append(params.message)
        return types.ElicitResult(action="accept", content={"approve": answer})

    async with _client(mcp_app, mode="2026-07-28", elicit=elicit) as client:
        result = await client.call_tool("use_tool", {"name": "pipeline__run_pipeline",
                                                     "arguments": {"pipeline_id": "p1"}})
    assert asked and "Run pipeline p1 now" in asked[0] and "status: idle → running" in asked[0]
    assert len(ran) == runs
    assert (_data(result).get("status") == "queued") if answer else (_data(result).get("status") == "declined")


@pytest.mark.asyncio
async def test_a_forged_or_reused_request_state_is_refused(mcp_app):
    from ee.modules.mcp_server import approvals as A

    args = {"pipeline_id": "p1"}
    state = A.issue_state(CALLER, "pipeline__run_pipeline", args)
    assert A.accept_state(state, CALLER, "pipeline__run_pipeline", args) == (True, "")
    assert A.accept_state(state, CALLER, "pipeline__run_pipeline", args)[0] is False  # single use
    other = A.issue_state(CALLER, "pipeline__run_pipeline", args)
    assert A.accept_state(other, CALLER, "pipeline__run_pipeline", {"pipeline_id": "p2"})[0] is False
    assert A.accept_state(other[:-2] + "00", CALLER, "pipeline__run_pipeline", args)[0] is False
    stranger = ToolCaller(user_id="someone-else", organization_id=ORG)
    assert A.accept_state(A.issue_state(CALLER, "pipeline__run_pipeline", args), stranger,
                          "pipeline__run_pipeline", args)[0] is False


@pytest.mark.asyncio
async def test_saved_skills_are_prompts_with_their_inputs(mcp_app, monkeypatch):
    import types as pytypes

    from ee.modules.mcp_server import server as S
    from src.modules.agent import skills as SK

    skill = {"id": "5c1f00aa-0000-0000-0000-000000000000", "name": "Weekly sales pack",
             "description": "Revenue by region with a chart.", "inputs": [{"name": "region", "label": "Region",
                                                                          "required": True}]}
    row = pytypes.SimpleNamespace(name=skill["name"], description=skill["description"],
                                  instructions="Summarise sales for {region}.", inputs=skill["inputs"])

    async def listed(caller):
        return [skill]

    async def visible(*a, **k):
        return row

    monkeypatch.setattr(S, "_skills", listed)
    monkeypatch.setattr(SK, "get_visible", visible)
    async with _client(mcp_app) as client:
        prompts = (await client.list_prompts()).prompts
        assert prompts[0].name == "weekly-sales-pack-5c1f00" and prompts[0].arguments[0].name == "region"
        got = await client.get_prompt(prompts[0].name, {"region": "Asia"})
        assert "playbook-data-scientist" in {p.name for p in prompts[1:]}
        playbook = await client.get_prompt("playbook-feature-preparation", {"task": "Churn features per month"})
    assert "Summarise sales for Asia." in got.messages[0].content.text
    text = playbook.messages[0].content.text
    assert "Feature preparation" in text and "as_of" in text and "The task: Churn features per month" in text


@pytest.mark.asyncio
async def test_data_sources_are_resources(mcp_app):
    async with _client(mcp_app) as client:
        resources = (await client.list_resources()).resources
        assert [str(r.uri) for r in resources] == ["aicser://data-sources/ds1"]
        read = await client.read_resource("aicser://data-sources/ds1")
    assert '"orders"' in read.contents[0].text


@pytest.mark.asyncio
async def test_signed_out_and_cross_site_calls_are_refused(mcp_app):
    import httpx

    mcp_app.state.signed_in["caller"] = None
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=mcp_app), base_url="http://t") as http:
        resp = await http.post("/mcp", json=body, headers={"accept": "application/json, text/event-stream"})
        assert resp.status_code == 401 and "resource_metadata" in resp.headers["www-authenticate"]
        cross = await http.post("/mcp", json=body, headers={"origin": "https://evil.example"})
        assert cross.status_code == 403


@pytest.mark.asyncio
async def test_the_approval_page_shows_and_decides_only_for_its_person(monkeypatch):
    import httpx

    from ee.modules.mcp_server import approvals as A
    from ee.modules.mcp_server.approvals_router import router
    from src.modules.authentication.deps.auth_bearer import JWTCookieBearer

    who = {"sub": USER}

    async def signed_in(self, request: Request):
        return dict(who)

    monkeypatch.setattr(JWTCookieBearer, "__call__", signed_in)
    pending = await A.create_pending(CALLER, "pipeline__run_pipeline", {"pipeline_id": "p1"}, title="Run pipeline p1 now",
                                     effect="changes shared work (asks first)", preview=None, client="Claude Code")
    app = FastAPI()
    app.include_router(router, prefix="/api/mcp/approvals")
    url = f"/api/mcp/approvals/{pending['approval_id']}"
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as http:
        resp = await http.get(url)
        assert resp.status_code == 200, resp.text
        shown = resp.json()
        assert shown["title"] == "Run pipeline p1 now" and shown["client"] == "Claude Code"
        assert shown["status"] == "pending" and shown["args"] == {"pipeline_id": "p1"}

        who["sub"] = "someone-else"  # an approval id reveals nothing to anyone else
        assert (await http.get(url)).status_code == 404
        assert (await http.post(f"{url}/decide", json={"approve": True})).status_code == 404

        who["sub"] = USER
        assert (await http.post(f"{url}/decide", json={"approve": True})).json()["status"] == "approved"
        assert (await http.post(f"{url}/decide", json={"approve": False})).status_code == 409
        assert (await http.get("/api/mcp/approvals/doesnotexist")).status_code == 404


@pytest.mark.asyncio
async def test_an_expired_approval_cannot_be_used_or_decided(approval_store):
    from ee.modules.mcp_server import approvals as A

    pending = await A.create_pending(CALLER, "pipeline__run_pipeline", {"pipeline_id": "p1"}, title="Run pipeline p1 now",
                                     effect="changes shared work (asks first)", preview=None, client="Claude Code")
    approval_store[pending["approval_id"]]["expires_at"] = 1
    assert await A.decide(pending["approval_id"], USER, True) is None
    status, _ = await A.consume(pending["approval_id"], CALLER, "pipeline__run_pipeline", {"pipeline_id": "p1"})
    assert status == "invalid"
