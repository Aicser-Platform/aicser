"""The team pack: tasks expecting a hand-off (or none), and a temporary specialist the eval sets up and removes."""
import sys
import uuid

import pytest
import sqlalchemy as sa

from ee.modules.agent.evals import agent_matrix as AM
from ee.modules.agent.evals import run_agent_eval as R


def test_team_pack_shape():
    tasks = AM.team_tasks()
    hands = [t for t in tasks if t["id"].startswith("team-handoff")]
    keeps = [t for t in tasks if t["id"].startswith("team-keeps")]
    assert hands and keeps and all(t["with_ai_agent"]["name"] == "Loan desk" for t in tasks)
    assert all(["ask_agent"] in t["expect_tools_any"] for t in hands)
    assert all("ask_agent" in t["expect_not_used"] for t in keeps)
    assert {t["id"] for t in R.load_tasks(packs=["team"])} == {t["id"] for t in tasks}


@pytest.mark.asyncio
async def test_specialist_is_askable_then_gone(monkeypatch):
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.registry  # noqa: F401
    import src.db.session as session
    from ee.modules.agent import handoff as H

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    original = session.async_session
    for mod in list(sys.modules.values()):
        if getattr(mod, "async_session", None) is original:
            monkeypatch.setattr(mod, "async_session", maker)
    org, user = str(uuid.uuid4()), str(uuid.uuid4())
    async with engine.begin() as c:
        await c.execute(sa.text("INSERT INTO organizations (id, name) VALUES (:o, 'Team eval')"), {"o": org})
        await c.execute(sa.text("INSERT INTO users (id, user_id, email, username, is_active) VALUES (:u, :u, :e, :e, true)"),
                        {"u": user, "e": f"team-{user[:8]}@example.com"})
    try:
        agent_id = await R.with_ai_agent(AM._LOANS, {"id": "ds-x", "user_id": user, "org": org})
        found = await H.directory(user, org)
        assert [a["id"] for a in found] == [agent_id] and found[0]["name"] == "Loan desk"
        await R._drop_ai_agent(agent_id)
        assert await H.directory(user, org) == []
    finally:
        async with engine.begin() as c:
            await c.execute(sa.text("DELETE FROM embed_assistants WHERE organization_id = :o"), {"o": org})
            await c.execute(sa.text("DELETE FROM users WHERE id = :u"), {"u": user})
            await c.execute(sa.text("DELETE FROM organizations WHERE id = :o"), {"o": org})
        await engine.dispose()
