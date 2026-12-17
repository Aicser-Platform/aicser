"""Messaging against a real database (scripts/test-server-db.sh starts one): a WhatsApp conversation from the
webhook to the inbox, the rules on what may go out, and incoming bodies kept before they are handled. Skipped when no
database is reachable."""

import json
import uuid

import pytest

pytestmark = pytest.mark.asyncio

ORG = str(uuid.uuid4())
USER = str(uuid.uuid4())


def _body(*messages, echoes=(), statuses=()):
    return {"object": "whatsapp_business_account", "entry": [{"changes": [{"value": {
        "metadata": {"phone_number_id": PN}, "contacts": [{"wa_id": "85590000001", "profile": {"name": "Dara"}}],
        "messages": list(messages), "message_echoes": list(echoes), "statuses": list(statuses)}}]}]}


PN = f"test-pn-{uuid.uuid4().hex[:8]}"


@pytest.fixture
async def db(monkeypatch):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    try:
        async with engine.connect() as c:
            await c.execute(text("SELECT 1 FROM msg_accounts LIMIT 1"))
    except Exception:  # noqa: BLE001
        await engine.dispose()
        pytest.skip("needs the test database (scripts/test-server-db.sh)")
    maker = async_sessionmaker(engine, expire_on_commit=False)
    from src.modules.messaging import inbox, send, store

    for mod in (session, store, send, inbox):
        monkeypatch.setattr(mod, "async_session", maker)
    yield maker
    async with engine.begin() as c:
        await c.execute(text("DELETE FROM msg_accounts WHERE organization_id::text = :o"), {"o": ORG})
        await c.execute(text("DELETE FROM msg_contacts WHERE organization_id::text = :o"), {"o": ORG})
    await engine.dispose()


@pytest.fixture
def sent(monkeypatch):
    """What would have gone to Meta: the adapter's send, recorded."""
    from src.modules.messaging.adapters import whatsapp

    out = []

    async def fake_send(account, to, msg):
        out.append((to, msg.text, msg.template, list(msg.buttons)))
        return f"wamid.out{len(out)}"

    async def no_read(*_a, **_k):
        return None

    async def allowed(*_a, **_k):
        return True

    monkeypatch.setattr(whatsapp, "send", fake_send)
    monkeypatch.setattr(whatsapp, "mark_read", no_read)
    monkeypatch.setattr("src.shared.integration_access.allowed", allowed)
    monkeypatch.setattr("src.core.events.publish", lambda *a, **k: _none())
    monkeypatch.setattr("src.modules.notifications.notices.send", lambda *a, **k: _none())
    return out


async def _none(*_a, **_k):
    return None


async def _account():
    from src.modules.messaging import store as S

    return await S.create_account(ORG, USER, provider="whatsapp", name="Test number", external_id=PN, address="+855 90 000 000",
                                  credentials={"access_token": "t", "waba_id": "w"})


async def test_a_message_waits_for_a_person_and_a_reply_reaches_the_customer(db, sent):
    from src.modules.messaging import store as S
    from src.modules.messaging.adapters import whatsapp
    from src.modules.messaging.inbound import receive
    from src.modules.messaging.send import send

    account = await _account()
    m = {"from": "85590000001", "id": "wamid.in1", "type": "text", "text": {"body": "Do you deliver?"}}
    await receive(account, whatsapp.parse(_body(m)))
    await receive(account, whatsapp.parse(_body(m)))  # Meta sends it again: kept once
    t = await S.thread_by(account["id"], "85590000001")
    assert t["status"] == "waiting" and t["contact_name"] == "Dara" and t["phone"] == "+85590000001"
    assert [x["body"] for x in await S.messages(t["id"])] == ["Do you deliver?"]
    assert [w["question"] for w in await S.waiting(ORG)] == ["Do you deliver?"]

    res = await send(t["id"], text_="Yes, in Phnom Penh.", sender="person", user_id=USER)
    assert res["status"] == "sent" and sent[-1][:2] == ("85590000001", "Yes, in Phnom Penh.")


async def test_the_owners_phone_holds_the_assistant_and_stop_stops_updates(db, sent):
    from src.modules.messaging import store as S
    from src.modules.messaging.adapters import whatsapp
    from src.modules.messaging.inbound import receive
    from src.modules.messaging.send import send

    account = await _account()
    await receive(account, whatsapp.parse(_body({"from": "85590000001", "id": "wamid.a", "type": "text", "text": {"body": "Hi"}})))
    t = await S.thread_by(account["id"], "85590000001")
    echo = {"from": PN, "to": "85590000001", "id": "wamid.e", "type": "text", "text": {"body": "Coming!"}}
    await receive(account, whatsapp.parse(_body(echoes=[echo])))
    assert S.held(await S.thread(t["id"]))

    await receive(account, whatsapp.parse(_body({"from": "85590000001", "id": "wamid.b", "type": "text", "text": {"body": "STOP"}})))
    assert (await send(t["id"], text_="Your order is ready", purpose="update"))["code"] == "opted_out"


async def test_after_a_day_only_an_approved_template_goes_and_agents_wait_for_approval(db, sent):
    from sqlalchemy import text

    from src.modules.messaging import store as S
    from src.modules.messaging.adapters import whatsapp
    from src.modules.messaging.inbound import receive
    from src.modules.messaging.send import approve, send

    account = await _account()
    await receive(account, whatsapp.parse(_body({"from": "85590000001", "id": "wamid.c", "type": "text", "text": {"body": "Hi"}})))
    t = await S.thread_by(account["id"], "85590000001")
    pending = await send(t["id"], text_="Order 12 is ready", by_agent=True, purpose="update")
    assert pending["status"] == "pending" and not sent
    assert (await approve(pending["message_id"], USER, ORG))["status"] == "sent"

    async with db() as s:
        await s.execute(text("UPDATE msg_threads SET last_inbound_at = now() - interval '25 hours' WHERE id::text = :t"), {"t": t["id"]})
        await s.commit()
    assert (await send(t["id"], text_="Hello again", purpose="update"))["code"] == "template_needed"
    await S.save_template(account["id"], name="order_update", language="en", category="utility", body="Order {{1}} is {{2}}.",
                          status="approved")
    res = await send(t["id"], template={"name": "order_update", "params": ["12", "ready"]}, purpose="update")
    assert res["status"] == "sent" and sent[-1][2]["name"] == "order_update"


async def test_incoming_bodies_are_kept_then_handled_once(db, sent, monkeypatch):
    from src.modules.messaging import inbox, store as S

    account = await _account()
    payload = _body({"from": "85590000001", "id": "wamid.k", "type": "text", "text": {"body": "Kept first"}})
    item = await inbox.keep("meta", payload)
    assert await inbox.handle(item) is True
    assert await inbox.handle(item) is False  # already handled: nobody handles it twice
    t = await S.thread_by(account["id"], "85590000001")
    assert [m["body"] for m in await S.messages(t["id"])] == ["Kept first"]

    broken = await inbox.keep("meta_own", payload, str(uuid.uuid4()))  # an account that isn't there: kept for another try
    assert await inbox.handle(broken) is False
    async with db() as s:
        from sqlalchemy import text

        row = (await s.execute(text("SELECT status, attempts FROM msg_inbox WHERE id = :i"), {"i": broken})).first()
    assert row.status == "pending" and row.attempts == 1
    assert json.dumps(payload)  # bodies are plain JSON
