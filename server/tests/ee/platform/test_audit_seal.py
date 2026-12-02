"""The audit log can't be edited, and edits that get past the database show (audit_seal.py)."""

import importlib.util
import pathlib
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import src.db.registry  # noqa: F401
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from src.db import session as S
from src.modules.platform import audit_seal as A

pytestmark = pytest.mark.skipif("not __import__('os').getenv('SANDBOX_TEST_DATABASE')", reason="needs the test database")


@pytest.fixture
async def db():
    path = pathlib.Path(__file__).resolve().parents[3] / "alembic/versions/2026_12_06_audit_seals.py"
    spec = importlib.util.spec_from_file_location("m", path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    statements = []
    m.op = type("op", (), {"execute": staticmethod(statements.append)})
    m.upgrade()
    async with S.async_session() as session:
        for sql in statements:
            await session.execute(text(sql))
        await session.commit()
        yield session
    await S.async_engine.dispose()


async def _org(db):
    org = str(uuid.uuid4())
    await db.execute(text("SET session_replication_role = replica"))  # the organization itself isn't needed
    for days_ago in (3, 3, 2):
        await db.execute(text("INSERT INTO audit_logs (id, event_type, category, org_id, action, metadata, created_at) "
                              "VALUES (gen_random_uuid(), 'x', 'data', CAST(:o AS uuid), 'read', '{\"a\": 1}', :t)"),
                         {"o": org, "t": datetime.now(timezone.utc) - timedelta(days=days_ago)})
    await db.execute(text("SET session_replication_role = DEFAULT"))
    await db.commit()
    return org


async def test_sealed_days_verify_and_a_change_or_removal_shows(db):
    org = await _org(db)
    assert await A.seal_finished_days(db) >= 2
    out = await A.verify(db, org)
    assert out["ok"] and out["days"] == 3 or out["days"] == 2, out
    assert await A.seal_finished_days(db) == 0  # nothing new to seal

    # Someone with the database's own powers edits an event (triggers off), then puts it back.
    await db.execute(text("SET session_replication_role = replica"))
    await db.execute(text("UPDATE audit_logs SET action = 'nothing to see' WHERE org_id = CAST(:o AS uuid) AND created_at < now() - interval '2 days 12 hours'"), {"o": org})
    await db.execute(text("SET session_replication_role = DEFAULT"))
    changed = await A.verify(db, org)
    assert not changed["ok"] and changed["problems"][0]["problem"] == "changed"
    await db.rollback()
    assert (await A.verify(db, org))["ok"]

    # Re-sealing in the database without the key doesn't help.
    await db.execute(text("UPDATE audit_seals SET digest = repeat('0', 64) WHERE org_id = CAST(:o AS uuid)"), {"o": org})
    assert not (await A.verify(db, org))["ok"]
    await db.rollback()


@pytest.mark.parametrize("sql", ["UPDATE audit_logs SET action = 'y' WHERE org_id = CAST(:o AS uuid)",
                                 "DELETE FROM audit_logs WHERE org_id = CAST(:o AS uuid)"])
async def test_the_database_refuses_edits(db, sql):
    org = await _org(db)
    with pytest.raises(DBAPIError, match="cannot be"):
        await db.execute(text(sql), {"o": org})
    await db.rollback()
    # Deleting an organization only clears its id on events.
    await db.execute(text("UPDATE audit_logs SET org_id = NULL WHERE org_id = CAST(:o AS uuid)"), {"o": org})
    await db.rollback()


async def test_retention_removes_whole_days_and_the_rest_still_verifies(db):
    org = await _org(db)
    await A.seal_finished_days(db)
    assert await A.purge_before(db, org, 2) == 2
    out = await A.verify(db, org)
    assert out["ok"] and out["first"] == str((datetime.now(timezone.utc) - timedelta(days=2)).date()), out
