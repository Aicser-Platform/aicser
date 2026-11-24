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


@pytest.mark.asyncio
async def test_the_gateway_gives_each_person_a_scoped_token_and_reads_its_catalog(monkeypatch, table):
    monkeypatch.setenv("OPEN_CONNECTOR_URL", "https://oc.example")
    monkeypatch.setenv("OPEN_CONNECTOR_ADMIN_TOKEN", "admin")
    seen = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path, request.headers.get("authorization"),
                     json.loads(request.content) if request.content else None))
        if request.url.path == "/api/runtime-tokens":
            return httpx.Response(201, json={"data": {"token": "oct_abc"}})
        if request.url.path == "/v1/providers":
            return httpx.Response(200, json={"data": {"providers": [{"service": "trello", "displayName": "Trello",
                                                                     "category": {"id": "productivity"}}]}})
        if request.url.path == "/v1/connections/trello/connect":
            return httpx.Response(200, json={"data": {"authorizationUrl": "https://trello.com/auth?x", "connectionRequestId": "r1"}})
        return httpx.Response(404)

    real = httpx.AsyncClient
    monkeypatch.setattr(G.httpx, "AsyncClient", lambda *a, **k: real(*a, **{**k, "transport": httpx.MockTransport(handle)}))
    from src.core.cache import cache

    cache.delete("openconnector:providers")
    apps = await G.catalog()
    assert apps[0]["id"] == "oc:trello" and apps[0]["category"] == "productivity"
    user, org = str(uuid.uuid4()), str(uuid.uuid4())
    out = await G.start("trello", org, user)
    assert out["authorize_url"].startswith("https://trello.com/") and out["request_id"] == "r1"
    minted = next(s for s in seen if s[1] == "/api/runtime-tokens")
    assert minted[2] == "Bearer admin" and minted[3]["scope"] == G.scope_for(org, user) and minted[3]["allowConnect"]
    connect = next(s for s in seen if s[1].endswith("/connect"))
    assert connect[2] == "Bearer oct_abc"  # the person's own token, not the admin's
    assert await G.runtime_token(org, user, create=False) == "oct_abc"
