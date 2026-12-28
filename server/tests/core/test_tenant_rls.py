"""Row-level security on Aicser's own database, as the server sees it when it runs as its own role
(scripts/db_roles.py, alembic 2027_01_18_tenant_rls, src/core/tenant_scope.py): a person reaches their
organizations' rows and their own personal ones, system work reaches all, and nobody writes into another
organization. Needs the throwaway database (scripts/test-server-db.sh)."""

import importlib.util
import os
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa

URL = os.getenv("DATABASE_URL", "")
pytestmark = [
    pytest.mark.skipif("127.0.0.1:55432" not in URL, reason="needs the throwaway database"),
    # TEST_AS_APP_ROLE=1 already runs every test as the app role; this file makes that role itself, as the owner.
    pytest.mark.skipif("//aicser:" not in URL, reason="needs the owner account"),
]

ROLE, PASSWORD = "aicser_app_test", "rls-test-" + uuid.uuid4().hex


def _db_roles():
    spec = importlib.util.spec_from_file_location("db_roles", Path(__file__).parents[2] / "scripts" / "db_roles.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture
async def world(monkeypatch):
    from sqlalchemy.ext.asyncio import create_async_engine
    from sqlalchemy.pool import NullPool

    from src.core import tenant_scope

    owner = create_async_engine(URL, poolclass=NullPool)
    a, b, ua, ub = (str(uuid.uuid4()) for _ in range(4))
    ids = {"a": "rls-a-" + a[:8], "b": "rls-b-" + a[:8], "p": "rls-p-" + a[:8]}
    schema = "app_rls" + a.replace("-", "")[:12]
    async with owner.begin() as c:
        scope_type = (await c.execute(sa.text(
            "SELECT udt_name FROM information_schema.columns WHERE table_name = 'roles' AND column_name = 'scope'"))).scalar()
        role_id = (await c.execute(sa.text(
            f"INSERT INTO roles (name, display_name, scope) VALUES (:n, 'rls test', (enum_range(NULL::{scope_type}))[1]) "
            "RETURNING id"), {"n": "rls-" + a[:8]})).scalar()
        for org in (a, b):
            await c.execute(sa.text("INSERT INTO organizations (id, name) VALUES (:o, 'rls test')"), {"o": org})
        for user, org in ((ua, a), (ub, b)):
            await c.execute(sa.text("INSERT INTO users (id, email) VALUES (:u, :e)"), {"u": user, "e": f"{user}@rls.test"})
            await c.execute(sa.text("INSERT INTO user_roles (user_id, role_id, organization_id, is_active, is_deleted) "
                                    "VALUES (:u, :r, :o, true, false)"), {"u": user, "r": role_id, "o": org})
        for key, org, user in (("a", a, None), ("b", b, None), ("p", None, ua)):
            await c.execute(sa.text("INSERT INTO data_sources (id, name, type, organization_id, user_id) "
                                    "VALUES (:i, 'rls', 'file', :o, :u)"), {"i": ids[key], "o": org, "u": user})
        # An app schema the owner made before the switch: the app role must be able to change it afterwards.
        await c.execute(sa.text(f'CREATE SCHEMA "{schema}"'))
        await c.execute(sa.text(f'CREATE TABLE "{schema}".things (id serial PRIMARY KEY)'))

    monkeypatch.setenv("AISER_DB_APP_ROLE", ROLE)
    monkeypatch.setenv("AISER_DB_APP_PASSWORD", PASSWORD)
    await _db_roles().setup()
    app_url = URL.replace("//aicser:aicser@", f"//{ROLE}:{PASSWORD}@")
    assert app_url != URL
    app = create_async_engine(app_url, poolclass=NullPool)
    tenant_scope.install(app)
    try:
        yield app, ids, (a, b, ua, ub), schema
    finally:
        tenant_scope._scope.set(None)
        await app.dispose()
        async with owner.begin() as c:
            await c.execute(sa.text("DELETE FROM data_sources WHERE id LIKE :p"), {"p": "rls-%-" + a[:8]})
            await c.execute(sa.text("DELETE FROM user_roles WHERE role_id = :r"), {"r": role_id})
            await c.execute(sa.text("DELETE FROM users WHERE id IN (:x, :y)"), {"x": ua, "y": ub})
            await c.execute(sa.text("DELETE FROM organizations WHERE id IN (:x, :y)"), {"x": a, "y": b})
            await c.execute(sa.text("DELETE FROM roles WHERE id = :r"), {"r": role_id})
            await c.execute(sa.text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        await owner.dispose()


async def _seen(app, ids):
    async with app.connect() as c:
        rows = (await c.execute(sa.text("SELECT id FROM data_sources WHERE id = ANY(:ids)"), {"ids": list(ids.values())})).all()
    return {k for k, v in ids.items() if v in {r[0] for r in rows}}


@pytest.mark.asyncio
async def test_a_person_sees_their_organizations_and_their_own_rows_only(world):
    from src.core import tenant_scope

    app, ids, (a, b, ua, ub), _ = world
    async with app.connect() as c:
        su, bypass = (await c.execute(sa.text("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"))).one()
    assert not su and not bypass

    tenant_scope.set_person(ua)
    assert await _seen(app, ids) == {"a", "p"}
    tenant_scope.set_person(ub)
    assert await _seen(app, ids) == {"b"}
    tenant_scope.set_person("not-a-uuid")
    assert await _seen(app, ids) == set()  # an identity Postgres can't read sees nothing
    with tenant_scope.system("test: all organizations"):
        assert await _seen(app, ids) == {"a", "b", "p"}
    tenant_scope._scope.set(None)
    assert await _seen(app, ids) == {"a", "b", "p"}  # no person (a job, a webhook): system work


@pytest.mark.asyncio
async def test_nobody_writes_into_another_organization(world):
    from src.core import tenant_scope

    app, ids, (a, b, ua, ub), _ = world
    tenant_scope.set_person(ua)
    with pytest.raises(sa.exc.DBAPIError, match="row-level security"):
        async with app.begin() as c:
            await c.execute(sa.text("INSERT INTO data_sources (id, name, type, organization_id) VALUES (:i, 'x', 'file', :o)"),
                            {"i": "rls-x-" + a[:8], "o": b})
    async with app.begin() as c:
        moved = await c.execute(sa.text("UPDATE data_sources SET name = 'taken' WHERE id = :i"), {"i": ids["b"]})
        assert moved.rowcount == 0
        with pytest.raises(sa.exc.DBAPIError, match="row-level security"):
            async with c.begin_nested():
                await c.execute(sa.text("UPDATE data_sources SET organization_id = :o WHERE id = :i"), {"o": b, "i": ids["a"]})


@pytest.mark.asyncio
async def test_the_scope_follows_the_person_within_one_transaction(world):
    from src.core import tenant_scope

    app, ids, (a, b, ua, ub), _ = world
    async with app.begin() as c:
        q = sa.text("SELECT count(*) FROM data_sources WHERE id = ANY(:ids)")
        assert (await c.execute(q, {"ids": list(ids.values())})).scalar() == 3
        tenant_scope.set_person(ub)  # sign-in finished after the session began
        assert (await c.execute(q, {"ids": list(ids.values())})).scalar() == 1


@pytest.mark.asyncio
async def test_the_app_role_still_runs_its_own_ddl(world):
    from src.modules.apps import access

    app, ids, (a, b, ua, ub), schema = world
    database = URL.rsplit("/", 1)[1]
    async with app.begin() as c:
        await c.execute(sa.text(f'ALTER TABLE "{schema}".things ADD COLUMN label text'))  # made by the owner before
        # The read schema's grants belong to a real app; the role itself is what this checks.
        for stmt in access.role_statements(schema, database, "pw-" + uuid.uuid4().hex)[:-len(access.grant_statements(schema))]:
            await c.execute(sa.text(stmt))
    async with app.begin() as c:
        for stmt in access.drop_role_statements(schema, database):
            await c.execute(sa.text(stmt))
        gone = (await c.execute(sa.text("SELECT count(*) FROM pg_roles WHERE rolname = :r"),
                                {"r": access.role_name(schema)})).scalar()
    assert gone == 0


@pytest.mark.asyncio
async def test_a_buyers_sale_is_kept_for_the_shop_and_seen_only_there(world):
    """The shop's payout ledger: a buyer from elsewhere can't write or read it, except as the checkout's system work."""
    from src.core import tenant_scope

    app, _, (a, b, ua, ub), _ = world
    order = "rls-" + a[:8]
    add = sa.text("INSERT INTO marketplace_payouts (organization_id, app_id, order_id, order_number, gross_amount, "
                  "commission_pct, platform_fee, vendor_net) VALUES (:o, :o, :n, '1', 10, 5, 0.5, 9.5)")
    count = sa.text("SELECT count(*) FROM marketplace_payouts WHERE order_id = :n")
    tenant_scope.set_person(ub)
    with pytest.raises(sa.exc.DBAPIError, match="row-level security"):
        async with app.begin() as c:
            await c.execute(add, {"o": a, "n": order})
    with tenant_scope.system("test: checkout"):
        async with app.begin() as c:
            await c.execute(add, {"o": a, "n": order})
    async with app.connect() as c:
        assert (await c.execute(count, {"n": order})).scalar() == 0
    tenant_scope.set_person(ua)
    async with app.begin() as c:
        assert (await c.execute(count, {"n": order})).scalar() == 1
        await c.execute(sa.text("DELETE FROM marketplace_payouts WHERE order_id = :n"), {"n": order})
