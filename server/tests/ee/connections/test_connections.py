"""Connections › Apps: the catalog, signing in to an app's MCP server as a person, its tools, the app gateway."""

import json
import uuid

import httpx
import src.db.registry  # noqa: F401  (every model mapped, whatever ran before)
import pytest

from src.modules.connections import catalog as C
from src.modules.connections import gateway as G
from src.modules.connections import oauth as O


def test_every_catalog_app_has_its_logo_on_the_web_app():
    import pathlib

    public = pathlib.Path(__file__).resolve().parents[4] / "client" / "public"
    for app in C.APPS:
        logo = app.to_dict()["logo"]
        assert logo.startswith("/logos/apps/"), app.id
        if public.is_dir():  # the server image has no client folder
            assert (public / logo.lstrip("/")).is_file(), logo


def test_catalog_entries_are_unique_and_mcp_ones_are_https():
    ids = [a.id for a in C.APPS]
    assert len(ids) == len(set(ids))
    for a in C.APPS:
        assert a.category in C.CATEGORIES
        if a.origin == "mcp":
            assert a.url.startswith("https://")
        else:
            assert a.url.startswith("/")


def _fake_app_server():
    """An MCP server behind OAuth, as the spec describes it."""
    def handle(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url == "https://mcp.example.com/mcp":
            return httpx.Response(401, headers={"www-authenticate":
                'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp"'})
        if url.endswith("/.well-known/oauth-protected-resource/mcp"):
            return httpx.Response(200, json={"resource": "https://mcp.example.com/mcp",
                                             "authorization_servers": ["https://auth.example.com"]})
        if url == "https://auth.example.com/.well-known/oauth-authorization-server":
            return httpx.Response(200, json={"authorization_endpoint": "https://auth.example.com/authorize",
                                             "token_endpoint": "https://auth.example.com/token",
                                             "registration_endpoint": "https://auth.example.com/register"})
        if url == "https://auth.example.com/register":
            return httpx.Response(201, json={"client_id": "aicser-client"})
        if url == "https://auth.example.com/token":
            form = dict(x.split("=", 1) for x in request.content.decode().split("&"))
            assert form["client_id"] == "aicser-client" and form["resource"]
            if form["grant_type"] == "authorization_code":
                assert form["code_verifier"]
                return httpx.Response(200, json={"access_token": "at-1", "refresh_token": "rt-1", "expires_in": 3600})
            return httpx.Response(200, json={"access_token": "at-2", "expires_in": 3600})
        return httpx.Response(404)
    return httpx.MockTransport(handle)


@pytest.fixture(autouse=True)
def nothing_registered(monkeypatch):
    """No operator-entered registration (it would be read from the database)."""
    async def none(_family):
        return None

    monkeypatch.setattr("src.modules.drives.app_registrations.saved_client", none)


@pytest.fixture
def fake_net(monkeypatch):
    transport = _fake_app_server()
    real = httpx.AsyncClient

    def client(*a, **k):
        k["transport"] = transport
        return real(*a, **k)

    monkeypatch.setattr(O.httpx, "AsyncClient", client)

    async def allowed(_url):
        return True

    monkeypatch.setattr(O, "_allowed", allowed)


@pytest.mark.asyncio
async def test_discover_register_and_sign_in_follow_the_mcp_authorization_spec(fake_net):
    ep = await O.discover("https://mcp.example.com/mcp")
    assert ep["authorize"] == "https://auth.example.com/authorize" and ep["resource"] == "https://mcp.example.com/mcp"
    client = await O.register(ep, "https://aicser.example/api/connections/oauth/callback", "example")
    pk = O.pkce()
    url = O.authorize_url(ep, client, "https://aicser.example/cb", "st", pk["challenge"])
    assert "code_challenge_method=S256" in url and "client_id=aicser-client" in url and "resource=" in url
    tokens = await O.exchange(ep, client, "code-1", "https://aicser.example/cb", pk["verifier"])
    assert tokens["access_token"] == "at-1"
    again = await O.refresh(ep, client, tokens["refresh_token"])
    assert again["access_token"] == "at-2" and again["refresh_token"] == "rt-1"  # the old refresh token kept


@pytest.mark.asyncio
async def test_without_registration_an_operator_client_is_needed(monkeypatch):
    with pytest.raises(O.OAuthError):
        await O.register({"register": None}, "https://x/cb", "github")
    monkeypatch.setenv("AISER_APP_OAUTH_CLIENTS", json.dumps({"github": {"client_id": "gh", "client_secret": "s"}}))
    assert (await O.register({"register": None}, "https://x/cb", "github"))["client_id"] == "gh"


@pytest.fixture
async def table():
    from src.db import session as db_session
    from src.modules.connections.models import AppConnection

    async with db_session.async_engine.begin() as conn:
        await conn.run_sync(lambda c: AppConnection.__table__.create(c, checkfirst=True))
    yield
    await db_session.async_engine.dispose()  # each test has its own event loop


@pytest.mark.asyncio
async def test_connect_use_and_disconnect_a_personal_app(monkeypatch, table):
    from src.core.tool_registry import ToolCaller, ToolTier
    from src.modules.agent import mcp_client
    from src.modules.connections import service as S

    app = C.APPS[[a.origin for a in C.APPS].index("mcp")]
    ep = {"authorize": "https://a/auth", "token": "https://a/token", "register": None, "resource": app.url, "scopes": []}

    async def discover(_):
        return ep

    async def register(*_):
        return {"client_id": "c", "client_secret": ""}

    async def exchange(*_):
        return {"access_token": "at", "refresh_token": "rt", "expires_at": 9e12}

    calls = []

    async def list_tools(self):
        return [{"name": "search", "description": "Find things", "input_schema": {"type": "object"}, "read_only": True},
                {"name": "create_page", "description": "Make a page", "input_schema": {"type": "object"}, "read_only": False}]

    async def call(self, name, args):
        calls.append((self.auth, name, args))
        return {"text": "ok"}

    monkeypatch.setattr(S.O, "discover", discover)
    monkeypatch.setattr(S.O, "register", register)
    monkeypatch.setattr(S.O, "exchange", exchange)
    monkeypatch.setattr(mcp_client.McpSession, "list_tools", list_tools)
    monkeypatch.setattr(mcp_client.McpSession, "call", call)
    user, org, other = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())

    started = await S.start(app.id, user, org, for_organization=False)
    state = dict(p.split("=", 1) for p in started["authorize_url"].split("?", 1)[1].split("&"))["state"]
    with pytest.raises(S.ConnectionError):
        await S.finish(state, "code", other)  # someone else can't finish my sign-in…
    started = await S.start(app.id, user, org, for_organization=False)
    state = dict(p.split("=", 1) for p in started["authorize_url"].split("?", 1)[1].split("&"))["state"]
    assert (await S.finish(state, "code", user))["app_id"] == app.id

    specs = {s.name: s for s in await S.tool_specs(ToolCaller(user_id=user, organization_id=org))}
    read, write = specs[S.tool_name(app.id, "search")], specs[S.tool_name(app.id, "create_page")]
    assert read.tier == ToolTier.READ and write.tier == ToolTier.EXTERNAL and read.untrusted_output
    await read.handler(ToolCaller(user_id=user, organization_id=org), {"q": "x"})
    assert calls == [("Bearer at", "search", {"q": "x"})]
    assert not await S.tool_specs(ToolCaller(user_id=other, organization_id=org))  # …nor use my app

    listed = await S.listing(user, org)
    conn = next(a for a in listed["apps"] if a["id"] == app.id)["personal"]
    assert conn["tools"] == 2 and listed["connected"] >= 1
    assert not await S.disconnect(conn["id"], other, org, is_admin=False)
    assert await S.disconnect(conn["id"], user, org, is_admin=False)


class FakeGateway:
    """OpenConnector v1.9.4 as the adapter sees it: one administrator; tokens limited by allowedConnections."""

    def __init__(self, honour_policy=True):
        self.honour = honour_policy
        self.tokens, self.conns, self.requests, self.seen = {}, {}, {}, []

    def handle(self, request: httpx.Request) -> httpx.Response:
        path, method = request.url.path, request.method
        body = json.loads(request.content) if request.content else {}
        self.seen.append((method, path))
        assert request.headers["authorization"] == "Bearer admin"
        if path == "/api/providers":
            return httpx.Response(200, json=[
                {"service": "trello", "displayName": "Trello", "categories": ["Productivity"], "authTypes": ["oauth2"]},
                {"service": "freshdesk", "displayName": "Freshdesk", "categories": ["Communication"], "authTypes": ["api_key"],
                 "homepageUrl": "https://www.freshdesk.com/x", "iconUrl": "http://plain.example/x.png"},
                {"service": "jira_x", "displayName": "Other OAuth", "authTypes": ["oauth2"]},
                {"service": "notion", "displayName": "Notion", "authTypes": ["api_key"]}])
        if path == "/api/oauth/configs":
            return httpx.Response(200, json=[{"service": "trello", "configured": True}, {"service": "jira_x", "configured": False}])
        if path == "/api/runtime-tokens":
            tid = f"t{len(self.tokens) + 1}"
            self.tokens[tid] = body["allowedConnections"] if self.honour else []
            return httpx.Response(200, json={"token": f"oct_{tid}", "record": {"id": tid, "allowedConnections": self.tokens[tid]}})
        if path.startswith("/api/runtime-tokens/"):
            tid = path.rsplit("/", 1)[1]
            if tid not in self.tokens:
                return httpx.Response(404, json={})
            if method == "DELETE":
                del self.tokens[tid]
                return httpx.Response(200, json={"id": tid})
            self.tokens[tid] = body["allowedConnections"]
            return httpx.Response(200, json={"id": tid, "allowedConnections": self.tokens[tid]})
        if path.endswith("/connect"):
            rid = f"r{len(self.requests) + 1}"
            self.requests[rid] = {"status": "initiated"}
            return httpx.Response(200, json={"data": {"authorizationUrl": "https://trello.com/auth?x", "connectionRequestId": rid}})
        if path.endswith("/connect/api-key"):
            if body["apiKey"] == "bad":
                return httpx.Response(400, json={"success": False, "message": "The key was refused.", "data": None})
            return httpx.Response(200, json={"data": self.connect("freshdesk")})
        if path.startswith("/v1/connection-requests/"):
            return httpx.Response(200, json={"data": self.requests[path.rsplit("/", 1)[1]]})
        if path.startswith("/v1/connections/by-id/"):
            return httpx.Response(200, json={"data": self.conns[path.rsplit("/", 1)[1]]})
        if path.startswith("/api/connections/") and method == "DELETE":
            self.conns = {k: v for k, v in self.conns.items() if v["alias"] != body["connectionName"]}
            return httpx.Response(200, json={})
        return httpx.Response(404, json={})

    def connect(self, service):
        cid = f"c{len(self.seen)}"
        self.conns[cid] = {"id": cid, "service": service, "alias": f"alias-{cid}", "status": "active", "displayName": "Me"}
        return self.conns[cid]


@pytest.fixture
def gateway(monkeypatch, table):
    monkeypatch.setenv("OPEN_CONNECTOR_URL", "https://oc.example")
    monkeypatch.setenv("OPEN_CONNECTOR_ADMIN_TOKEN", "admin")
    fake = FakeGateway()
    real = httpx.AsyncClient
    monkeypatch.setattr(G.httpx, "AsyncClient", lambda *a, **k: real(*a, **{**k, "transport": httpx.MockTransport(fake.handle)}))
    from src.core.cache import cache

    cache.delete("openconnector:apps")
    return fake


async def test_the_gateway_lists_only_apps_people_can_connect_and_not_aicsers_own(gateway):
    apps = {a["id"]: a for a in await G.catalog()}
    assert set(apps) == {"oc:trello", "oc:freshdesk", "oc:jira_x"}  # Notion is Aicser's own
    assert apps["oc:jira_x"]["methods"] == ["setup"]  # signs in, but nobody set it up: listed, to be found and set up
    assert apps["oc:trello"]["methods"] == ["oauth"] and apps["oc:trello"]["category"] == "productivity"
    assert apps["oc:freshdesk"]["methods"] == ["key"] and apps["oc:freshdesk"]["description"] == "freshdesk.com"
    assert apps["oc:freshdesk"]["logo"] is None  # https logos only


async def test_each_persons_gateway_token_names_exactly_their_own_accounts(gateway):
    org, ana, ben = (str(uuid.uuid4()) for _ in range(3))
    assert await G.runtime_token(org, ana) is None  # nothing connected: no token at all
    await G.connect_key("freshdesk", org, ana, "api_key", {"apiKey": "k"})
    await G.connect_key("freshdesk", org, ben, "api_key", {"apiKey": "k"})
    a, b = (await G.connections(org, ana)), (await G.connections(org, ben))
    assert [gateway.tokens[t] for t in ("t1", "t2")] == [[a[0]["id"]], [b[0]["id"]]] and a[0]["id"] != b[0]["id"]
    assert not any(v == [] for v in gateway.tokens.values())
    # Someone else's account can't be disconnected; one's own takes the token with it.
    assert await G.disconnect(org, ana, b[0]["id"]) is False
    assert await G.disconnect(org, ana, a[0]["id"]) is True
    assert "t1" not in gateway.tokens and a[0]["id"] not in gateway.conns and await G.runtime_token(org, ana) is None
    assert await G.runtime_token(org, ben) == "oct_t2"


async def test_a_gateway_sign_in_becomes_the_persons_account_when_it_finishes(gateway):
    org, ana, ben = (str(uuid.uuid4()) for _ in range(3))
    assert (await G.start("trello", org, ana))["authorize_url"].startswith("https://trello.com/")
    assert await G.connections(org, ana) == [] and await G.runtime_token(org, ana) is None
    made = gateway.connect("trello")
    gateway.requests["r1"] = {"status": "connected", "appId": made["id"]}
    assert [c["id"] for c in await G.connections(org, ana)] == [made["id"]] and await G.connections(org, ben) == []
    assert gateway.tokens["t1"] == [made["id"]]


async def test_a_gateway_that_ignores_the_limit_is_never_used(gateway):
    gateway.honour = False
    org, ana = str(uuid.uuid4()), str(uuid.uuid4())
    with pytest.raises(G.ToolError, match="limit the token"):
        await G.connect_key("freshdesk", org, ana, "api_key", {"apiKey": "k"})
    assert gateway.tokens == {} and gateway.conns == {} and await G.runtime_token(org, ana) is None


async def test_a_refused_key_says_why_and_odd_app_names_never_reach_the_gateway(gateway):
    org, ana = str(uuid.uuid4()), str(uuid.uuid4())
    with pytest.raises(G.ToolError, match="refused"):
        await G.connect_key("freshdesk", org, ana, "api_key", {"apiKey": "bad"})
    for bad in ("../api/runtime-tokens", "a/b", "", "a?b"):
        with pytest.raises(G.ToolError):
            await G.start(bad, org, ana)


async def test_apps_that_cannot_be_connected_say_so(monkeypatch):
    from src.modules.connections import readiness as R
    from src.modules.drives import app_registrations as A

    held = {}
    monkeypatch.setattr(R.cache, "get", lambda k: held.get(k))
    monkeypatch.setattr(R.cache, "set", lambda k, v, ttl=None: held.__setitem__(k, v))
    monkeypatch.delenv("SLACK_BOT_TOKEN", raising=False)
    monkeypatch.delenv("AISER_APP_OAUTH_CLIENTS", raising=False)
    saved = {}

    async def none(_key):
        return saved.get(_key)

    monkeypatch.setattr(A, "_saved", none)
    monkeypatch.setattr(A, "_env", lambda _p: None)

    async def statuses(admin=False):
        out = {"apps": [a.to_dict() for a in C.APPS],
               "gateway": {"apps": [{"id": "oc:x", "methods": ["setup"]}, {"id": "oc:y", "methods": ["key"]}]}}
        await R.add_to(out, is_admin=admin)
        return {a["id"]: a["status"] for a in out["apps"] + out["gateway"]["apps"]}

    s = await statuses()
    assert s["notion"] == "ready" and s["github"] == s["meta"] == s["google"] == s["slack"] == s["oc:x"] == "unregistered"
    assert s["oc:y"] == "ready" and (await statuses(admin=True))["slack"] == "ready"
    R.remember("notion", R.UNREACHABLE)
    R.remember("figma", R.UNREGISTERED)
    s = await statuses()
    assert s["notion"] == "unreachable" and s["figma"] == "unregistered"
    monkeypatch.setenv("AISER_APP_OAUTH_CLIENTS", '{"github": {"client_id": "x"}}')
    assert (await statuses())["github"] == "ready"


async def test_an_app_that_refuses_to_register_aicser_is_not_registered(monkeypatch):
    real = httpx.AsyncClient
    transport = httpx.MockTransport(lambda r: httpx.Response(403))
    monkeypatch.setattr(O.httpx, "AsyncClient", lambda *a, **k: real(*a, **{**k, "transport": transport}))

    async def yes(_u):
        return True

    async def nobody(_a):
        return None

    monkeypatch.setattr(O, "_allowed", yes)
    monkeypatch.setattr(O, "client_for", nobody)
    with pytest.raises(O.NotRegistered):
        await O.register({"register": "https://x.example.com/r"}, "https://a/cb", "figma")
    with pytest.raises(O.NotRegistered):
        await O.register({"register": None}, "https://a/cb", "github")


def test_registrations_are_known_only_for_real_apps():
    from src.modules.drives import app_registrations as A

    assert A.known("meta") and A.known("app-github")
    assert not A.known("app-nope") and not A.known("app-slack") and not A.known("github")
