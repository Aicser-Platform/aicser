"""Reminders only where an account switched them on, once per wait or per mail, never for robots or old threads."""

import uuid

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(not is_ee_enabled(), reason="Messaging is enterprise-only")

ORG = str(uuid.uuid4())
USER = str(uuid.uuid4())


@pytest.fixture
async def db(monkeypatch):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    try:
        async with engine.connect() as c:
            await c.execute(text("SELECT subject FROM msg_threads LIMIT 1"))
    except Exception:  # noqa: BLE001
        await engine.dispose()
        pytest.skip("needs the test database")
    maker = async_sessionmaker(engine, expire_on_commit=False)
    from src.modules.messaging import nudges, store

    for mod in (session, store, nudges):
        monkeypatch.setattr(mod, "async_session", maker)
    sent = []

    async def send(people, **kw):
        sent.append((sorted(people), kw["title"], kw["key"]))
        return len(people)

    monkeypatch.setattr("src.modules.notifications.notices.send", send)
    yield maker, sent
    async with engine.begin() as c:
        await c.execute(text("DELETE FROM msg_accounts WHERE organization_id::text = :o"), {"o": ORG})
        await c.execute(text("DELETE FROM msg_contacts WHERE organization_id::text = :o"), {"o": ORG})
    await engine.dispose()


async def _thread(maker, settings, provider="telegram"):
    from sqlalchemy import text

    from src.modules.messaging import store as S

    a = await S.create_account(ORG, USER, provider=provider, name="Box", external_id=f"x-{uuid.uuid4().hex[:8]}@t.com", address=None,
                               credentials={"bot_token": "t"}, settings=settings)
    c = await S.contact_for(a, f"p-{uuid.uuid4().hex[:6]}", name="Dara")
    t = await S.thread_for(a, c)
    return a, t, text


async def test_someone_waiting_is_a_reminder_only_where_switched_on(db):
    maker, sent = db
    from src.modules.messaging import nudges
    from src.modules.messaging import store as S

    on, t_on, text = await _thread(maker, {"nudge_reply_hours": 4})
    off, t_off, _ = await _thread(maker, {})
    for t in (t_on, t_off):
        await S.record(t, direction="in", sender="contact", body="Is it in stock?")
    async with maker() as s:  # five hours ago
        await s.execute(text("UPDATE msg_threads SET last_inbound_at = now() - interval '5 hours', last_message_at = now() - interval '5 hours' "
                             "WHERE account_id::text IN (:a, :b)"), {"a": on["id"], "b": off["id"]})
        await s.commit()
    assert await nudges.someone_waits() == 1
    assert sent[-1][0] == [USER] and sent[-1][1] == "Dara has waited 4 hours for a reply"
    key = sent[-1][2]
    await nudges.someone_waits()
    assert sent[-1][2] == key  # the same wait: the notice keeps one per key

    await S.record(t_on, direction="out", sender="person", body="Yes!", user_id=USER)  # answered: no more
    before = len(sent)
    await nudges.someone_waits()
    assert len(sent) == before


async def test_no_reply_to_a_mail_reminds_its_sender_once(db):
    maker, sent = db
    from src.modules.messaging import nudges
    from src.modules.messaging import store as S

    box, t, text = await _thread(maker, {"nudge_followup_days": 3}, provider="email")
    mid = await S.record(t, direction="out", sender="person", body="Our proposal", user_id=USER, status="sent")
    async with maker() as s:
        await s.execute(text("UPDATE msg_messages SET created_at = now() - interval '4 days' WHERE id = :m"), {"m": mid})
        await s.execute(text("UPDATE msg_threads SET subject = 'Proposal' WHERE id::text = :t"), {"t": t["id"]})
        await s.commit()
    assert await nudges.no_reply_to_mail() == 1
    assert sent[-1] == ([USER], "No reply from Dara yet", f"msg-followup:{mid}")
    await S.record(t, direction="in", sender="contact", body="Thanks, reading it")  # they replied: nothing more
    before = len(sent)
    await nudges.no_reply_to_mail()
    assert len(sent) == before
