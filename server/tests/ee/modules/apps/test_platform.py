"""Apps as a platform: calculated fields, filters and paging, roles and record rules, automations,
import, bulk changes, saved views, files and apps kept in the organization's own PostgreSQL."""

import json
import types
import uuid

import pytest
import sqlalchemy as sa

USER = "33333333-3333-3333-3333-333333333333"
OTHER = "44444444-4444-4444-4444-444444444444"


@pytest.fixture
async def env(monkeypatch, tmp_path):
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.registry  # noqa: F401 - every model, so foreign keys resolve as in the server
    import src.db.session as session
    from src.core.config import settings
    from src.modules.apps import access, service as S, storage
    from src.modules.apps.models import AppDefinition, AppVersion, AppView

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    monkeypatch.setenv("STORAGE_BACKEND", "postgresql")  # the default store; no cloud account in tests
    maker = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(session, "async_engine", engine)
    monkeypatch.setattr(session, "async_session", maker)
    monkeypatch.setattr(S, "async_session", maker)
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path))
    org = str(uuid.uuid4())
    async with engine.begin() as conn:
        await conn.execute(sa.text("INSERT INTO organizations (id, name) VALUES (:o, 'apps platform test')"), {"o": org})
    yield S, org, engine
    # Automations a write kicked off may still be running: dropping their schema under them deadlocks.
    import asyncio
    pending = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()
               and getattr(t.get_coro(), "__name__", "") == "_safe_dispatch"]
    if pending:
        await asyncio.wait(pending, timeout=30)
    async with engine.begin() as conn:
        apps =(await conn.execute(sa.select(AppDefinition.id, AppDefinition.schema_name)
                                   .where(AppDefinition.organization_id == uuid.UUID(org)))).all()
        for app_id, schema in apps:
            for stmt in access.drop_role_statements(schema, engine.url.database):
                await conn.execute(sa.text(stmt))
            await conn.execute(sa.text(f'DROP SCHEMA IF EXISTS "{access.read_schema(schema)}" CASCADE'))
            await conn.execute(sa.text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
            for model in (AppView, AppVersion):
                await conn.execute(sa.delete(model).where(model.app_id == app_id))
            await conn.execute(sa.delete(AppDefinition).where(AppDefinition.id == app_id))
        for sid in (await conn.execute(sa.text("SELECT id FROM data_sources WHERE organization_id = :o"), {"o": org})).scalars().all():
            await conn.execute(sa.text("DELETE FROM data_source_access_grants WHERE data_source_id = :s"), {"s": sid})
            await conn.execute(sa.text("DELETE FROM data_sources WHERE id = :s"), {"s": sid})
        await conn.execute(sa.text("DELETE FROM organizations WHERE id = :o"), {"o": org})
    for e in list(storage._ENGINES.values()):
        await e.dispose()
    storage._ENGINES.clear()
    await engine.dispose()


async def _app(S, org, template):
    return await S.load((await S.create_app(organization_id=org, project_id=None, user_id=USER, template=template))["id"], org)


@pytest.mark.asyncio
async def test_invoice_totals_balances_and_lookups_are_calculated(env):
    S, org, _ = env
    app = await _app(S, org, "invoicing")
    cust = await S.write_record(app, "customers", {"name": "Big C"}, USER)
    inv = await S.write_record(app, "invoices", {"number": "INV-1", "customer": cust["id"], "issued_on": "2026-11-01"}, USER)
    assert inv["total"] == 0 and inv["balance"] == 0  # no lines yet: 0, not empty
    await S.write_record(app, "invoice_lines", {"invoice": inv["id"], "description": "Milo", "quantity": 3, "unit_price": "12.50"}, USER)
    line = await S.write_record(app, "invoice_lines", {"invoice": inv["id"], "description": "Nescafé", "quantity": 2, "unit_price": 10}, USER)
    assert line["amount"] == 20
    await S.write_record(app, "payments", {"invoice": inv["id"], "amount": 30, "paid_on": "2026-11-05"}, USER)
    got = await S.get_record(app, "invoices", inv["id"])
    assert (got["total"], got["paid"], got["balance"]) == (57.5, 30, 27.5)
    with pytest.raises(S.AppError, match="calculated"):
        await S.write_record(app, "invoices", {"total": 1}, USER, inv["id"])
    # Calculated fields sort and filter like any other.
    assert (await S.list_records(app, "invoices", conditions=[{"field": "balance", "op": "gt", "value": 20}]))["total"] == 1
    crm = await _app(S, org, "crm")
    acc = await S.write_record(crm, "accounts", {"name": "Lotte", "tier": "A"}, USER)
    deal = await S.write_record(crm, "deals", {"title": "Display", "account": acc["id"], "amount": 1000, "probability": 40}, USER)
    assert deal["weighted_amount"] == 400
    assert (await S.get_record(crm, "accounts", acc["id"]))["open_pipeline"] == 1000  # rollup of open deals


@pytest.mark.asyncio
async def test_formula_changes_apply_without_touching_tables(env):
    S, org, _ = env
    app = await _app(S, org, "crm")
    spec = json.loads(json.dumps(app.spec))
    deals = next(e for e in spec["entities"] if e["name"] == "deals")
    deals["fields"].append({"name": "big", "type": "formula", "formula": "if(amount >= 1000, 'Big', 'Small')", "result": "text"})
    plan = await S.plan_change(app, spec)
    assert plan["operations"] == [] and plan["calculated_added"] == ["big"]
    await S.apply_change(str(app.id), spec, USER)
    app = await S.load(str(app.id), org)
    acc = await S.write_record(app, "accounts", {"name": "A"}, USER)
    assert (await S.write_record(app, "deals", {"title": "x", "account": acc["id"], "amount": 5000}, USER))["big"] == "Big"
    deals["fields"].append({"name": "bad", "type": "formula", "formula": "amount * nope"})
    with pytest.raises(S.AppError, match="nope"):
        await S.plan_change(app, spec)


@pytest.mark.asyncio
async def test_filters_search_and_cursor_pages(env):
    S, org, _ = env
    app = await _app(S, org, "crm")
    for i in range(7):
        await S.write_record(app, "accounts", {"name": f"Shop {i}", "country": "Vietnam" if i % 2 else "Thailand", "tier": "A" if i < 3 else None}, USER)
    page1 = await S.list_records(app, "accounts", limit=3)
    page2 = await S.list_records(app, "accounts", limit=3, cursor=page1["next_cursor"])
    page3 = await S.list_records(app, "accounts", limit=3, cursor=page2["next_cursor"])
    ids = [r["id"] for p in (page1, page2, page3) for r in p["records"]]
    assert len(ids) == len(set(ids)) == 7 and page3["next_cursor"] is None
    q = lambda c: S.list_records(app, "accounts", conditions=c)  # noqa: E731
    assert (await q([{"field": "country", "op": "in", "value": ["Vietnam"]}]))["total"] == 3
    assert (await q([{"field": "tier", "op": "empty"}]))["total"] == 4
    assert (await q([{"field": "name", "op": "starts_with", "value": "Shop 1"}]))["total"] == 1
    assert (await S.list_records(app, "accounts", search="shop 6"))["total"] == 1
    with pytest.raises(S.AppError):
        await q([{"field": "name", "op": "regex", "value": "."}])


@pytest.mark.asyncio
async def test_roles_record_rules_and_hidden_fields(env):
    from src.modules.apps.policy import Actor, AppForbidden

    S, org, _ = env
    app = await _app(S, org, "crm")
    admin = Actor(user_id=USER, org_admin=True)
    rep = Actor(user_id=OTHER, email="rep@example.com")
    await S.set_access(app, {"default_role": "editor", "members": {USER: "admin"},
                             "rules": {"deals": {"read": "own", "owner_field": "owner_email"}},
                             "hidden_fields": {"deals": ["probability"]}}, admin)
    app = await S.load(str(app.id), org)
    acc = await S.write_record(app, "accounts", {"name": "Shared"}, USER)
    mine = await S.write_record(app, "deals", {"title": "Mine", "account": acc["id"]}, OTHER, actor=rep)
    await S.write_record(app, "deals", {"title": "Assigned", "account": acc["id"], "owner_email": "REP@example.com"}, USER)
    theirs = await S.write_record(app, "deals", {"title": "Someone else's", "account": acc["id"], "probability": 10}, USER)
    seen = await S.list_records(app, "deals", actor=rep)
    assert sorted(r["title"] for r in seen["records"]) == ["Assigned", "Mine"]
    assert all("probability" not in r for r in seen["records"])
    with pytest.raises(S.AppError):
        await S.get_record(app, "deals", theirs["id"], rep)
    with pytest.raises(AppForbidden):
        await S.write_record(app, "deals", {"probability": 90}, OTHER, mine["id"], actor=rep)
    with pytest.raises(S.AppError):  # can't change what they can't see either
        await S.write_record(app, "deals", {"title": "x"}, OTHER, theirs["id"], actor=rep)
    assert (await S.list_records(app, "deals", actor=admin))["total"] == 3
    await S.set_access(app, {"default_role": "viewer", "members": {USER: "admin"}}, admin)
    app = await S.load(str(app.id), org)
    with pytest.raises(AppForbidden):
        await S.write_record(app, "accounts", {"name": "No"}, OTHER, actor=rep)
    await S.set_access(app, {"default_role": "none", "members": {USER: "admin"}}, admin)
    assert await S.list_apps(org, None, rep) == []


@pytest.mark.asyncio
async def test_automations_set_create_and_notify_without_loops(env, monkeypatch):
    from src.modules.apps import automations

    S, org, _ = env
    sent = []

    async def fake_deliver(channels, title, text, link=None, organization_id=None):
        sent.append((title, text))
        return {"sent": 1, "failed": 0}

    monkeypatch.setattr("src.shared.deliver.deliver", fake_deliver)
    monkeypatch.setattr(automations, "kick", lambda app_id: None)  # the test runs dispatch itself, in order
    app = await _app(S, org, "crm")
    await S.set_automations(app, [
        {"name": "Won deals", "entity": "deals", "on": ["update"], "when": [{"field": "stage", "op": "eq", "value": "Closed Won"}],
         "actions": [{"type": "set", "values": {"probability": 100}},
                     {"type": "create", "entity": "activities", "values": {"subject": "Kick-off for {title}", "kind": "Meeting",
                                                                         "deal": "{id}"}},
                     {"type": "notify", "channels": [{"type": "teams", "url": "https://example.com/hook"}],
                      "title": "Won: {title}", "text": "{amount} from {before.stage}"}]},
    ], None, USER)
    app = await S.load(str(app.id), org)
    assert not app.automations[0]["actions"][2]["channels"][0]["url"].startswith("https://")  # stored sealed
    assert "••" in S.to_dict(app)["automations"][0]["actions"][2]["channels"][0]["url"]  # shown masked
    acc = await S.write_record(app, "accounts", {"name": "A"}, USER)
    deal = await S.write_record(app, "deals", {"title": "Big one", "account": acc["id"], "amount": 900}, USER)
    await automations.dispatch(str(app.id))
    assert sent == []  # created, not won: nothing
    await S.write_record(app, "deals", {"stage": "Closed Won"}, USER, deal["id"])
    await automations.dispatch(str(app.id))
    await automations.dispatch(str(app.id))  # the automation's own change doesn't fire again
    got = await S.get_record(app, "deals", deal["id"])
    assert got["probability"] == 100, await automations.runs(app)
    acts = await S.list_records(app, "activities")
    assert [a["subject"] for a in acts["records"]] == ["Kick-off for Big one"] and acts["records"][0]["deal"] == deal["id"]
    assert sent == [("Won: Big one", "900.0 from Qualification")]
    runs = await automations.runs(app)
    assert runs and runs[0]["status"] == "ok"
    await S.write_record(app, "deals", {"amount": 950}, USER, deal["id"])  # still Won, but not a change into Won
    await automations.dispatch(str(app.id))
    assert len(sent) == 1


@pytest.mark.asyncio
async def test_import_checks_everything_first_then_writes_or_upserts(env):
    S, org, _ = env
    app = await _app(S, org, "crm")
    await S.write_record(app, "accounts", {"name": "Big C"}, USER)
    rows = [{"full_name": "An", "email": "an@x.com", "account": "big c"}, {"full_name": "Bo", "email": "bo@x.com", "account": "Nope"},
            {"email": "cy@x.com"}]
    out = await S.import_records(app, "contacts", rows, USER)
    assert not out["ok"] and [e["row"] for e in out["errors"]] == [2, 3] and out["written"] == 0
    assert (await S.list_records(app, "contacts"))["total"] == 0  # all or nothing
    ok = await S.import_records(app, "contacts", [rows[0], {"full_name": "Bo", "email": "bo@x.com"}], USER)
    assert ok["written"] == 2
    # Upserts go by a unique field (a contact's email isn't one: two people may share an office address).
    up = await S.import_records(app, "accounts", [{"name": "Big C", "industry": "Retail & E-commerce"}, {"name": "Lotte"}], USER,
                                mode="upsert", key="name")
    assert up["written"] == 2
    rows = {r["name"]: r for r in (await S.list_records(app, "accounts"))["records"]}
    assert sorted(rows) == ["Big C", "Lotte"] and rows["Big C"]["industry"] == "Retail & E-commerce"


@pytest.mark.asyncio
async def test_an_upsert_import_changes_only_records_the_person_may_change(env):
    from src.modules.apps.policy import Actor, AppForbidden

    S, org, _ = env
    app = await _app(S, org, "crm")
    await S.set_access(app, {"default_role": "editor", "rules": {"accounts": {"read": "all", "write": "own"}}}, None)
    app = await S.load(str(app.id), org)
    await S.write_record(app, "accounts", {"name": "Big C", "industry": "Retail & E-commerce"}, USER)
    other = Actor(user_id=OTHER)
    theirs = [{"name": "Big C", "industry": "Healthcare"}]
    # Listed by row, in a dry run too; nothing written.
    out = await S.import_records(app, "accounts", theirs, OTHER, mode="upsert", key="name", dry_run=True, actor=other)
    assert not out["ok"] and out["errors"][0]["row"] == 1 and "someone else's" in out["errors"][0]["error"]
    out = await S.import_records(app, "accounts", theirs + [{"name": "Mine"}], OTHER, mode="upsert", key="name", actor=other)
    assert not out["ok"] and out["written"] == 0
    rows = {r["name"]: r for r in (await S.list_records(app, "accounts"))["records"]}
    assert rows["Big C"]["industry"] == "Retail & E-commerce" and "Mine" not in rows
    # Their own and new records go through.
    ok = await S.import_records(app, "accounts", [{"name": "Mine", "industry": "Education"}], OTHER, mode="upsert", key="name", actor=other)
    ok = await S.import_records(app, "accounts", [{"name": "Mine", "industry": "Agriculture"}], OTHER, mode="upsert", key="name", actor=other)
    assert ok["written"] == 1
    # The owner may.
    ok = await S.import_records(app, "accounts", [{"name": "Big C", "industry": "Manufacturing"}], USER, mode="upsert", key="name",
                                actor=Actor(user_id=USER))
    assert ok["written"] == 1
    rows = {r["name"]: r for r in (await S.list_records(app, "accounts"))["records"]}
    assert rows["Big C"]["industry"] == "Manufacturing" and rows["Mine"]["industry"] == "Agriculture"
    # Someone else's record that appears after the check: the write itself refuses it, and nothing is kept.
    from src.modules.apps import records as R

    async def appeared_since(*args, **kwargs):
        return set()

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(R, "_not_theirs", appeared_since)
        with pytest.raises(AppForbidden, match="Nothing was imported"):
            await S.import_records(app, "accounts", [{"name": "New one"}, {"name": "Big C", "industry": "Education"}], OTHER,
                                   mode="upsert", key="name", actor=other)
    rows = {r["name"]: r for r in (await S.list_records(app, "accounts"))["records"]}
    assert rows["Big C"]["industry"] == "Manufacturing" and "New one" not in rows


@pytest.mark.asyncio
async def test_a_public_page_shows_a_records_cover_picture(env):
    from types import SimpleNamespace

    from src.modules.apps import pages
    from src.modules.apps.spec import parse

    S, org, _ = env
    app = await _app(S, org, "content")
    png = await S.save_file(app, "photo.png", "image/png", b"\x89PNG\r\n\x1a\n" + b"0" * 64, USER)
    pdf = await S.save_file(app, "notes.pdf", "application/pdf", b"%PDF-1.4 " + b"0" * 64, USER)
    post = await S.write_record(app, "posts", {"title": "Hello", "slug": "hello", "status": "Published",
                                               "publish_on": "2026-01-01", "cover": [pdf, png]}, USER)
    assert post["cover"] == [{"id": pdf["id"], "name": "notes.pdf", "size": pdf["size"]},
                             {"id": png["id"], "name": "photo.png", "size": png["size"]}]
    entity = parse(app.spec).entity("posts")
    cfg = pages.check_config(entity, {"title_field": "title", "cover_field": "cover", "slug_field": "slug",
                                      "conditions": [{"field": "status", "op": "eq", "value": "Published"}]})
    view = SimpleNamespace(config={**cfg, "link": {"slug": "news", "access": "public"}})
    listed = await pages.list_items(app, view, entity)
    assert listed["items"][0]["cover"] == f"/api/apps/public-pages/news/cover/{post['id']}"
    assert (await pages.get_item(app, view, entity, "hello"))["cover"] == listed["items"][0]["cover"]
    picture = await pages.cover(app, view, entity, post["id"])
    assert picture["content_type"] == "image/png" and picture["data"].startswith(b"\x89PNG")


@pytest.mark.asyncio
async def test_bulk_changes_and_saved_views(env):
    S, org, _ = env
    app = await _app(S, org, "crm")
    packaged = {v["id"] for v in await S.list_views(app, USER)}  # the CRM's own board, calendar and form
    mine = lambda views: [v["name"] for v in views if v["id"] not in packaged]  # noqa: E731
    acc = await S.write_record(app, "accounts", {"name": "A"}, USER)
    ids = [(await S.write_record(app, "deals", {"title": f"D{i}", "account": acc["id"]}, USER))["id"] for i in range(3)]
    assert (await S.bulk_update(app, "deals", ids[:2], {"stage": "Proposal Sent"}, USER))["updated"] == 2
    with pytest.raises(S.AppError):
        await S.bulk_update(app, "deals", ids[:2], {"stage": "Bogus"}, USER)
    await S.delete_records(app, "deals", ids[1:], USER)
    assert (await S.list_records(app, "deals"))["total"] == 1
    board = await S.save_view(app, USER, {"entity": "deals", "name": "Pipeline", "kind": "board",
                                          "config": {"group_by": "stage", "card_fields": ["amount"]}, "shared": True})
    with pytest.raises(S.AppError, match="choice"):
        await S.save_view(app, USER, {"entity": "deals", "name": "x", "kind": "board", "config": {"group_by": "title"}})
    await S.save_view(app, OTHER, {"entity": "activities", "name": "Mine", "kind": "calendar", "config": {"date_field": "due"}})
    assert mine(await S.list_views(app, USER)) == ["Pipeline"]  # the other person's private view stays theirs
    await S.delete_view(app, USER, board["id"])
    assert mine(await S.list_views(app, USER)) == []


@pytest.mark.asyncio
async def test_files_attach_download_and_erase(env):
    S, org, _ = env
    spec = {"name": "Docs", "entities": [{"name": "contracts", "fields": [{"name": "title", "required": True},
                                                                         {"name": "scan", "type": "file"}]}]}
    app = await S.load((await S.create_app(organization_id=org, project_id=None, user_id=USER, spec=spec))["id"], org)
    f = await S.save_file(app, "../../etc/contract.pdf", "application/pdf", b"%PDF-1.4 hello", USER)
    assert f["name"] == "contract.pdf"
    rec = await S.write_record(app, "contracts", {"title": "Supply", "scan": [f]}, USER)
    assert rec["scan"][0]["id"] == f["id"]
    opened = await S.open_file(app, f["id"])
    assert opened["data"] == b"%PDF-1.4 hello" and opened["name"] == "contract.pdf"
    out = await S.erase_record(app, "contracts", rec["id"], USER)
    assert out["files_removed"] == 1
    with pytest.raises(S.AppError, match="not found"):
        await S.open_file(app, f["id"])
    with pytest.raises(S.AppError, match="valid file"):
        await S.write_record(app, "contracts", {"title": "x", "scan": [{"name": "no id"}]}, USER)


@pytest.mark.asyncio
async def test_an_app_can_live_in_the_organizations_own_postgres(env, monkeypatch):
    monkeypatch.setenv("AISER_ALLOW_PRIVATE_DATASOURCE_HOSTS", "true")  # the test database is on this machine
    from src.modules.data.utils.credentials import encrypt_credentials

    S, org, engine = env
    url = engine.url
    source_id = str(uuid.uuid4())
    config = encrypt_credentials({"type": "postgresql", "db_type": "postgresql", "host": url.host, "port": url.port,
                                  "database": url.database, "username": url.username, "password": url.password})
    async with engine.begin() as conn:
        await conn.execute(sa.text("INSERT INTO data_sources (id, name, type, db_type, connection_config, organization_id, is_active) "
                                   "VALUES (:i, 'Our Postgres', 'database', 'postgresql', CAST(:c AS json), :o, true)"),
                           {"i": source_id, "c": json.dumps(config), "o": org})
    created = await S.create_app(organization_id=org, project_id=None, user_id=USER, template="hr",
                                 storage_target={"kind": "postgres", "data_source_id": source_id})
    assert created["storage"] == {"kind": "postgres", "data_source_id": source_id}
    app = await S.load(created["id"], org)
    dept = await S.write_record(app, "departments", {"name": "Sales"}, USER)
    assert (await S.get_record(app, "departments", dept["id"]))["name"] == "Sales"
    with pytest.raises(S.AppError, match="isn't available"):
        await S.create_app(organization_id=str(uuid.uuid4()), project_id=None, user_id=USER, template="hr",
                           storage_target={"kind": "postgres", "data_source_id": source_id})


@pytest.mark.asyncio
async def test_small_changes_by_name_apply_and_undo_back_to_the_version_before(env, monkeypatch):
    """The Agent's way to grow an app: changes by name, planned and applied on the app's own definition, then Undo
    from the task's card puts the version before back (and refuses once someone changed the app since)."""
    from src.core import tool_registry as TR
    from src.modules.apps import agent_undo as U
    from src.modules.apps.spec_edits import apply_edits

    S, org, _ = env
    app = await _app(S, org, "crm")
    before = app.version
    spec = apply_edits(app.spec, [
        {"op": "add_field", "table": "Deals", "field": {"name": "Win reason", "type": "choice", "choices": ["Price", "Fit"]}},
        {"op": "change_field", "table": "deals", "field": "title", "set": {"label": "Deal name"}},
    ])
    plan = await S.plan_change(app, spec)
    assert any("win_reason" in o["describe"] for o in plan["operations"]) and not plan["destructive"]
    await S.apply_change(str(app.id), spec, USER, expected_version=before)
    app = await S.load(str(app.id), org)
    acc = await S.write_record(app, "accounts", {"name": "A"}, USER)
    assert (await S.write_record(app, "deals", {"title": "x", "account": acc["id"], "win_reason": "Fit"}, USER))["win_reason"] == "Fit"

    async def apply_tool(caller, args):  # the apply route, without the HTTP hop
        out = await S.apply_change(args["app_id"], args["spec"], caller.user_id, args["allow_destructive"],
                                   args["expected_version"])
        return {"status": 200, "data": out}

    tool = TR.ToolSpec(name=U.APPLY_TOOL, description="x", input_schema={}, handler=apply_tool, tier=TR.ToolTier.INTERNAL)
    monkeypatch.setattr(U, "get_tool_registry", lambda: types.SimpleNamespace(get=lambda name: tool))
    caller = TR.ToolCaller(user_id=USER, organization_id=org)
    undo = {"app_id": str(app.id), "version": before, "expected": app.version}
    done = await U.restore_app_version(caller, undo)
    app = await S.load(str(app.id), org)
    deals = next(e for e in app.spec["entities"] if e["name"] == "deals")
    assert done["restored"] == before and "win_reason" not in [f["name"] for f in deals["fields"]]
    with pytest.raises(TR.ToolError, match="changed after this"):
        await U.restore_app_version(caller, undo)  # the app moved on (the undo itself was a change)


@pytest.mark.asyncio
async def test_undo_puts_back_the_records_a_task_changed_from_history(env, monkeypatch):
    """What an agent task changes is tagged with the task in the app's history; Undo on the task's card adds back
    what it deleted, puts back what it changed, removes what it added, and leaves what a person changed after it."""
    from src.core import tool_registry as TR
    from src.modules.apps import agent_undo as U
    from src.modules.authentication.delegated import IN_PROCESS_SCOPE, in_process_identity, mint_delegated_token

    S, org, _ = env
    app = await _app(S, org, "crm")
    acc = await S.write_record(app, "accounts", {"name": "Before"}, USER)
    kept = await S.write_record(app, "accounts", {"name": "Kept"}, USER)
    gone = await S.write_record(app, "accounts", {"name": "Gone"}, USER)
    run = str(uuid.uuid4())
    token = mint_delegated_token(user_id=USER, organization_id=org, run_id=run, scopes=(IN_PROCESS_SCOPE,))
    with in_process_identity(token):
        added = await S.write_record(app, "accounts", {"name": "Added by the task"}, USER)
        await S.write_record(app, "accounts", {"name": "Changed by the task"}, USER, acc["id"])
        await S.write_record(app, "accounts", {"name": "Task's"}, USER, kept["id"])
        await S.delete_record(app, "accounts", gone["id"], USER)
    await S.write_record(app, "accounts", {"name": "A person's, after"}, USER, kept["id"])  # theirs stays

    async def no_check(caller, app, permission):
        return None

    monkeypatch.setattr(U, "_actor_for_app", no_check)
    done = await U.undo_records(TR.ToolCaller(user_id=USER, organization_id=org, run_id=run),
                                {"app_id": str(app.id), "entity": "accounts"})
    assert done == {"put_back": 3, "left": 1}
    assert (await S.get_record(app, "accounts", acc["id"]))["name"] == "Before"
    assert (await S.get_record(app, "accounts", kept["id"]))["name"] == "A person's, after"
    assert (await S.get_record(app, "accounts", gone["id"]))["name"] == "Gone"
    names = [r["name"] for r in (await S.list_records(app, "accounts"))["records"]]
    assert "Added by the task" not in names and added["id"] not in [r["id"] for r in (await S.list_records(app, "accounts"))["records"]]


@pytest.mark.asyncio
async def test_a_field_changes_type_by_adding_one_and_copying_values_into_it(env):
    """Retyping without losing data: add the new field, copy the old one's values into it read as its type (what
    doesn't fit stays empty and is counted), and only a field the same change adds can be copied into."""
    from src.modules.apps import records as R
    from src.modules.apps.spec_edits import EditError, apply_edits, copies

    S, org, _ = env
    made = await S.create_app(organization_id=org, project_id=None, user_id=USER, spec={"name": "Stock", "entities": [
        {"name": "item", "fields": [{"name": "name", "type": "text"}, {"name": "price_text", "type": "text"},
                                     {"name": "grade_text", "type": "text"}, {"name": "ok_text", "type": "text"}]}]})
    app = await S.load(made["id"], org)
    for name, price, grade, ok in (("a", "1,200.50", "high", "Yes"), ("b", "abc", "LOW", "no"), ("c", None, "odd", "?")):
        await S.write_record(app, "item", {"name": name, "price_text": price, "grade_text": grade, "ok_text": ok}, USER)
    changes = [
        {"op": "add_field", "table": "item", "field": {"name": "Price", "type": "money"}},
        {"op": "add_field", "table": "item", "field": {"name": "Grade", "type": "choice", "choices": ["High", "Low"]}},
        {"op": "add_field", "table": "item", "field": {"name": "Ok", "type": "boolean"}},
        {"op": "copy_values", "table": "item", "from": "price_text", "to": "Price"},
        {"op": "copy_values", "table": "item", "from": "grade_text", "to": "grade"},
        {"op": "copy_values", "table": "item", "from": "ok_text", "to": "ok"},
    ]
    spec = apply_edits(app.spec, changes)
    steps = copies(spec, changes, app.spec)
    await S.apply_change(str(app.id), spec, USER, expected_version=app.version)
    app = await S.load(str(app.id), org)
    done = [await R.copy_field_values(app, c["table"], c["from"], c["to"], USER) for c in steps]
    assert done == [{"copied": 1, "left": 1}, {"copied": 2, "left": 1}, {"copied": 2, "left": 1}]
    rows = {r["name"]: r for r in (await S.list_records(app, "item"))["records"]}
    assert float(rows["a"]["price"]) == 1200.5 and rows["b"]["price"] is None and rows["c"]["price"] is None
    assert (rows["a"]["grade"], rows["b"]["grade"], rows["c"]["grade"]) == ("High", "Low", None)
    assert (rows["a"]["ok"], rows["b"]["ok"], rows["c"]["ok"]) == (True, False, None)
    with pytest.raises(EditError, match="field this change adds"):
        apply_edits(app.spec, [{"op": "copy_values", "table": "item", "from": "name", "to": "price_text"}])
    with pytest.raises(EditError, match="copy first"):
        apply_edits(app.spec, [{"op": "add_field", "table": "item", "field": {"name": "Label", "type": "text"}},
                               {"op": "copy_values", "table": "item", "from": "name", "to": "label"},
                               {"op": "remove_field", "table": "item", "field": "name"}])


async def test_a_redesign_is_tried_on_a_copy_with_recent_records_and_the_real_app_stays_as_it_was(env):
    """try_change: a private trial with the app's definition, its recent records (links kept where both ends came
    along, an archived record left out), then the changes, data-losing ones included; the real app is untouched."""
    from src.modules.apps.trial import order, try_change

    S, org, _ = env
    made = await S.create_app(organization_id=org, project_id=None, user_id=USER, spec={"name": "Sales", "entities": [
        {"name": "company", "fields": [{"name": "name", "type": "text"}]},
        {"name": "deal", "fields": [{"name": "title", "type": "text"}, {"name": "amount_text", "type": "text"},
                                     {"name": "company", "type": "relation", "relation": "company"}]}]})
    app = await S.load(made["id"], org)
    acme = await S.write_record(app, "company", {"name": "Acme"}, USER)
    await S.write_record(app, "deal", {"title": "Big", "amount_text": "1,000", "company": acme["id"]}, USER)
    gone = await S.write_record(app, "deal", {"title": "Old", "amount_text": "5"}, USER)
    await S.delete_record(app, "deal", gone["id"], USER)
    changes = [{"op": "add_field", "table": "deal", "field": {"name": "Amount", "type": "money"}},
               {"op": "copy_values", "table": "deal", "from": "amount_text", "to": "Amount"}]
    out = await try_change(app, USER, changes, None)
    assert out["trial_of"] == str(app.id) and out["records_copied"] == {"company": 1, "deal": 1}
    assert out["undo"] == {"handler": "archive_app", "args": {"app_id": out["id"]}} and out["name"].endswith("(trial)")
    trial = await S.load(out["id"], org)
    (deal,) = (await S.list_records(trial, "deal"))["records"]
    assert float(deal["amount"]) == 1000 and deal["company"] == acme["id"]
    real = await S.load(str(app.id), org)
    assert real.version == app.version and "amount" not in {f["name"] for f in real.spec["entities"][1]["fields"]}
    # A removal goes through on the trial without asking (it's a copy); the real app would still ask.
    out2 = await try_change(real, USER, [{"op": "remove_field", "table": "deal", "field": "amount_text"}], None)
    assert out2["applied"]
    assert order({"entities": [{"name": "b", "fields": [{"name": "a", "type": "relation", "relation": "a", "required": True}]},
                               {"name": "a", "fields": []}]}) == ["a", "b"]
