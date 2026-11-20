"""Apps end to end: create from a template, work with records (validated, linked, audited), and
change the definition — safe steps apply, destructive ones need approval and keep a backup."""

import uuid

import pytest
import sqlalchemy as sa

USER = "22222222-2222-2222-2222-222222222222"


@pytest.fixture
async def svc(monkeypatch):
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session
    from src.modules.apps import service as S
    from src.modules.apps.models import AppDefinition, AppVersion

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)  # its own event loop
    monkeypatch.setattr(session, "async_engine", engine)
    monkeypatch.setattr(S, "async_session", async_sessionmaker(engine, expire_on_commit=False))
    org = str(uuid.uuid4())  # only this test's apps live in this organization
    yield S, org
    async with engine.begin() as conn:
        ids = (await conn.execute(sa.select(AppDefinition.id, AppDefinition.schema_name)
                                  .where(AppDefinition.organization_id == uuid.UUID(org)))).all()
        for app_id, schema in ids:
            await conn.execute(sa.text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
            await conn.execute(sa.delete(AppVersion).where(AppVersion.app_id == app_id))
            await conn.execute(sa.delete(AppDefinition).where(AppDefinition.id == app_id))
    await engine.dispose()


@pytest.mark.asyncio
async def test_crm_records_are_validated_linked_and_audited(svc):
    S, org = svc
    created = await S.create_app(organization_id=org, project_id=None, user_id=USER, template="crm")
    app = await S.load(created["id"], org)
    assert created["version"] == 1 and {e["name"] for e in app.spec["entities"]} >= {"accounts", "deals"}
    with pytest.raises(S.AppError):
        await S.load(created["id"], str(uuid.uuid4()))  # another organization can't see it

    acc = await S.write_record(app, "accounts", {"name": "Big C", "tier": "Key"}, USER)
    deal = await S.write_record(app, "deals", {"title": "Milo display", "account": acc["id"], "amount": "1250.50"}, USER)
    assert deal["stage"] == "Lead" and float(deal["amount"]) == 1250.5  # default applied, money kept exact

    for bad in ({"name": "Big C"}, {"name": "Other", "tier": "Gold"}):  # duplicate name; unknown choice
        with pytest.raises(S.AppError):
            await S.write_record(app, "accounts", bad, USER)
    with pytest.raises(S.AppError):
        await S.write_record(app, "deals", {"title": "x", "account": str(uuid.uuid4())}, USER)  # no such account
    with pytest.raises(S.AppError):
        await S.get_record(app, "deals", "not-an-id")

    await S.write_record(app, "deals", {"stage": "Won"}, USER, deal["id"])
    listed = await S.list_records(app, "deals", filters={"stage": "Won"})
    assert listed["total"] == 1 and listed["records"][0]["id"] == deal["id"]
    assert (await S.list_records(app, "accounts", search="big"))["total"] == 1

    await S.delete_record(app, "deals", deal["id"], USER)
    assert (await S.list_records(app, "deals"))["total"] == 0
    assert (await S.get_record(app, "deals", deal["id"]))["deleted_at"]  # soft: still readable, out of lists

    changes = await S.history(app, "deals", deal["id"])
    assert [c["op"] for c in changes] == ["UPDATE", "UPDATE", "INSERT"]
    assert all(c["changed_by"] == USER for c in changes)
    assert changes[1]["before"]["stage"] == "Lead" and changes[1]["after"]["stage"] == "Won"


@pytest.mark.asyncio
async def test_changes_are_planned_and_destructive_ones_backed_up(svc):
    S, org = svc
    created = await S.create_app(organization_id=org, project_id=None, user_id=USER, template="hr")
    app = await S.load(created["id"], org)
    dept = await S.write_record(app, "departments", {"name": "Sales", "cost_center": "CC-1"}, USER)

    spec = dict(app.spec)
    spec["entities"] = [dict(e) for e in spec["entities"]]
    deps = next(e for e in spec["entities"] if e["name"] == "departments")
    deps["fields"] = [f for f in deps["fields"] if f["name"] != "cost_center"] + [{"name": "budget", "type": "money"}]

    plan = S.plan_change(app, spec)
    assert plan["version"] == 2 and any("cost_center" in d for d in plan["destructive"])
    assert any("budget" in o["describe"] and not o["destructive"] for o in plan["operations"])

    with pytest.raises(S.AppError, match="lose data"):
        await S.apply_change(created["id"], spec, USER)
    done = await S.apply_change(created["id"], spec, USER, allow_destructive=True)
    assert done["version"] == 2 and done["backups"] == ["_backup_v2_departments"]

    app = await S.load(created["id"], org)
    row = await S.get_record(app, "departments", dept["id"])
    assert "cost_center" not in row and "budget" in row
    import src.db.session as session

    async with session.async_engine.connect() as conn:
        kept = (await conn.execute(sa.text(f'SELECT cost_center FROM "{app.schema_name}"."_backup_v2_departments"'))).scalar()
    assert kept == "CC-1"


@pytest.mark.asyncio
async def test_archiving_keeps_records_and_dropping_removes_them(svc):
    S, org = svc
    kept = await S.create_app(organization_id=org, project_id=None, user_id=USER, template="invoicing")
    gone = await S.create_app(organization_id=org, project_id=None, user_id=USER, template="invoicing")
    await S.delete_app(kept["id"], USER)
    await S.delete_app(gone["id"], USER, drop_data=True)
    assert [a for a in await S.list_apps(org, None)] == []
    with pytest.raises(S.AppError):
        await S.load(kept["id"], org)
    import src.db.session as session

    async with session.async_engine.connect() as conn:
        schemas = set((await conn.execute(sa.text("SELECT nspname FROM pg_namespace"))).scalars())
    assert kept["schema"] in schemas and gone["schema"] not in schemas
