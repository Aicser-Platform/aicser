"""Saved tools in a real database: versions, sharing, and whose tool is whose. Needs the throwaway database
(scripts/test-server-db.sh; TEST_AS_APP_ROLE=1 runs it under row-level security, as in production)."""

import os
import uuid

import pytest
import sqlalchemy as sa

from src.core.tool_registry import ToolCaller, ToolError
from src.modules.agent import made_tools as M

pytestmark = pytest.mark.skipif("127.0.0.1:55432" not in os.getenv("DATABASE_URL", ""), reason="needs the throwaway database")

DRAFT = {"name": "double", "description": "Doubles the number it is given, for tests.", "code": "args['n'] * 2",
         "inputs": [{"name": "n", "type": "integer"}]}


@pytest.fixture
async def people(monkeypatch):
    """Two people in one organization and one in another; the sandbox answers 4."""
    from src.core import tenant_scope
    from src.db.session import async_engine, async_session

    org, other = str(uuid.uuid4()), str(uuid.uuid4())
    ann, ben, cat = (str(uuid.uuid4()) for _ in range(3))
    with tenant_scope.system("test: set up"):
        async with async_session() as db:
            kind = (await db.execute(sa.text("SELECT udt_name FROM information_schema.columns WHERE table_name = 'roles' "
                                             "AND column_name = 'scope'"))).scalar()
            role = (await db.execute(sa.text(f"INSERT INTO roles (name, display_name, scope) VALUES (:n, 'made tools', "
                                             f"(enum_range(NULL::{kind}))[1]) RETURNING id"), {"n": "made-" + org[:8]})).scalar()
            for o in (org, other):
                await db.execute(sa.text("INSERT INTO organizations (id, name) VALUES (:o, 'made tools')"), {"o": o})
            for u, o in ((ann, org), (ben, org), (cat, other)):
                await db.execute(sa.text("INSERT INTO users (id, email) VALUES (:u, :e)"), {"u": u, "e": f"{u}@made.test"})
                await db.execute(sa.text("INSERT INTO user_roles (user_id, role_id, organization_id, is_active, is_deleted) "
                                         "VALUES (:u, :r, :o, true, false)"), {"u": u, "r": role, "o": o})
            await db.commit()

    async def run(user_id, code, **kw):
        return {"status": "ok", "output": {"text": "4"}}

    async def no_audit(*a):
        return None

    monkeypatch.setattr("ee.modules.notebook_runs.service.run_python_as", run)
    monkeypatch.setattr(M, "_audit", no_audit)

    def as_(user, o):
        tenant_scope.set_person(user)
        return ToolCaller(user_id=user, organization_id=o)

    yield lambda who: {"ann": lambda: as_(ann, org), "ben": lambda: as_(ben, org), "cat": lambda: as_(cat, other)}[who]()
    tenant_scope._scope.set(None)
    await async_engine.dispose()


async def _save(caller, **change):
    draft = {**DRAFT, **change}
    await M.try_new_tool(caller, {**draft, "sample": {"n": 2}})
    return await M.save_new_tool(caller, draft)


async def _names(caller):
    return [t["name"] for t in await M.list_made(caller.user_id, caller.organization_id)]


@pytest.mark.asyncio
async def test_a_saved_tool_is_private_until_shared_and_a_new_version_is_private_again(people):
    ann = people("ann")
    assert (await _save(ann))["version"] == 1
    tool = (await M.list_made(ann.user_id, ann.organization_id))[0]
    assert (await M.run_made(ann, tool["id"], {"n": 2}))["text"] == "4"
    assert (await M.get_made(tool["id"], ann.user_id, ann.organization_id))["run_count"] == 1

    ben = people("ben")
    assert await _names(ben) == []
    with pytest.raises(ToolError, match="removed"):
        await M.run_made(ben, tool["id"], {"n": 2})

    ann = people("ann")
    await M.set_made(ann, tool["id"], scope="org")
    ben = people("ben")
    assert await _names(ben) == ["double"]
    assert int((await M.made_tool_specs(ben))[0].tier) == 0
    assert (await M.run_made(ben, tool["id"], {"n": 2}))["text"] == "4"
    cat = people("cat")
    assert await _names(cat) == [] and await M.get_made(tool["id"], cat.user_id, cat.organization_id) is None

    ann = people("ann")
    assert (await _save(ann, code="args['n'] + args['n']"))["version"] == 2
    assert await _names(people("ben")) == []

    ann = people("ann")
    await M.set_made(ann, tool["id"], enabled=False)
    assert await M.made_tool_specs(ann) == []
    with pytest.raises(ToolError, match="switched off"):
        await M.run_made(ann, tool["id"], {"n": 2})
    await M.set_made(ann, tool["id"], delete=True)
    assert await _names(ann) == []
    assert (await _save(ann))["version"] == 1  # the name is free again


@pytest.mark.asyncio
async def test_code_changed_in_the_database_does_not_run(people):
    from src.db.session import async_session

    ann = people("ann")
    await _save(ann)
    tool = (await M.list_made(ann.user_id, ann.organization_id))[0]
    async with async_session() as db:
        await db.execute(sa.text("UPDATE agent_made_tools SET code = '1' WHERE id = :i"), {"i": tool["id"]})
        await db.commit()
    with pytest.raises(ToolError, match="altered"):
        await M.run_made(ann, tool["id"], {"n": 2})
