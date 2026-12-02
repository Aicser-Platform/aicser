"""Sharing for editing never lends the owner's access (src/shared/coediting.py)."""
import os
import uuid

import pytest
from sqlalchemy import text

pytestmark = pytest.mark.skipif(os.getenv("SANDBOX_TEST_DATABASE") != "1", reason="needs the test database")


@pytest.fixture
async def made(request):
    import src.db.registry  # noqa: F401
    from src.db import session as S

    kind = request.param
    table, sched = f"{kind}s", f"{kind}_schedules"
    await S.async_engine.dispose()
    async with S.async_session() as db:
        owner, other, item = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
        for u in (owner, other):
            await db.execute(text("INSERT INTO users (id, user_id, email, username) VALUES (:u, :u, :e, :n)"),
                             {"u": u, "e": f"{u.hex[:10]}@example.org", "n": u.hex[:12]})
        if kind == "notebook":
            from src.modules.notebooks.models import Notebook as M
            row = M(id=item, user_id=owner, title="x", cells=[], version=1, visibility="private")
        else:
            from src.modules.workbooks.models import Workbook as M
            row = M(id=item, user_id=owner, title="x", doc=b"x", doc_size=1, ranges=[], version=1, visibility="private")
        db.add(row)
        await db.flush()
        yield kind, db, row, owner, other, sched
        await db.rollback()
    await S.async_engine.dispose()


@pytest.mark.parametrize("made", ["notebook", "workbook"], indirect=True)
async def test_a_run_uses_whoever_started_it_once_others_could_edit(made):
    from src.shared.coediting import SHARED_FOR_EDITING, runs_as

    kind, db, row, owner, other, _ = made
    row.visibility = "project"
    assert await runs_as(db, kind, row, "manual", other) == owner  # a viewer refreshing the owner's own work
    row.visibility = "project_edit"
    assert await runs_as(db, kind, row, "manual", other) == other
    assert await runs_as(db, kind, row, "agent", other) == other
    assert await runs_as(db, kind, row, "manual", owner) == owner
    # Taken back: what the others wrote may still be in it.
    if kind == "notebook":
        from src.modules.notebooks.audit import log_notebook_event as log
    else:
        from src.modules.workbooks.audit import log_workbook_event as log
    await log(db, **{f"{kind}_id": row.id}, user_id=owner, action=SHARED_FOR_EDITING)
    row.visibility = "project"
    assert await runs_as(db, kind, row, "manual", other) == other


@pytest.mark.parametrize("made", ["notebook", "workbook"], indirect=True)
async def test_only_the_owner_edits_what_runs_on_a_schedule(made, monkeypatch):
    from types import SimpleNamespace

    from src.modules.notebooks import notebook_access as na
    from src.modules.workbooks import workbook_access as wa

    kind, db, row, owner, other, sched = made
    access = na if kind == "notebook" else wa

    async def allowed(*a, **k):
        return None

    monkeypatch.setattr(access, "require_permission", allowed)
    row.visibility = "project_edit"
    me = SimpleNamespace(user_id=str(other), organization_id=None, project_id=None)
    assert await access.may_edit(db, row, me)
    await db.execute(text(f"INSERT INTO {sched} (id, {kind}_id, owner_id, enabled, frequency, hour, minute, weekday, timezone, notify, timeout_s, run_parameters, created_at, updated_at) "
                          "VALUES (gen_random_uuid(), :i, :o, true, 'daily', 8, 0, 0, 'UTC', 'always', 600, '{}', now(), now())"), {"i": row.id, "o": owner})
    assert not await access.may_edit(db, row, me)
    assert await access.may_edit(db, row, SimpleNamespace(user_id=str(owner), organization_id=None, project_id=None))
