"""Route tools: stable ids, the policy catalog, and in-process calls that run as the person."""

from __future__ import annotations

from typing import Optional

import httpx
import pytest
from fastapi import Depends, FastAPI, HTTPException, Request, UploadFile
from pydantic import BaseModel

from src.core.route_catalog import (
    RoutePolicy,
    build_route_catalog,
    build_route_tool,
    default_tool_name,
    hidden,
    tool,
)
from src.core.route_ids import operation_id_for, route_area
from src.core.route_invoker import build_request, invoke_route
from src.core.tool_registry import ToolCaller, ToolError, ToolTier
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer

USER = "8cf102a8-fd93-40d1-bed3-50e42158d62a"
ORG = "2b0b7a2e-5f3c-4c7d-9a49-0d9f2f3e8c11"


# ── ids ──────────────────────────────────────────────────────────────────────

def test_area_drops_package_prefix_and_router_file_names():
    assert route_area("src.modules.charts.router") == "charts"
    assert route_area("ee.modules.ai.decisions.tool_router") == "ai.decisions"
    assert route_area("src.enterprise.modules.data.services.lineage") == "data.services.lineage"
    assert route_area("src.main") == "main"


class Note(BaseModel):
    title: str
    body: Optional[str] = None


def _app() -> FastAPI:
    app = FastAPI(generate_unique_id_function=operation_id_for)

    @app.get("/whoami")
    async def whoami(request: Request, user: dict = Depends(JWTCookieBearer())):
        return {"user": user.get("id"), "email": user.get("email"),
                "org": request.headers.get("X-Organization-Id"), "peer": request.client.host}

    @app.put("/notes/{note_id}")
    @app.patch("/notes/{note_id}")
    async def save_note(note_id: str, note: Note, draft: bool = False,
                        user: dict = Depends(JWTCookieBearer())):
        return {"id": note_id, "title": note.title, "draft": draft, "by": user.get("id")}

    @app.delete("/notes/{note_id}")
    async def delete_note(note_id: str, user: dict = Depends(JWTCookieBearer())):
        raise HTTPException(status_code=403, detail="Only the owner can delete this note")

    @app.post("/upload")
    async def upload(file: UploadFile):
        return {"ok": True}

    return app


def _route(app: FastAPI, name: str, method: str):
    return next(r for r in app.routes if getattr(r, "name", "") == name and method in r.methods)


def test_one_handler_on_two_routes_gets_two_stable_ids():
    app = _app()
    put, patch = _route(app, "save_note", "PUT"), _route(app, "save_note", "PATCH")
    # Decorators apply bottom-up, so PATCH is included first and keeps the plain id.
    assert patch.unique_id.endswith(".save_note")
    assert put.unique_id == f"{patch.unique_id}_put"
    again = _app()  # a second build of the same app names them the same way
    assert _route(again, "save_note", "PUT").unique_id == put.unique_id
    assert _route(again, "save_note", "PATCH").unique_id == patch.unique_id


def test_every_route_of_the_real_app_has_a_unique_readable_id():
    from src.core.route_catalog import api_routes
    from src.main import app

    ids = [r.unique_id for r in api_routes(app)]
    assert len(ids) == len(set(ids))
    assert all("." in i and " " not in i for i in ids)


# ── policies and catalog ────────────────────────────────────────────────────

def test_policies_must_explain_themselves():
    with pytest.raises(ValueError):
        tool(ToolTier.READ, "  ")
    with pytest.raises(ValueError):
        hidden("")
    assert default_tool_name("ai.decisions.list_definitions") == "ai__decisions__list_definitions"


def test_catalog_builds_a_schema_from_path_query_and_body():
    app = _app()
    put = _route(app, "save_note", "PUT")
    entry = build_route_tool(put, tool(ToolTier.INTERNAL, "Save a note.", name="save_note"))
    props = entry.input_schema["properties"]
    assert set(props) == {"note_id", "draft", "title", "body"}
    assert set(entry.input_schema["required"]) == {"note_id", "title"}
    assert entry.body_fields == ("title", "body")
    assert build_request(entry, {"note_id": "a/b", "title": "Q3", "draft": True, "extra": 1}) == {
        "method": "PUT", "path": "/notes/a%2Fb", "params": {"draft": True}, "json": {"title": "Q3"},
    }


def test_uploads_cannot_be_tools():
    app = _app()
    with pytest.raises(ValueError, match="only JSON bodies"):
        build_route_tool(_route(app, "upload", "POST"), tool(ToolTier.WORKSPACE, "Upload."))


def test_catalog_rejects_unknown_routes_and_duplicate_names():
    app = _app()
    with pytest.raises(ValueError, match="don't exist"):
        build_route_catalog(app, {"nope.missing": tool(ToolTier.READ, "x")}, strict=True)
    assert build_route_catalog(app, {"nope.missing": tool(ToolTier.READ, "x")}) == {}  # other edition's route
    whoami = _route(app, "whoami", "GET").unique_id
    delete = _route(app, "delete_note", "DELETE").unique_id
    with pytest.raises(ValueError, match="is used by"):
        build_route_catalog(app, {whoami: tool(ToolTier.READ, "a", name="same"),
                                  delete: tool(ToolTier.IRREVERSIBLE, "b", name="same")})
    catalog = build_route_catalog(app, {whoami: tool(ToolTier.READ, "Who am I."), delete: hidden("People delete.")})
    assert list(catalog) == [whoami]


def test_the_real_policy_files_load_and_name_real_routes():
    from src.core.route_catalog import load_route_policies
    from src.main import app

    policies = load_route_policies()
    assert all(isinstance(p, RoutePolicy) for p in policies.values())
    build_route_catalog(app, policies)  # every exposed route builds into a tool


# ── in-process calls ────────────────────────────────────────────────────────

def _entry(app: FastAPI, name: str, method: str, tier=ToolTier.READ):
    return build_route_tool(_route(app, name, method), tool(tier, "test"))


@pytest.fixture(autouse=True)
def _no_db_email(monkeypatch):
    async def email_for(user_id):
        return "ada@example.com"

    monkeypatch.setattr("src.core.route_invoker._email_for", email_for)


@pytest.mark.asyncio
async def test_a_call_runs_as_the_person_with_their_org_and_own_rate_limit_bucket():
    app = _app()
    result = await invoke_route(ToolCaller(user_id=USER, organization_id=ORG, run_id="run-1"),
                                _entry(app, "whoami", "GET"), {}, app=app)
    assert result["status"] == 200
    assert result["data"] == {"user": USER, "email": "ada@example.com", "org": ORG, "peer": f"agent:{USER}"}


@pytest.mark.asyncio
async def test_path_query_and_body_reach_the_route():
    app = _app()
    result = await invoke_route(ToolCaller(user_id=USER, organization_id=None),
                                _entry(app, "save_note", "PUT", ToolTier.INTERNAL),
                                {"note_id": "n1", "title": "Q3 plan", "draft": True}, app=app)
    assert result["data"] == {"id": "n1", "title": "Q3 plan", "draft": True, "by": USER}


@pytest.mark.asyncio
async def test_the_routes_own_refusal_comes_back_as_a_readable_tool_error():
    app = _app()
    with pytest.raises(ToolError, match="No access: Only the owner can delete this note"):
        await invoke_route(ToolCaller(user_id=USER, organization_id=ORG),
                           _entry(app, "delete_note", "DELETE", ToolTier.IRREVERSIBLE), {"note_id": "n1"}, app=app)


@pytest.mark.asyncio
async def test_missing_path_argument_is_a_tool_error_not_a_request():
    app = _app()
    with pytest.raises(ToolError, match="note_id is required"):
        await invoke_route(ToolCaller(user_id=USER, organization_id=ORG),
                           _entry(app, "save_note", "PUT", ToolTier.INTERNAL), {"title": "x"}, app=app)


@pytest.mark.asyncio
async def test_the_delegated_token_is_refused_outside_the_invoker():
    """A copy of the in-process token is useless anywhere else, e.g. sent over HTTP."""
    from src.modules.authentication.delegated import IN_PROCESS_SCOPE, mint_delegated_token

    app = _app()
    token = mint_delegated_token(user_id=USER, organization_id=ORG, run_id="run-x",
                                 scopes=(IN_PROCESS_SCOPE,), ttl_seconds=120)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as client:
        resp = await client.get("/whoami", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 401


def test_sign_in_refuses_a_delegated_token_unless_it_is_the_one_in_use():
    import jwt

    from src.modules.authentication.delegated import IN_PROCESS_SCOPE, in_process_identity, mint_delegated_token
    from src.modules.authentication.service import decode_access_token

    token = mint_delegated_token(user_id=USER, organization_id=ORG, run_id="run-y", scopes=(IN_PROCESS_SCOPE,))
    other = mint_delegated_token(user_id=USER, organization_id=ORG, run_id="run-z", scopes=(IN_PROCESS_SCOPE,))
    no_scope = mint_delegated_token(user_id=USER, organization_id=ORG, run_id="run-w", scopes=("devices:callback",))
    with pytest.raises(jwt.PyJWTError):
        decode_access_token(token)
    with in_process_identity(token):
        assert decode_access_token(token)["sub"] == USER
        with pytest.raises(jwt.PyJWTError):
            decode_access_token(other)
    with in_process_identity(no_scope), pytest.raises(jwt.PyJWTError):
        decode_access_token(no_scope)
    with pytest.raises(jwt.PyJWTError):
        decode_access_token(token)  # the block has ended


@pytest.mark.asyncio
async def test_the_audit_log_names_the_person_and_the_agent_run(monkeypatch):
    import asyncio

    from src.shared.middleware import audit_logger

    events = []

    async def capture(**kwargs):
        events.append(kwargs)

    monkeypatch.setattr(audit_logger, "log_audit_event", capture)
    app = _app()
    app.add_middleware(audit_logger.AuditLoggingMiddleware)
    with pytest.raises(ToolError):
        await invoke_route(ToolCaller(user_id=USER, organization_id=ORG, run_id="run-42"),
                           _entry(app, "delete_note", "DELETE", ToolTier.IRREVERSIBLE), {"note_id": "n1"}, app=app)
    await asyncio.sleep(0)
    assert events, "a refused change is always audited"
    event = events[-1]
    assert event["user_id"] == USER and event["org_id"] == ORG
    assert event["metadata"]["actor"] == {"agent": "aicser-agent", "run": "run-42"}


def test_a_process_without_exposed_routes_never_loads_the_app(monkeypatch):
    """The job worker only imports every router when some route is actually a tool."""
    import importlib

    from src.core import route_tools

    monkeypatch.setattr(route_tools, "_registered", False)
    monkeypatch.setattr("src.core.route_catalog.load_route_policies", lambda: {"x.y": hidden("no")})
    imported = []
    real_import = importlib.import_module
    monkeypatch.setattr(importlib, "import_module",
                        lambda name, *a: imported.append(name) or real_import(name, *a))
    assert route_tools.ensure_route_tools() == 0
    assert "src.main" not in imported


class Thing(BaseModel):
    name: str
    organization_id: str


@pytest.mark.asyncio
async def test_the_organization_is_filled_in_and_never_asked_of_the_model():
    app = FastAPI(generate_unique_id_function=operation_id_for)

    @app.post("/things")
    async def make_thing(thing: Thing, user: dict = Depends(JWTCookieBearer())):
        return thing.model_dump()

    @app.get("/orgs/{organization_id}/people")
    async def people(organization_id: str, user: dict = Depends(JWTCookieBearer())):
        return {"org": organization_id}

    @app.get("/notes")
    async def notes(organization_id: Optional[str] = None, user: dict = Depends(JWTCookieBearer())):
        return {"org": organization_id}

    caller = ToolCaller(user_id=USER, organization_id=ORG)
    make, who = _entry(app, "make_thing", "POST", ToolTier.INTERNAL), _entry(app, "people", "GET")
    assert make.input_schema["required"] == ["name"] and "organization_id" not in make.input_schema["properties"]
    assert (await invoke_route(caller, make, {"name": "a"}, app=app))["data"]["organization_id"] == ORG
    invented = {"name": "a", "organization_id": "my-company"}
    assert (await invoke_route(caller, make, invented, app=app))["data"]["organization_id"] == ORG
    assert (await invoke_route(caller, who, {}, app=app))["data"]["org"] == ORG
    # Optional: some routes mean something else without it, so it is corrected but never added.
    listed = _entry(app, "notes", "GET")
    assert (await invoke_route(caller, listed, {}, app=app))["data"]["org"] is None
    assert (await invoke_route(caller, listed, {"organization_id": "my-company"}, app=app))["data"]["org"] == ORG


@pytest.mark.asyncio
@pytest.mark.parametrize("need", ["create ai agent", "create an AI assistant", "create agent for our team", "make a chatbot", "create assistant",
                                  "create telegram assistant for the organization",
                                  "Create the official Dataticon Telegram AI Agent in the workspace assistant list"])
async def test_asking_for_an_ai_agent_finds_the_assistant_tool_not_a_skill(need):
    pytest.importorskip("ee.modules.embed.agents_router")
    from src.core.route_tools import spec_for
    from src.core.tool_search import search_tools
    from src.main import app

    specs = [spec_for(e) for e in build_route_catalog(app).values()]
    names = [s.name for s, _ in await search_tools(need, specs, 6, by_meaning=False)]
    assert "create_ai_agent" in names
    skill = names.index("agent__create_skill") if "agent__create_skill" in names else 99
    assert names.index("create_ai_agent") < skill, names
