"""Every table holds tenant data behind row-level security, or is listed with the reason it doesn't
(alembic 2027_01_21_tenant_rls_all: EXCLUDED and GLOBAL). A new table fails here until it is decided."""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa

from tests.core.test_tenant_rls import URL

pytestmark = pytest.mark.skipif("127.0.0.1:55432" not in URL, reason="needs the throwaway database")


def _decided():
    path = Path(__file__).parents[2] / "alembic" / "versions" / "2027_01_21_tenant_rls_all.py"
    spec = importlib.util.spec_from_file_location("rls_all", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return {**mod.EXCLUDED, **mod.GLOBAL}


@pytest.mark.asyncio
async def test_every_table_is_protected_or_has_a_reason():
    from sqlalchemy.ext.asyncio import create_async_engine
    from sqlalchemy.pool import NullPool

    engine = create_async_engine(URL, poolclass=NullPool)
    async with engine.connect() as c:
        rows = (await c.execute(sa.text(
            "SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')"))).all()
    await engine.dispose()
    decided = _decided()
    undecided = sorted(t for t, rls, force in rows if not (rls and force) and t not in decided)
    assert not undecided, f"tables with neither row-level security nor a reason: {undecided}"
    both = sorted(t for t, rls, _ in rows if rls and t in decided)
    assert not both, f"listed as excluded but protected (remove from the list): {both}"
