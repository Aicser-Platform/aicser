"""App definitions become real PostgreSQL schemas: typed, constrained, linked, audited — and
changes are planned with what can lose data marked."""

import uuid

import pytest
import sqlalchemy as sa

from src.modules.apps import ddl, spec as S


@pytest.fixture
async def db():
    from sqlalchemy.ext.asyncio import create_async_engine
    from sqlalchemy.pool import NullPool

    from src.db.session import async_engine

    engine = create_async_engine(async_engine.url, poolclass=NullPool)  # one per test: its own event loop
    schema = f"app_test_{uuid.uuid4().hex[:10]}"
    yield engine, schema
    async with engine.begin() as conn:
        await conn.execute(sa.text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
    await engine.dispose()


async def _apply(engine, ops):
    async with engine.begin() as conn:
        for op in ops:
            for stmt in op["sql"]:
                await conn.execute(sa.text(stmt))


def test_definitions_are_checked():
    S.parse(S.TEMPLATES["crm"])
    with pytest.raises(Exception, match="isn't an entity"):
        S.parse({"name": "x", "entities": [{"name": "a", "fields": [{"name": "b", "type": "relation", "relation": "zz"}]}]})
    # A name the system keeps is taken as the person meant it: stored under another name, shown as written.
    field = S.parse({"name": "x", "entities": [{"name": "a", "fields": [{"name": "id"}]}]}).entities[0].fields[0]
    assert (field.name, field.label) == ("id_value", "id")
    with pytest.raises(Exception, match="lists its choices"):
        S.parse({"name": "x", "entities": [{"name": "a", "fields": [{"name": "c", "type": "choice"}]}]})


@pytest.mark.asyncio
async def test_a_crm_schema_enforces_its_rules_and_keeps_history(db):
    engine, schema = db
    crm = S.parse(S.TEMPLATES["crm"])
    await _apply(engine, ddl.plan(None, crm, schema))
    async with engine.begin() as conn:
        await conn.execute(sa.text("SELECT set_config('aicser.user', '11111111-1111-1111-1111-111111111111', true)"))
        acc = (await conn.execute(sa.text(f'INSERT INTO "{schema}".accounts (name, tier) VALUES (:n, :t) RETURNING id'),
                                  {"n": "Big C", "t": "A"})).scalar()
        await conn.execute(sa.text(f'INSERT INTO "{schema}".deals (title, account, amount, stage) VALUES (:t, :a, 1000, :s)'),
                           {"t": "Milo display", "a": acc, "s": "Qualification"})
        hist = (await conn.execute(sa.text(f'SELECT entity, op, changed_by FROM "{schema}"._history ORDER BY id'))).all()
    assert [(h[0], h[1]) for h in hist] == [("accounts", "INSERT"), ("deals", "INSERT")]
    assert hist[0][2] == "11111111-1111-1111-1111-111111111111"
    bad = [
        (f'INSERT INTO "{schema}".deals (title, account, stage) VALUES (\'x\', gen_random_uuid(), \'Qualification\')', "foreign key"),
        (f'INSERT INTO "{schema}".accounts (name, tier) VALUES (\'Other\', \'Gold\')', "check constraint"),
        (f'INSERT INTO "{schema}".accounts (name) VALUES (\'Big C\')', "duplicate key"),
        (f'INSERT INTO "{schema}".deals (title, account) VALUES (\'no stage\', \'{acc}\')', None),
    ]
    for stmt, message in bad:
        try:
            async with engine.begin() as conn:
                await conn.execute(sa.text(stmt))
            raised = None
        except Exception as exc:  # noqa: BLE001
            raised = str(exc).lower()
        if message:
            assert raised and message in raised, stmt
        else:
            assert raised is None  # stage has a default ("Qualification"), so it's filled in
    # Soft-deleted rows don't block a new one with the same unique value.
    async with engine.begin() as conn:
        await conn.execute(sa.text(f'UPDATE "{schema}".accounts SET deleted_at = now() WHERE name = \'Big C\''))
        await conn.execute(sa.text(f'INSERT INTO "{schema}".accounts (name) VALUES (\'Big C\')'))


@pytest.mark.asyncio
async def test_changes_are_planned_and_destructive_ones_marked(db):
    engine, schema = db
    v1 = S.parse(S.TEMPLATES["crm"])
    await _apply(engine, ddl.plan(None, v1, schema))
    raw = S.TEMPLATES["crm"]
    by_name = {e["name"]: e for e in raw["entities"]}
    accounts, contacts = by_name["accounts"], by_name["contacts"]
    # Only companies, contacts and deals stay: everything else is removed (activities among them).
    v2 = S.parse({**raw, "entities": [
        {**accounts, "fields": [*accounts["fields"], {"name": "segment", "type": "choice", "choices": ["SME", "Enterprise"]}]},
        {**contacts, "fields": [f for f in contacts["fields"] if f["name"] != "phone"]},
        by_name["deals"],
    ]})
    ops = ddl.plan(v1, v2, schema)
    by = {o["describe"]: o["destructive"] for o in ops}
    assert by["Add field accounts.segment (choice)"] is False
    assert by["Remove field contacts.phone and its values"] is True
    assert by["Remove table activities and all its records"] is True
    await _apply(engine, [o for o in ops if not o["destructive"]])
    async with engine.begin() as conn:
        await conn.execute(sa.text(f'INSERT INTO "{schema}".accounts (name, segment) VALUES (\'Lotte\', \'SME\')'))
