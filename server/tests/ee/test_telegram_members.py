"""Settings > Telegram: an admin sees everyone linked in the open organization, and acts on nobody else's people."""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from src.core.edition import is_ee_enabled

pytestmark = [
    pytest.mark.skipif(
        not is_ee_enabled(),
        reason="Telegram is enterprise-only (AISER_EDITION=enterprise)",
    ),
    pytest.mark.skipif(
        "127.0.0.1:55432" not in os.getenv("DATABASE_URL", ""),
        reason="needs the throwaway database",
    ),
]


@pytest.fixture
async def world():
    import sqlalchemy as sa

    from src.db.session import async_engine, async_session

    await async_engine.dispose()
    w = SimpleNamespace(
        orgs=[str(uuid.uuid4()), str(uuid.uuid4())],
        boss=uuid.uuid4(),
        mate=uuid.uuid4(),
        mate2=uuid.uuid4(),
        left=uuid.uuid4(),
        stranger=uuid.uuid4(),
        double=uuid.uuid4(),
    )
    async with async_session() as db:
        run = lambda q, **p: db.execute(sa.text(q), p)  # noqa: E731
        for o in w.orgs:
            await run(
                "INSERT INTO organizations (id, name, slug) VALUES (CAST(:o AS uuid), 'Shop', :o)",
                o=o,
            )
        admin = (
            await run("SELECT id FROM roles WHERE name = 'org_admin' LIMIT 1")
        ).scalar()
        w.made = None
        if admin is None:
            kind = (
                await run(
                    "SELECT udt_name FROM information_schema.columns WHERE table_name = 'roles' AND column_name = 'scope'"
                )
            ).scalar()
            admin = w.made = (
                await run(
                    f"INSERT INTO roles (name, display_name, scope) VALUES ('org_admin', 'Admin', "
                    f"(enum_range(NULL::{kind}))[1]) RETURNING id"
                )
            ).scalar()

        async def person(uid, provider=None, status="connected"):
            await run(
                "INSERT INTO users (id, user_id, username, email, telegram_chat_id, telegram_username, telegram_status) VALUES "
                "(:u, :p, :n, :e, :t, :n, CAST(:s AS telegram_status_enum))",
                u=uid,
                p=provider,
                n=f"n{uid.hex[:8]}",
                e=f"{uid.hex}@example.com",
                t=str(uid.int % 10**12) if status != "disconnected" else None,
                s=status,
            )

        async def role(uid, org, active=True):
            await run(
                "INSERT INTO user_roles (id, user_id, role_id, organization_id, is_active, is_deleted) VALUES "
                "(:i, :u, :r, CAST(:o AS uuid), :a, false)",
                i=uuid.uuid4(),
                u=uid,
                r=admin,
                o=org,
                a=active,
            )

        await person(
            w.double, provider=w.boss, status="disconnected"
        )  # an old duplicate pointing at the boss's account
        await person(w.boss)
        await person(w.mate, provider=w.mate2)
        await person(w.left)
        await person(w.stranger)
        await role(w.boss, w.orgs[0])
        await role(w.boss, w.orgs[1])
        await role(w.mate2, w.orgs[1])  # his role holds the sign-in provider's id
        await role(w.left, w.orgs[1], active=False)
        await role(w.stranger, w.orgs[0])
        await db.commit()
    yield w
    async with async_session() as db:
        await db.execute(
            sa.text(
                "DELETE FROM user_roles WHERE organization_id = ANY(CAST(:o AS uuid[]))"
            ),
            {"o": w.orgs},
        )
        await db.execute(
            sa.text("DELETE FROM users WHERE id = ANY(:u)"),
            {"u": [w.double, w.boss, w.mate, w.left, w.stranger]},
        )
        if w.made:
            await db.execute(sa.text("DELETE FROM roles WHERE id = :r"), {"r": w.made})
        await db.execute(
            sa.text("DELETE FROM organizations WHERE id = ANY(CAST(:o AS uuid[]))"),
            {"o": w.orgs},
        )
        await db.commit()
    await async_engine.dispose()


@pytest.mark.asyncio
async def test_the_list_is_the_open_organizations_people(world):
    from src.modules.telegram import router as R

    w, me = world, {"id": str(world.boss)}
    seen = {
        o: {i.user_id for i in (await R.get_connected_members(me, o)).items}
        for o in w.orgs
    }
    assert seen == {
        w.orgs[0]: {str(w.boss), str(w.stranger)},
        w.orgs[1]: {str(w.boss), str(w.mate)},
    }


@pytest.mark.asyncio
async def test_an_admin_acts_only_on_their_own_people(world):
    from src.modules.telegram import router as R

    w = world
    with pytest.raises(HTTPException) as no:
        await R.disconnect_member(str(w.stranger), {"id": str(w.boss)}, w.orgs[1])
    assert no.value.status_code == 404
    assert (
        await R.disconnect_member(str(w.mate), {"id": str(w.boss)}, w.orgs[1])
    ).success
    assert {
        i.user_id
        for i in (await R.get_connected_members({"id": str(w.boss)}, w.orgs[1])).items
    } == {str(w.boss)}


@pytest.mark.asyncio
async def test_a_profile_is_the_persons_own_record_not_a_duplicates(world):
    from src.db.session import async_session
    from src.modules.user.service import UserService

    async with async_session() as db:
        mine = await UserService(db).get_profile(str(world.boss))
    assert mine["id"] == str(world.boss) and mine["telegram_status"] == "connected"
