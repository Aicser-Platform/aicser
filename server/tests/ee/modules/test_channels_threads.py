"""A reply in a thread reaches the people who started it or replied in it: counted on the sidebar, listed in Activity
with a link that opens the thread, and pushed, as a mention is. Others in the channel only see it as unread."""
import uuid

import pytest
from sqlalchemy import text

from ee.modules.channels import service as S
from src.db.session import async_session

pytestmark = pytest.mark.asyncio(loop_scope="session")


@pytest.fixture(autouse=True)
async def _fresh_pool():
    from src.db.session import async_engine

    await async_engine.dispose()
    yield


async def _role(db) -> str:
    found = (await db.execute(text("SELECT id FROM roles WHERE name = 'org_member'"))).scalar()
    if found is None:
        scope = (await db.execute(text("SELECT udt_name FROM information_schema.columns "
                                       "WHERE table_name = 'roles' AND column_name = 'scope'"))).scalar()
        found = (await db.execute(text(f"INSERT INTO roles (name, display_name, scope) VALUES ('org_member', 'org_member', "
                                       f"CAST('organization' AS {scope})) RETURNING id"))).scalar()
    return str(found)


async def test_a_thread_reply_is_for_the_people_in_the_thread():
    from src.modules.notifications.inbox_service import chat_notifications

    org = str(uuid.uuid4())
    ana, bo, cy = (str(uuid.uuid4()) for _ in range(3))
    tag = uuid.uuid4().hex[:8]
    async with async_session() as db:
        await db.execute(text("INSERT INTO organizations (id, name, slug) VALUES (CAST(:o AS uuid), :n, :n)"),
                         {"o": org, "n": f"threads-{tag}"})
        role = await _role(db)
        for uid, who in ((ana, "ana"), (bo, "bo"), (cy, "cy")):
            await db.execute(text("INSERT INTO users (id, email, username, first_name) VALUES (CAST(:u AS uuid), :e, :e, :n)"),
                             {"u": uid, "e": f"{who}-{tag}@example.com", "n": who.title()})
            await db.execute(text("INSERT INTO user_roles (user_id, role_id, organization_id) VALUES "
                                  "(CAST(:u AS uuid), CAST(:r AS uuid), CAST(:o AS uuid))"), {"u": uid, "r": role, "o": org})
        await db.commit()
    try:
        ch = await S.create_channel(org, ana, name=f"plans-{tag}", members=[bo, cy])
        root = await S.post(org, ana, ch["id"], body="Launch on Monday?")
        reply = await S.post(org, bo, ch["id"], body="Works for me", thread_root_id=root["id"])
        # Ana started the thread: told and counted. Cy is only in the channel: neither.
        assert ana in reply["notify"] and cy not in reply["notify"]
        assert (await S.unread_summary(org, ana))["mentions"] == 1
        assert (await S.unread_summary(org, cy))["mentions"] == 0
        async with async_session() as db:
            items = await chat_notifications(db, ana)
            assert [i.title for i in items] == [f"Bo replied in a thread in #plans-{tag}"]
            assert items[0].href.endswith(f"&t={root['id']}")
            assert await chat_notifications(db, cy) == []
        # Cy replies too: now in the thread, the next reply reaches them.
        await S.post(org, cy, ch["id"], body="Me too", thread_root_id=root["id"])
        last = await S.post(org, ana, ch["id"], body="Great", thread_root_id=root["id"])
        assert {bo, cy} <= set(last["notify"])
    finally:
        async with async_session() as db:
            for sql in ("DELETE FROM chat_messages WHERE channel_id IN (SELECT id FROM chat_channels WHERE organization_id = CAST(:o AS uuid))",
                        "DELETE FROM chat_members WHERE channel_id IN (SELECT id FROM chat_channels WHERE organization_id = CAST(:o AS uuid))",
                        "DELETE FROM chat_channels WHERE organization_id = CAST(:o AS uuid)",
                        "DELETE FROM user_roles WHERE organization_id = CAST(:o AS uuid)"):
                await db.execute(text(sql), {"o": org})
            await db.execute(text("DELETE FROM users WHERE id IN (CAST(:a AS uuid), CAST(:b AS uuid), CAST(:c AS uuid))"),
                             {"a": ana, "b": bo, "c": cy})
            await db.execute(text("DELETE FROM organizations WHERE id = CAST(:o AS uuid)"), {"o": org})
            await db.commit()
