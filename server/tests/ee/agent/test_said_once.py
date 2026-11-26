"""The same outside message to the same people goes out once a day, whichever task sends it."""

import uuid

import pytest

from src.modules.agent import said_once as S


def test_the_same_message_to_the_same_people_is_the_same_key():
    a = S.key("send_email", {"to": ["Dara@x.com"], "subject": "Order  ready"}, "2026-11-26")
    assert a == S.key("send_email", {"to": [" dara@x.com"], "subject": "order ready"}, "2026-11-26")
    assert a != S.key("send_email", {"to": ["dara@x.com"], "subject": "Order ready"}, "2026-11-27")
    assert a != S.key("send_email", {"to": ["sok@x.com"], "subject": "Order ready"}, "2026-11-26")
    assert S.key("send_email", {"subject": "no one"}) is None


@pytest.fixture
def own_connections(monkeypatch):
    """A connection pool of this test's own event loop."""
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session

    maker = async_sessionmaker(create_async_engine(session.async_engine.url, poolclass=NullPool), expire_on_commit=False)
    monkeypatch.setattr(S, "async_session", maker)
    return maker


@pytest.mark.asyncio
async def test_a_second_task_is_told_who_already_sent_it(own_connections):
    org, first, second = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    args = {"to": ["dara@x.com"], "subject": "Your order is ready"}
    try:
        assert await S.claim(org, first, "send_email", args) is None
        assert await S.claim(org, first, "send_email", args) is None  # the same task, retrying
        assert await S.claim(org, second, "send_email", args) == first
        assert await S.claim(org, second, "send_email", {**args, "subject": "Something else"}) is None
    finally:
        from sqlalchemy import text

        async with own_connections() as db:
            await db.execute(text("DELETE FROM agent_said_once WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
            await db.commit()
