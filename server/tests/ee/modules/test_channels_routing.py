"""Who answers where: one list of the places the organization's AI answers, each change written to the place's own
setting through its own checks."""
import uuid

import pytest
import pytest_asyncio
from sqlalchemy import text

from ee.modules.channels import routing as R
from ee.modules.channels import service as S
from src.db.session import async_session

pytestmark = pytest.mark.asyncio(loop_scope="session")


@pytest_asyncio.fixture(autouse=True, loop_scope="session")
async def _fresh_pool():
    from src.db.session import async_engine

    await async_engine.dispose()
    yield


async def test_one_list_and_each_change_lands_in_its_place():
    org, ana, other_org = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    sales, stranger = str(uuid.uuid4()), str(uuid.uuid4())
    tag = uuid.uuid4().hex[:8]
    async with async_session() as db:
        for o, n in ((org, f"routes-{tag}"), (other_org, f"other-{tag}")):
            await db.execute(text("INSERT INTO organizations (id, name, slug, settings) VALUES (CAST(:o AS uuid), :n, :n, "
                                  "CAST(:s AS jsonb))"),
                             {"o": o, "n": n, "s": '{"channel_ask": {"teams_channels": {"19:abc@thread": "Ops › General"}}}'})
        await db.execute(text("INSERT INTO users (id, email, username, first_name) VALUES (CAST(:u AS uuid), :e, :e, 'Ana')"),
                         {"u": ana, "e": f"ana-{tag}@example.com"})
        await db.execute(text("INSERT INTO embed_assistants (id, name, organization_id) VALUES (CAST(:a AS uuid), 'Sales lead', CAST(:o AS uuid))"),
                         {"a": sales, "o": org})
        await db.execute(text("INSERT INTO embed_assistants (id, name, organization_id) VALUES (CAST(:a AS uuid), 'Theirs', CAST(:o AS uuid))"),
                         {"a": stranger, "o": other_org})
        await db.commit()
    try:
        ch = await S.create_channel(org, ana, name=f"deals-{tag}")
        listed = {(p["surface"], p["id"]): p for p in await R.places(org, ana)}
        assert listed[("chat", ch["id"])]["answers"] == {"kind": "aicser"}
        assert listed[("teams", "19:abc@thread")]["name"] == "Ops › General"
        assert [a["name"] for a in await R.assistants(org)] == ["Sales lead"]

        # A channel: written to the channel itself.
        out = await R.set_answerer(org, ana, "chat", ch["id"], sales)
        assert out["answers"] == {"kind": "assistant", "id": sales, "name": "Sales lead"}
        assert (await S.get_channel(org, ana, ch["id"]))["ai_agent_id"] == sales
        # A Teams channel, then a Slack one: written to the Slack/Teams map, which the bots read.
        await R.set_answerer(org, ana, "teams", "19:abc@thread", sales)
        await R.set_answerer(org, ana, "slack", "C123", sales)
        async with async_session() as db:
            agents = (await db.execute(text("SELECT settings->'channel_ask'->'channel_agents' FROM organizations "
                                            "WHERE id = CAST(:o AS uuid)"), {"o": org})).scalar()
        assert agents == {"19:abc@thread": sales, "C123": sales}
        slack = next(p for p in await R.places(org, ana) if p["surface"] == "slack")
        assert slack["id"] == "C123" and slack["answers"]["name"] == "Sales lead"
        # Back to no one in particular.
        await R.set_answerer(org, ana, "slack", "C123", None)
        assert not any(p["surface"] == "slack" for p in await R.places(org, ana))

        # Another organization's assistant is refused everywhere.
        with pytest.raises(R.RoutingError) as refused:
            await R.set_answerer(org, ana, "chat", ch["id"], stranger)
        assert refused.value.status == 422
        with pytest.raises(R.RoutingError):
            await R.set_answerer(org, ana, "nowhere", "x", None)
    finally:
        async with async_session() as db:
            for sql in ("DELETE FROM chat_messages WHERE channel_id IN (SELECT id FROM chat_channels WHERE organization_id = CAST(:o AS uuid))",
                        "DELETE FROM chat_members WHERE channel_id IN (SELECT id FROM chat_channels WHERE organization_id = CAST(:o AS uuid))",
                        "DELETE FROM chat_channels WHERE organization_id = CAST(:o AS uuid)",
                        "DELETE FROM embed_assistants WHERE organization_id = CAST(:o AS uuid)"):
                await db.execute(text(sql), {"o": org})
            await db.execute(text("DELETE FROM embed_assistants WHERE organization_id = CAST(:o AS uuid)"), {"o": other_org})
            await db.execute(text("DELETE FROM users WHERE id = CAST(:a AS uuid)"), {"a": ana})
            await db.execute(text("DELETE FROM organizations WHERE id IN (CAST(:o AS uuid), CAST(:p AS uuid))"),
                             {"o": org, "p": other_org})
            await db.commit()
