"""A plan's history window puts things away, never the night a trial ends, and an upgrade brings them back."""

import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import src.db.registry  # noqa: F401
from sqlalchemy import text

from src.db import session as S
from src.modules.data.services import data_retention_service as R

pytestmark = pytest.mark.skipif(not os.getenv("SANDBOX_TEST_DATABASE"), reason="needs the test database")


@pytest.fixture
async def ctx(monkeypatch):
    plan = {"slug": "free"}

    async def current(org, db):
        return plan["slug"]

    monkeypatch.setattr(R, "get_organization_plan", current)
    removed = []

    class Storage:
        async def delete_file(self, key, project):
            removed.append(key)

    monkeypatch.setattr(R, "UploadDatasourceStorageService", Storage)
    await S.async_engine.dispose()  # each test has its own event loop
    async with S.async_session() as db:
        await db.execute(text("""CREATE TABLE IF NOT EXISTS retention_hidden (kind varchar(16) NOT NULL, item_id varchar(64) NOT NULL,
            organization_id uuid NOT NULL, last_used timestamptz NOT NULL, hidden_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (kind, item_id))"""))
        await db.commit()
        org, project = uuid.uuid4(), uuid.uuid4()
        await db.execute(text("INSERT INTO organizations (id, name, slug) VALUES (:o, 'R', :s)"), {"o": org, "s": f"r-{org.hex[:10]}"})
        await db.execute(text("INSERT INTO projects (id, name, organization_id) VALUES (:p, 'P', :o)"), {"p": project, "o": org})

        async def file(days_made, days_used=None):
            fid = f"ds-{uuid.uuid4().hex[:12]}"
            now = datetime.now(timezone.utc)
            await db.execute(text("INSERT INTO data_sources (id, name, type, project_id, organization_id, file_path, created_at, last_accessed, is_active) "
                                  "VALUES (:i, 'f', 'file', :p, :o, :k, :c, :u, true)"),
                             {"i": fid, "p": project, "o": org, "k": f"k-{fid}", "c": now - timedelta(days=days_made),
                              "u": now - timedelta(days=days_used) if days_used is not None else None})
            await db.commit()
            return fid

        async def active(fid):
            return (await db.execute(text("SELECT is_active FROM data_sources WHERE id = :i"), {"i": fid})).scalar()

        yield type("C", (), dict(db=db, org=str(org), plan=plan, file=staticmethod(file), active=staticmethod(active), removed=removed))
    await S.async_engine.dispose()


async def subscription(db, org, **values):
    pid = (await db.execute(text("SELECT id FROM subscription_plans WHERE slug = 'free' LIMIT 1"))).scalar()
    if pid is None:
        pid = (await db.execute(text("INSERT INTO subscription_plans (slug, name, price_cents) VALUES ('free', 'Free', 0) RETURNING id"))).scalar()
    cols = ", ".join(values)
    await db.execute(text(f"INSERT INTO organization_subscriptions (organization_id, plan_id, status, {cols}) VALUES (CAST(:o AS uuid), :p, 'active', "
                          + ", ".join(f":{c}" for c in values) + ")"), {"o": org, "p": pid, **values})
    await db.commit()


async def test_last_use_counts_and_an_upgrade_brings_it_back_with_its_file(ctx):
    old, used, new = await ctx.file(60), await ctx.file(60, days_used=3), await ctx.file(2)
    service = R.DataRetentionService(ctx.db)
    assert await service.cleanup_expired_file_sources(ctx.org) == 1
    assert [await ctx.active(f) for f in (old, used, new)] == [False, True, True] and ctx.removed == []
    assert await R.hidden_counts(ctx.db, ctx.org) == {"file": 1}
    assert await service.cleanup_expired_file_sources(ctx.org) == 0  # once
    ctx.plan["slug"] = "team"
    assert await service.restore_for(ctx.org) == 1
    assert await ctx.active(old) is True and await R.hidden_counts(ctx.db, ctx.org) == {}


@pytest.mark.parametrize("ended_days_ago,kept", [(0, True), (20, True), (45, False)])
async def test_nothing_is_put_away_for_a_month_after_a_trial_ends(ctx, ended_days_ago, kept):
    await subscription(ctx.db, ctx.org, trial_used_at=datetime.now(timezone.utc) - timedelta(days=R.TRIAL_DAYS + ended_days_ago))
    f = await ctx.file(60)
    await R.DataRetentionService(ctx.db).cleanup_expired_file_sources(ctx.org)
    assert await ctx.active(f) is kept


async def test_nor_after_a_paid_plan_ends(ctx):
    await subscription(ctx.db, ctx.org, ends_at=datetime.now(timezone.utc) - timedelta(days=2))
    f = await ctx.file(300)
    await R.DataRetentionService(ctx.db).cleanup_expired_file_sources(ctx.org)
    assert await ctx.active(f) is True


async def test_a_file_leaves_storage_only_after_ninety_days_put_away(ctx):
    f = await ctx.file(60)
    service = R.DataRetentionService(ctx.db)
    await service.cleanup_expired_file_sources(ctx.org)
    await ctx.db.execute(text("UPDATE retention_hidden SET hidden_at = now() - interval '91 days' WHERE item_id = :i"), {"i": f})
    await ctx.db.commit()
    await service.cleanup_expired_file_sources(ctx.org)
    assert ctx.removed == [f"k-{f}"]


async def test_what_a_person_switched_off_stays_off(ctx):
    f = await ctx.file(60)
    await ctx.db.execute(text("UPDATE data_sources SET is_active = false WHERE id = :i"), {"i": f})
    await ctx.db.commit()
    service = R.DataRetentionService(ctx.db)
    await service.cleanup_expired_file_sources(ctx.org)
    ctx.plan["slug"] = "team"
    await service.restore_for(ctx.org)
    assert await ctx.active(f) is False
