"""Why can this person see this? (governance/why.py), against a real database; skipped without one."""

import uuid

import pytest

pytestmark = pytest.mark.asyncio


@pytest.fixture
async def maker(monkeypatch):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session
    from src.modules.governance import why

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    try:
        async with engine.connect() as c:
            await c.execute(text("SELECT 1 FROM user_roles LIMIT 1"))
            await c.execute(text("SELECT 1 FROM dashboards LIMIT 1"))
    except Exception:  # noqa: BLE001
        await engine.dispose()
        pytest.skip("needs the test database (scripts/test-server-db.sh)")
    m = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(why, "async_session", m)
    yield m
    await engine.dispose()


async def test_an_unknown_kind_or_another_organizations_item_says_so(maker):
    from src.modules.governance.why import explain

    assert (await explain("spreadsheet", "x", "y", "z"))["found"] is False
    out = await explain("dashboard", str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4()))
    assert out["found"] is False and "isn't in this organization" in out["reason"]
