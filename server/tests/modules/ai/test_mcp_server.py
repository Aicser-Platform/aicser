"""Aicser MCP server: JSON-RPC protocol handling, API-key auth, origin guard, and tools that
never bypass the caller's own access checks or the pre-execution SQL gate."""

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from ee.modules.mcp_server import router as R
from ee.modules.ai import governed_tools as T

CALLER = T.Caller(user_id="u1", organization_id="o1")


@pytest.fixture()
def app(monkeypatch):
    from ee.modules.mcp_server import server as S

    async def _auth(request):
        return CALLER if request.headers.get("authorization") == "Bearer good" else None

    async def policy(caller):
        return {"pre_approved": [], "max_tier": 4, "device": {}}

    async def yes(*a, **k):
        return True

    async def no(*a, **k):
        return False

    async def none(*a, **k):
        return set()

    monkeypatch.setattr(R, "_authenticate", _auth)
    monkeypatch.setattr(S, "transport", S.McpTransport())  # one per test event loop
    monkeypatch.setattr(S, "org_tool_policy", policy)
    monkeypatch.setattr("src.core.route_tools.ensure_route_tools", lambda: 0)
    monkeypatch.setattr("src.core.tool_access.feature_on", yes)
    monkeypatch.setattr("src.core.tool_access.has_permission", yes)
    monkeypatch.setattr("src.core.tool_access.disabled_capabilities", none)
    monkeypatch.setattr("src.core.tool_access.in_sandbox", no)
    a = FastAPI()
    a.include_router(R.router, prefix="/mcp")
    return a


async def _rpc(app, method, params=None, *, auth="Bearer good", msg_id=1, headers=None):
    body = {"jsonrpc": "2.0", "method": method, "params": params or {}}
    if msg_id is not None:
        body["id"] = msg_id
    # What every streamable-HTTP client sends (MCP spec): it accepts JSON or an event stream.
    h = {"authorization": auth, "accept": "application/json, text/event-stream", **(headers or {})}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        return await c.post("/mcp", json=body, headers=h)


@pytest.mark.asyncio
async def test_initialize_negotiates_version_and_advertises_tools(app):
    from mcp_types.version import HANDSHAKE_PROTOCOL_VERSIONS

    r = await _rpc(app, "initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                                       "clientInfo": {"name": "test", "version": "1"}})
    res = r.json()["result"]
    assert res["protocolVersion"] == "2025-03-26"
    assert {"tools", "prompts", "resources"} <= set(res["capabilities"]) and res["serverInfo"]["name"] == "aicser"
    r = await _rpc(app, "initialize", {"protocolVersion": "1999-01-01", "capabilities": {},
                                       "clientInfo": {"name": "test", "version": "1"}})
    assert r.json()["result"]["protocolVersion"] in HANDSHAKE_PROTOCOL_VERSIONS  # the server's own choice


@pytest.mark.asyncio
async def test_tools_list_is_core_governed_tools_plus_the_gateway(app):
    from src.core.tool_registry import get_tool_registry

    tools = (await _rpc(app, "tools/list")).json()["result"]["tools"]
    names = {t["name"] for t in tools}
    governed = {
        "list_data_sources", "describe_data_source", "list_metrics", "query_metric", "run_query", "ask",
        "list_models", "score_with_model", "list_decisions", "preview_decision",
        "list_domains", "list_recipes", "suggest_cleaning", "preview_cleaning", "draft_recipe",
    }
    assert governed | {"find_tools", "use_tool"} <= names
    # Only core tools are listed (the rest are found with find_tools), never a tier-4 one.
    registry = get_tool_registry()
    for name in names - {"find_tools", "use_tool"}:
        spec = registry.get(name)
        assert spec is not None and spec.core and int(spec.tier) < 4, name
    # Of the governed data tools only drafting a recipe writes, and it writes a draft a person must publish.
    writes = {t["name"] for t in tools if not t["annotations"]["readOnlyHint"] and t["name"] in governed}
    assert writes == {"draft_recipe"}


@pytest.mark.asyncio
async def test_unauthenticated_and_bad_requests(app):
    r = await _rpc(app, "tools/list", auth="Bearer nope")
    assert r.status_code == 401 and "WWW-Authenticate" in r.headers
    assert (await _rpc(app, "notifications/initialized", msg_id=None)).status_code == 202
    assert (await _rpc(app, "no/such")).json()["error"]["code"] == -32601
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        # Signed out: refused before the body is even read.
        assert (await c.post("/mcp", content=b"{", headers={"content-type": "application/json"})).status_code == 401
        signed_in = {"authorization": "Bearer good", "content-type": "application/json",
                     "accept": "application/json, text/event-stream"}
        assert (await c.post("/mcp", content=b"{", headers=signed_in)).status_code == 400


@pytest.mark.asyncio
async def test_cross_site_origin_rejected(app, monkeypatch):
    monkeypatch.setenv("FRONTEND_URL", "https://app.aicser.com")
    assert (await _rpc(app, "ping", headers={"origin": "https://evil.example"})).status_code == 403
    assert (await _rpc(app, "ping", headers={"origin": "https://app.aicser.com"})).status_code == 200


@pytest.mark.asyncio
async def test_tool_errors_are_results_not_protocol_errors(app, monkeypatch):
    async def denied(caller, ds_id, *, query):
        raise T.ToolError("You don't have access to this data source.")

    monkeypatch.setattr(T, "_require_access", denied)
    r = await _rpc(app, "tools/call", {"name": "run_query", "arguments": {"data_source_id": "d", "sql": "SELECT 1"}})
    res = r.json()["result"]
    assert res["isError"] and "access" in res["content"][0]["text"]
    # MCP spec: calling a tool that doesn't exist is a protocol error (invalid params).
    r = await _rpc(app, "tools/call", {"name": "drop_everything", "arguments": {}})
    assert r.json()["error"]["code"] == -32602


@pytest.mark.asyncio
async def test_run_query_gated_before_execution(monkeypatch):
    async def ok(caller, ds_id, *, query):
        return {"id": ds_id, "type": "database"}

    monkeypatch.setattr(T, "_require_access", ok)
    import ee.modules.ai.utils.sql_gate as gate

    monkeypatch.setattr(gate, "pre_execution_gate", lambda sql: "placeholder_sql")
    with pytest.raises(T.ToolError, match="refused"):
        await T.run_query(CALLER, {"data_source_id": "d", "sql": "SELECT <col> FROM t"})


@pytest.mark.asyncio
async def test_run_query_executes_as_caller_and_caps_rows(monkeypatch):
    async def ok(caller, ds_id, *, query):
        assert query is True
        return {"id": ds_id, "type": "database"}

    monkeypatch.setattr(T, "_require_access", ok)
    import ee.modules.ai.utils.sql_gate as gate

    monkeypatch.setattr(gate, "pre_execution_gate", lambda sql: None)
    seen = {}

    class _Svc:
        async def execute_query(self, **kw):
            seen.update(kw)
            return {"success": True, "data": [{"x": i} for i in range(5)]}

    import src.modules.data.services.multi_engine_query_service as mq

    monkeypatch.setattr(mq, "get_multi_engine_query_service", lambda: _Svc())
    out = await T.run_query(CALLER, {"data_source_id": "d", "sql": "SELECT x FROM t", "limit": 2})
    assert seen["identity"].user_id == "u1" and seen["identity"].organization_id == "o1"
    assert out["rows"] == [{"x": 0}, {"x": 1}] and out["truncated"] and out["columns"] == ["x"]


@pytest.mark.asyncio
async def test_describe_requires_view_access(monkeypatch):
    import src.modules.data.services.data_source_access_service as acc

    async def no(*a, **k):
        return False

    monkeypatch.setattr(acc.DataSourceAccessService, "can_view", staticmethod(no))
    with pytest.raises(T.ToolError, match="access"):
        await T.describe_data_source(CALLER, {"data_source_id": "d"})


@pytest.mark.asyncio
async def test_ask_is_time_bounded(monkeypatch):
    import asyncio

    import ee.modules.ai.services.analyze_service as svc

    async def slow(*a, **k):
        await asyncio.sleep(5)

    monkeypatch.setattr(svc, "run_analyze_sync", slow)
    monkeypatch.setenv("MCP_ASK_TIMEOUT_S", "0.05")
    with pytest.raises(T.ToolError, match="longer than"):
        await T.ask(CALLER, {"question": "total sales"})


@pytest.mark.asyncio
async def test_ask_without_a_source_says_so_and_offers_the_persons_sources(monkeypatch):
    async def analyze(question, ds_id, *a, **k):
        return {"executive_summary": "General guidance only.", "success": True}

    async def sources(caller, args):
        return {"data_sources": [{"id": "ds1", "name": "Sales", "type": "postgres"}]}

    monkeypatch.setattr("ee.modules.ai.services.analyze_service.run_analyze_sync", analyze)
    monkeypatch.setattr(T, "list_data_sources", sources)
    out = await T.ask(CALLER, {"question": "How did revenue do?"})
    assert out["data_source_needed"]["sources"] == [{"id": "ds1", "name": "Sales", "type": "postgres"}]
    assert "isn't based on the organization's data" in out["data_source_needed"]["note"]

    async def ok(caller, ds_id, *, query):
        return {"id": ds_id}

    monkeypatch.setattr(T, "_require_access", ok)
    assert "data_source_needed" not in await T.ask(CALLER, {"question": "How did revenue do?", "data_source_id": "ds1"})
