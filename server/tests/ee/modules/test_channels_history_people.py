"""Opening a direct message names it after the other person and its authors: the desktop app read the history alone
and called an empty DM "You" and the first message's author "Someone"."""
import uuid

import pytest
from sqlalchemy import text

from ee.modules.channels import service as S
from src.db.session import async_session

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def test_history_of_a_direct_message_names_its_people():
    org, me, other = (str(uuid.uuid4()) for _ in range(3))
    tag = uuid.uuid4().hex[:8]
    async with async_session() as db:
        await db.execute(text("INSERT INTO organizations (id, name, slug) VALUES (CAST(:o AS uuid), :n, :n)"),
                         {"o": org, "n": f"dm-{tag}"})
        for uid, who in ((me, "me"), (other, "other")):
            await db.execute(text("INSERT INTO users (id, email, username) VALUES (CAST(:u AS uuid), :e, :n)"),
                             {"u": uid, "e": f"{who}-{tag}@example.com", "n": f"{who}-{tag}"})
        role = str((await db.execute(text("SELECT id FROM roles WHERE name = 'org_member'"))).scalar_one())
        await db.execute(text("INSERT INTO user_roles (user_id, role_id, organization_id) VALUES "
                              "(CAST(:m AS uuid), CAST(:r AS uuid), CAST(:o AS uuid)), "
                              "(CAST(:x AS uuid), CAST(:r AS uuid), CAST(:o AS uuid))"),
                         {"m": me, "x": other, "r": role, "o": org})
        await db.commit()
    try:
        dm = await S.open_direct(org, me, [other])
        empty = await S.history(org, me, dm["id"])
        assert empty["channel"]["members"] == [other]
        assert empty["channel"]["member_count"] == 2
        assert empty["people"][other]["name"] == f"other-{tag}"
        assert empty["people"][me]["name"] == f"me-{tag}"  # my own first message has a name before any reload

        channel = next(c for c in (await S.list_channels(org, me))["channels"] if c["default"])
        assert "members" not in (await S.history(org, me, channel["id"]))["channel"]  # a channel is named, not listed
    finally:
        async with async_session() as db:
            await db.execute(text("DELETE FROM chat_messages WHERE channel_id IN (SELECT id FROM chat_channels "
                                  "WHERE organization_id = CAST(:o AS uuid))"), {"o": org})
            await db.execute(text("DELETE FROM chat_members WHERE channel_id IN (SELECT id FROM chat_channels "
                                  "WHERE organization_id = CAST(:o AS uuid))"), {"o": org})
            await db.execute(text("DELETE FROM chat_channels WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
            await db.execute(text("DELETE FROM user_roles WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
            await db.execute(text("DELETE FROM users WHERE id IN (CAST(:m AS uuid), CAST(:x AS uuid))"), {"m": me, "x": other})
            await db.execute(text("DELETE FROM organizations WHERE id = CAST(:o AS uuid)"), {"o": org})
            await db.commit()
