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

    import src.db.registry  # noqa: F401 - every model, so foreign keys resolve as in the server
    import src.db.session as session
    from src.modules.apps import service as S
    from src.modules.apps.models import AppDefinition, AppVersion

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)  # its own event loop
    maker = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(session, "async_engine", engine)
    monkeypatch.setattr(session, "async_session", maker)
    monkeypatch.setattr(S, "async_session", maker)
    org = str(uuid.uuid4())  # only this test's apps live in this organization
    async with engine.begin() as conn:
        await conn.execute(sa.text("INSERT INTO organizations (id, name) VALUES (:o, 'apps test org')"), {"o": org})
    yield S, org
    from src.modules.apps import access

    async with engine.begin() as conn:
        ids = (await conn.execute(sa.select(AppDefinition.id, AppDefinition.schema_name)
                                  .where(AppDefinition.organization_id == uuid.UUID(org)))).all()
        for app_id, schema in ids:
            for stmt in access.drop_role_statements(schema, engine.url.database):
                await conn.execute(sa.text(stmt))
            await conn.execute(sa.text(f'DROP SCHEMA IF EXISTS "{access.read_schema(schema)}" CASCADE'))
            await conn.execute(sa.text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
            await conn.execute(sa.delete(AppVersion).where(AppVersion.app_id == app_id))
            await conn.execute(sa.delete(AppDefinition).where(AppDefinition.id == app_id))
        sources = (await conn.execute(sa.text("SELECT id FROM data_sources WHERE organization_id = :o"), {"o": org})).scalars().all()
        for sid in sources:
            await conn.execute(sa.text("DELETE FROM data_source_access_grants WHERE data_source_id = :s"), {"s": sid})
            await conn.execute(sa.text("DELETE FROM data_sources WHERE id = :s"), {"s": sid})
        await conn.execute(sa.text("DELETE FROM projects WHERE organization_id = :o"), {"o": org})
        await conn.execute(sa.text("DELETE FROM organizations WHERE id = :o"), {"o": org})
    await engine.dispose()


@pytest.mark.asyncio
async def test_crm_records_are_validated_linked_and_audited(svc):
    S, org = svc
    created = await S.create_app(organization_id=org, project_id=None, user_id=USER, template="crm")
    app = await S.load(created["id"], org)
    assert created["version"] == 1 and {e["name"] for e in app.spec["entities"]} >= {"accounts", "deals"}
    with pytest.raises(S.AppError):
        await S.load(created["id"], str(uuid.uuid4()))  # another organization can't see it

    acc = await S.write_record(app, "accounts", {"name": "Big C", "tier": "A"}, USER)
    deal = await S.write_record(app, "deals", {"title": "Milo display", "account": acc["id"], "amount": "1250.50"}, USER)
    assert deal["stage"] == "Qualification" and float(deal["amount"]) == 1250.5  # default applied, money kept exact

    for bad in ({"name": "Big C"}, {"name": "Other", "tier": "Gold"}):  # duplicate name; unknown choice
        with pytest.raises(S.AppError):
            await S.write_record(app, "accounts", bad, USER)
    with pytest.raises(S.AppError):
        await S.write_record(app, "deals", {"title": "x", "account": str(uuid.uuid4())}, USER)  # no such account
    with pytest.raises(S.AppError):
        await S.get_record(app, "deals", "not-an-id")

    await S.write_record(app, "deals", {"stage": "Closed Won"}, USER, deal["id"])
    listed = await S.list_records(app, "deals", filters={"stage": "Closed Won"})
    assert listed["total"] == 1 and listed["records"][0]["id"] == deal["id"]
    assert (await S.list_records(app, "accounts", search="big"))["total"] == 1

    await S.delete_record(app, "deals", deal["id"], USER)
    assert (await S.list_records(app, "deals"))["total"] == 0
    assert (await S.get_record(app, "deals", deal["id"]))["deleted_at"]  # soft: still readable, out of lists

    changes = await S.history(app, "deals", deal["id"])
    # Newest first: the delete, the stage change (the package's "Kick-off when won" may add its own step), the insert.
    ops = [c["op"] for c in changes]
    assert ops[-1] == "INSERT" and ops.count("UPDATE") >= 2
    assert all(c["changed_by"] == USER for c in changes if c["op"] == "INSERT" or c["after"].get("deleted_at"))
    assert any(c["before"] and c["before"]["stage"] == "Qualification" and c["after"]["stage"] == "Closed Won" and
               c["changed_by"] == USER for c in changes)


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

    plan = await S.plan_change(app, spec)
    assert plan["version"] == 2 and any("cost_center" in d for d in plan["destructive"])
    assert any(o.get("table") == "departments" and o.get("records") is not None for o in plan["operations"])
    assert any("budget" in o["describe"] and not o["destructive"] for o in plan["operations"])

    with pytest.raises(S.AppError, match="lose data"):
        await S.apply_change(created["id"], spec, USER)
    with pytest.raises(S.AppConflict):
        await S.apply_change(created["id"], spec, USER, allow_destructive=True, expected_version=7)  # plan made on another version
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



@pytest.mark.asyncio
async def test_a_stale_edit_is_refused_with_what_is_there_now(svc):
    S, org = svc
    app = await S.load((await S.create_app(organization_id=org, project_id=None, user_id=USER, template="crm"))["id"], org)
    acc = await S.write_record(app, "accounts", {"name": "Lotte"}, USER)
    mine = await S.write_record(app, "accounts", {"tier": "A"}, USER, acc["id"], expected_updated_at=acc["updated_at"])
    with pytest.raises(S.AppConflict) as caught:  # a second person still holding the first read
        await S.write_record(app, "accounts", {"tier": "C"}, USER, acc["id"], expected_updated_at=acc["updated_at"])
    assert caught.value.current["tier"] == "A" == mine["tier"]


@pytest.mark.asyncio
async def test_restore_and_erasure(svc):
    S, org = svc
    app = await S.load((await S.create_app(organization_id=org, project_id=None, user_id=USER, template="crm"))["id"], org)
    c = await S.write_record(app, "contacts", {"full_name": "Nguyen Van A", "email": "a@example.com"}, USER)
    await S.delete_record(app, "contacts", c["id"], USER)
    assert (await S.restore_record(app, "contacts", c["id"], USER))["deleted_at"] is None
    out = await S.erase_record(app, "contacts", c["id"], USER)
    assert out["erased"] == c["id"]
    changes = await S.history(app, "contacts", c["id"])
    assert changes[0]["op"] == "ERASE" and all(x["before"] is None and x["after"] is None for x in changes)
    with pytest.raises(S.AppError):
        await S.get_record(app, "contacts", c["id"])


@pytest.mark.asyncio
async def test_published_app_reads_live_records_only_and_cannot_write(svc, monkeypatch):
    import asyncpg

    from src.modules.apps import access
    import src.db.session as session

    S, org = svc
    async with session.async_engine.begin() as conn:
        project = (await conn.execute(sa.text("INSERT INTO projects (organization_id, name) VALUES (:o, 'apps test') RETURNING id"),
                                      {"o": org})).scalar()
    app = await S.load((await S.create_app(organization_id=org, project_id=str(project), user_id=USER, template="crm"))["id"], org)
    live = await S.write_record(app, "accounts", {"name": "Live"}, USER)
    gone = await S.write_record(app, "accounts", {"name": "Gone"}, USER)
    await S.delete_record(app, "accounts", gone["id"], USER)
    with pytest.raises(S.AppError, match="limited to some people"):  # closed by default
        await S.publish(str(app.id), USER)
    await S.set_access(app, {"default_role": "viewer"}, None)
    out = await S.publish(str(app.id), USER)
    assert out["published"] and out["data_source_id"]
    assert (await S.publish(str(app.id), USER))["data_source_id"] == out["data_source_id"]  # once

    async with session.async_engine.connect() as conn:
        cfg = (await conn.execute(sa.text("SELECT connection_config FROM data_sources WHERE id = :i"), {"i": out["data_source_id"]})).scalar()
    from src.modules.data.utils.credentials import decrypt_credentials

    cfg = decrypt_credentials(cfg if isinstance(cfg, dict) else __import__("json").loads(cfg))
    assert cfg["username"] == access.role_name(app.schema_name) and await access.is_app_target(cfg)
    assert not await access.is_app_target({**cfg, "username": "postgres"})  # the exemption is only for this role
    assert not await access.is_app_target({**cfg, "host": "10.0.0.5"})

    url = session.async_engine.url
    role = await asyncpg.connect(host=url.host, port=url.port, database=url.database, user=cfg["username"], password=cfg["password"])
    try:
        names = [r[0] for r in await role.fetch("SELECT name FROM accounts")]  # search_path is the reporting schema
        assert names == ["Live"]
        for stmt in ("INSERT INTO accounts (id, name) VALUES (gen_random_uuid(), 'x')",
                     f'SELECT * FROM "{app.schema_name}".accounts', f'SELECT * FROM "{app.schema_name}"._history'):
            with pytest.raises(asyncpg.PostgresError):
                await role.execute(stmt)
    finally:
        await role.close()

    # A change to the definition keeps the views (and the role's access) in step.
    spec = dict(app.spec)
    spec["entities"] = [dict(e) for e in spec["entities"]]
    accounts = next(e for e in spec["entities"] if e["name"] == "accounts")
    accounts["fields"] = accounts["fields"] + [{"name": "segment", "type": "text"}]
    await S.apply_change(str(app.id), spec, USER)
    role = await asyncpg.connect(host=url.host, port=url.port, database=url.database, user=cfg["username"], password=cfg["password"])
    try:
        assert (await role.fetchrow("SELECT segment FROM accounts")) is not None
    finally:
        await role.close()

    # Hosted Aicser refuses the platform's own database as a data source, except this app's sign-in.
    import src.shared.datasource_target as target

    with monkeypatch.context() as m:
        m.setattr(target, "private_targets_allowed", lambda: False)
        m.setattr(access, "platform_target", lambda: {"host": "postgres", "port": int(cfg["port"]), "database": cfg["database"]})
        hosted = {**cfg, "host": "postgres"}
        assert await target.datasource_target_refusal(hosted, "postgresql") is None
        assert await target.datasource_target_refusal({**hosted, "username": "postgres"}, "postgresql")
        assert await target.datasource_target_refusal({**hosted, "uri": "postgresql://x@10.1.1.1/db"}, "postgresql")

    await S.unpublish(str(app.id), USER)
    with pytest.raises(Exception):
        await asyncpg.connect(host=url.host, port=url.port, database=url.database, user=cfg["username"], password=cfg["password"])
