"""People in conversations and in the CRM kept as one only on proof: a Telegram number only when it is the sender's own,
two contacts with one proven number joined, and new people linked to their record or made a lead (off by default)."""

import json
import uuid
from types import SimpleNamespace

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(not is_ee_enabled(), reason="Messaging is enterprise-only")

ORG = str(uuid.uuid4())
USER = str(uuid.uuid4())


def test_only_the_senders_own_number_is_taken():
    from src.modules.messaging.adapters import telegram as TG
    from src.modules.messaging.crm_link import proven_phone

    assert proven_phone({"user_id": 7, "phone_number": "855 12 345 678"}, {"id": 7}) == "+85512345678"
    assert proven_phone({"user_id": 8, "phone_number": "85512345678"}, {"id": 7}) is None  # someone else's card
    assert proven_phone({"phone_number": "85512345678"}, {"id": 7}) is None
    own = {"message": {"message_id": 1, "chat": {"id": 7, "type": "private"}, "from": {"id": 7, "first_name": "Dara"},
                       "contact": {"user_id": 7, "phone_number": "+85512345678"}}}
    [item] = TG.parse(own, "bot")
    assert item.kind == "contact" and item.phone == "+85512345678"
    other = {"message": {**own["message"], "contact": {"user_id": 9, "phone_number": "+85599999999"}}}
    [item] = TG.parse(other, "bot")
    assert item.kind == "text" and item.phone is None


def _turn(provider="telegram", settings=None, contact=None, text="I'd like a quote"):
    from src.modules.messaging.adapters import Inbound

    return SimpleNamespace(
        account={"id": "a1", "organization_id": ORG, "provider": provider, "settings": settings or {}, "created_by": USER},
        contact={"id": "c1", "name": "Dara", "phone": None, "records": {}, **(contact or {})},
        item=Inbound(kind="text", account_external_id="bot", sender_id="777", text=text), replies=[])


@pytest.fixture
def crm(monkeypatch):
    """A CRM app in memory: its leads and contacts, and what was linked."""
    from src.modules.apps import records as R
    from src.modules.messaging import crm_link
    from src.modules.messaging import store as S

    rows = {"leads": [], "contacts": []}
    linked = []
    app = SimpleNamespace(id="app1", created_by=USER, spec={"entities": [
        {"name": "leads", "fields": [{"name": n} for n in ("name", "phone", "email", "telegram_id", "source", "status", "need")]},
        {"name": "contacts", "fields": [{"name": n} for n in ("full_name", "phone", "email")]}]})

    async def crm_app(org, app_id):
        return app if app_id == "app1" else None

    async def people_in(app_, entity, limit=2, **by):
        (field, value), = by.items()
        digits = lambda v: "".join(ch for ch in str(v or "") if ch.isdigit())[-8:]  # noqa: E731 - the platform's phone rule
        same = (lambda r: digits(r.get("phone")) == digits(value)) if field == "phone" else (lambda r: r.get(field) == value)
        return [r for r in rows[entity] if same(r)][:limit]

    async def write_record(app_, entity, values, user_id, via):
        row = {"id": f"{entity}-{len(rows[entity]) + 1}", **values}
        rows[entity].append(row)
        return row

    async def set_contact(cid, org, **kw):
        linked.append(kw["record"])

    monkeypatch.setattr(crm_link, "crm_app", crm_app)
    monkeypatch.setattr("src.modules.apps.customer_page.people_in", people_in)
    monkeypatch.setattr(R, "write_record", write_record)
    monkeypatch.setattr(S, "set_contact", set_contact)
    return SimpleNamespace(rows=rows, linked=linked)


async def test_new_people_become_leads_only_when_the_account_asks(crm):
    from src.modules.messaging.crm_link import link_or_lead

    assert await link_or_lead(_turn()) is None and not crm.rows["leads"]  # off by default
    made = await link_or_lead(_turn(settings={"leads_app": "app1"}))
    assert made == {"entity": "leads", "id": "leads-1", "made": True}
    assert crm.rows["leads"][0] == {"id": "leads-1", "name": "Dara", "status": "New", "source": "Telegram",
                                    "need": "I'd like a quote", "telegram_id": "777"}
    assert crm.linked[-1] == {"key": "app:app1:leads", "id": "leads-1"}
    # Already linked to this app: nothing more.
    assert await link_or_lead(_turn(settings={"leads_app": "app1"}, contact={"records": {"app:app1:leads": "leads-1"}})) is None


async def test_people_the_crm_has_are_linked_never_guessed(crm):
    from src.modules.messaging.crm_link import link_or_lead

    crm.rows["contacts"].append({"id": "k1", "full_name": "Dara", "phone": "012 345 678"})  # typed the local way
    got = await link_or_lead(_turn(provider="whatsapp", settings={"leads_app": "app1"}, contact={"phone": "+85512345678"}))
    assert got == {"entity": "contacts", "id": "k1", "made": False} and not crm.rows["leads"]
    # Two records with the same number: a person decides; a lead is not linked to either.
    crm.rows["contacts"].append({"id": "k2", "full_name": "Dara's shop", "phone": "+855 12 345 678"})
    got = await link_or_lead(_turn(provider="whatsapp", settings={"leads_app": "app1"}, contact={"id": "c2", "phone": "+85512345678"}))
    assert got["made"] is True and crm.linked[-1]["id"] == got["id"]


async def test_the_number_is_asked_once_and_only_where_switched_on(monkeypatch):
    from src.modules.messaging import crm_link
    from src.shared import abuse

    seen = set()
    monkeypatch.setattr(abuse, "first", lambda key, _s: not (key in seen or seen.add(key)))
    asked = []

    async def reply(words, **kw):
        asked.append(kw.get("ask_number"))

    off = _turn()
    off.reply = reply
    await crm_link.maybe_ask_number(off)
    on = _turn(settings={"ask_number": True})
    on.reply = reply
    await crm_link.maybe_ask_number(on)
    await crm_link.maybe_ask_number(on)
    has_phone = _turn(settings={"ask_number": True}, contact={"id": "c9", "phone": "+1555"})
    has_phone.reply = reply
    await crm_link.maybe_ask_number(has_phone)
    assert asked == [crm_link.ASK_LABEL]


@pytest.fixture
async def db(monkeypatch):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    try:
        async with engine.connect() as c:
            await c.execute(text("SELECT 1 FROM msg_contacts LIMIT 1"))
    except Exception:  # noqa: BLE001
        await engine.dispose()
        pytest.skip("needs the test database")
    maker = async_sessionmaker(engine, expire_on_commit=False)
    from src.modules.messaging import store

    for mod in (session, store):
        monkeypatch.setattr(mod, "async_session", maker)
    yield maker
    async with engine.begin() as c:
        await c.execute(text("DELETE FROM msg_accounts WHERE organization_id::text = :o"), {"o": ORG})
        await c.execute(text("DELETE FROM msg_contacts WHERE organization_id::text = :o"), {"o": ORG})
    await engine.dispose()


async def test_one_proven_number_makes_two_contacts_one(db):
    from src.modules.messaging import store as S

    wa = await S.create_account(ORG, USER, provider="whatsapp", name="WA", external_id=f"pn-{uuid.uuid4().hex[:8]}", address=None,
                                credentials={"access_token": "t"})
    tg = await S.create_account(ORG, USER, provider="telegram", name="Bot", external_id=f"bot-{uuid.uuid4().hex[:8]}", address=None,
                                credentials={"bot_token": "t"})
    first = await S.contact_for(wa, "85512345678", name="Dara", phone="+85512345678")
    await S.set_contact(first["id"], ORG, record={"key": "app:x:customers", "id": "r1"}, consent=True)
    later = await S.contact_for(tg, "777", name="Dara T")
    await S.set_contact(later["id"], ORG, opted_out=True, record={"key": "app:y:leads", "id": "l1"})
    t = await S.thread_for(tg, later)

    found = await S.contact_by_phone(ORG, "+85512345678", not_id=later["id"])
    assert found["id"] == first["id"]
    await S.merge_contacts(keep_id=first["id"], drop_id=later["id"], organization_id=ORG)
    kept = await S.contact(first["id"], ORG)
    records = kept["records"] if isinstance(kept["records"], dict) else json.loads(kept["records"])
    assert records == {"app:x:customers": "r1", "app:y:leads": "l1"}
    assert kept["opted_out_at"] is not None and kept["consent_at"] is None  # the stricter wish stays
    assert (await S.thread(t["id"]))["contact_id"] == first["id"]
    assert (await S.contact_for(tg, "777"))["id"] == first["id"]  # their Telegram is now this person
    with pytest.raises(S.MessagingError):
        await S.contact(later["id"], ORG)


async def test_a_shared_number_joins_the_earlier_contact_and_the_button_goes_away(monkeypatch):
    from src.modules.messaging import crm_link
    from src.modules.messaging import store as S

    merged, said = [], []

    async def by_phone(org, phone, not_id=None):
        return {"id": "c-wa"} if phone == "+85512345678" else None

    async def merge(**kw):
        merged.append(kw)

    async def contact(cid, org):
        return {"id": cid, "phone": "+85512345678"}

    async def reply(words, **kw):
        said.append((words, kw))

    monkeypatch.setattr(S, "contact_by_phone", by_phone)
    monkeypatch.setattr(S, "merge_contacts", merge)
    monkeypatch.setattr(S, "contact", contact)
    turn = _turn()
    turn.item.kind, turn.item.phone, turn.reply = "contact", "+85512345678", reply
    await crm_link.keep_number(turn)
    assert merged == [{"keep_id": "c-wa", "drop_id": "c1", "organization_id": ORG}] and turn.contact["id"] == "c-wa"
    assert said == [(crm_link.THANKS, {"sender": "system", "clear_keyboard": True})]
