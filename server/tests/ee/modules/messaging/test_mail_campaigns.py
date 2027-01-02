"""Email campaigns to a CRM group: who it reaches and why not, an admin's approval with the people's agreement, going out
within the mailbox's daily limit, and addresses that never get mail again."""

import uuid

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(not is_ee_enabled(), reason="Messaging is enterprise-only")

ORG = str(uuid.uuid4())
USER = str(uuid.uuid4())
ADMIN = str(uuid.uuid4())
TAG = uuid.uuid4().hex[:6]


def addr(n):
    return f"p{n}-{TAG}@example.com"


@pytest.fixture
async def db(monkeypatch):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    try:
        async with engine.connect() as c:
            await c.execute(text("SELECT 1 FROM msg_campaigns LIMIT 1"))
    except Exception:  # noqa: BLE001
        await engine.dispose()
        pytest.skip("needs the test database with the campaigns migration")
    maker = async_sessionmaker(engine, expire_on_commit=False)
    from src.modules.messaging import inbox, mail_campaigns, send, store
    from src.modules.messaging.adapters import email as E

    for mod in (session, store, send, inbox, mail_campaigns):
        monkeypatch.setattr(mod, "async_session", maker)

    async def yes(*_a, **_k):
        return True

    async def none(*_a, **_k):
        return None

    async def crm(org, audience):
        return None, None

    rows = [{"address": addr(1), "name": "One"}, {"address": None, "name": "No mail"}, {"address": addr(1), "name": "One again"},
            {"address": addr(2), "name": "Bounced"}, {"address": addr(3), "name": "Three"}]

    async def people(org, audience, actor):
        return [{**r, "record_key": "app:x:contacts", "record_id": f"r{i}"} for i, r in enumerate(rows)]

    mails = []
    monkeypatch.setattr("src.shared.integration_access.allowed", yes)
    monkeypatch.setattr("src.core.events.publish", lambda *a, **k: none())
    monkeypatch.setattr("src.modules.notifications.notices.notify_org_admins", none)
    monkeypatch.setattr("src.modules.messaging.router.public_base", lambda: "https://api.test")
    monkeypatch.setattr(mail_campaigns, "_crm", crm)
    monkeypatch.setattr(mail_campaigns, "people", people)
    monkeypatch.setattr(E, "_smtp_send", lambda creds, msg: mails.append(msg))
    yield maker, mails
    async with engine.begin() as c:
        for table in ("msg_suppressions", "msg_campaigns", "msg_accounts", "msg_contacts"):
            await c.execute(text(f"DELETE FROM {table} WHERE organization_id::text = :o"), {"o": ORG})
    await engine.dispose()


async def test_a_campaign_is_approved_then_goes_out_within_the_daily_limit(db):
    maker, mails = db
    from src.modules.messaging import mail_campaigns as MC
    from src.modules.messaging import store as S
    from src.modules.messaging.send import send

    box = await S.create_account(ORG, USER, provider="email", name="News", external_id=f"news-{TAG}@shop.test", address=None,
                                 credentials={"kind": "smtp", "smtp_host": "smtp.shop.test", "password": "p"}, settings={"daily_limit": 1})
    await MC.suppress(ORG, addr(2), "bounce")
    c = await MC.save(ORG, USER, account=box, name="", subject="New menu", body="Our new menu is out.", audience={"app_id": "x", "entity": "contacts"})
    assert c["status"] == "draft" and c["name"] == "New menu"

    c = await MC.submit(c, actor=None)
    assert c["status"] == "waiting"
    assert c["counts"] == {"people": 5, "reach": 2, "no_address": 1, "twice": 1, "bounce": 1}
    with pytest.raises(MC.CampaignError):
        await MC.approve(c, ADMIN, attested=False)  # nobody confirmed they agreed
    c = await MC.approve(c, ADMIN, attested=True)
    assert c["status"] == "sending"

    from src.modules.messaging.send import deliver_due

    assert await MC.run_due() == 1  # the daily limit: one today
    await deliver_due()  # the minute worker's own step sends what's queued
    assert len(mails) == 1 and mails[0]["Subject"] == "New menu" and mails[0]["List-Unsubscribe"]
    assert (await MC.get(c["id"], ORG))["status"] == "sending"
    await S.update_account(box, settings={"daily_limit": 10})  # tomorrow, say
    await MC.run_due()
    await deliver_due()
    done = await MC.get(c["id"], ORG)
    assert done["status"] == "sent" and done["counts"]["sent"] == 2 and len(mails) == 2

    # The bounced address gets nothing, even one to one; an unsubscribed one still gets replies to its own messages.
    bounced = await S.contact_for(box, addr(2))
    t = await S.thread_for(box, bounced, topic="mail:x")
    assert (await send(t["id"], text_="Hello", purpose="update", sender="person", user_id=USER))["code"] == "suppressed"
    await MC.suppress(ORG, addr(3), "unsubscribe")
    three = await S.contact_for(box, addr(3))
    t3 = await S.thread_for(box, three, topic="mail:y")
    assert (await send(t3["id"], text_="Another offer", purpose="update", sender="person", user_id=USER))["status"] == "blocked"
    assert (await send(t3["id"], text_="About your question", purpose="reply", sender="person", user_id=USER))["status"] == "sent"
    await MC.suppress(ORG, addr(3), "bounce")  # a stronger reason replaces unsubscribing
    assert await MC.suppression(ORG, addr(3)) == "bounce"
    await MC.suppress(ORG, addr(3), "unsubscribe")  # and nothing weakens it
    assert await MC.suppression(ORG, addr(3)) == "bounce"


async def test_a_campaign_sent_back_is_a_draft_again_and_a_finished_one_stays(db):
    from src.modules.messaging import mail_campaigns as MC
    from src.modules.messaging import store as S

    box = await S.create_account(ORG, USER, provider="email", name="News", external_id=f"news2-{TAG}@shop.test", address=None,
                                 credentials={"kind": "smtp", "smtp_host": "smtp.shop.test", "password": "p"})
    c = await MC.submit(await MC.save(ORG, USER, account=box, name="Offer", subject="Offer", body="10% off",
                                      audience={"app_id": "x", "entity": "leads"}), actor=None)
    back = await MC.send_back(c, "Say until when")
    assert back["status"] == "draft" and back["note"] == "Say until when"
    gone = await MC.cancel(back)
    with pytest.raises(MC.CampaignError):
        await MC.cancel(gone)


async def test_aicser_mail_past_the_monthly_allowance_spends_credits_and_waits_without_them(db, monkeypatch):
    maker, _ = db
    from src.modules.messaging import mail_campaigns as MC
    from src.modules.messaging import mail_usage as MU
    from src.modules.messaging import store as S
    from src.modules.messaging.adapters import email as E
    from src.modules.messaging.send import send

    balance, spent, told = {"credits": 0}, [], []

    async def check(org, credits, db_, user_id=None):
        return balance["credits"] >= credits, balance["credits"], 0, "pro"

    async def track(org, credits, db_, user_id=None):
        balance["credits"] -= credits
        spent.append(credits)
        return True, "pro"

    async def included(org):
        return 1

    async def hosted(account, to, msg, out):
        return "pm-" + uuid.uuid4().hex[:6]

    async def tell(org, **k):
        told.append(k["key"])
        return 1

    monkeypatch.setattr("src.modules.pricing.usage_tracker.check_ai_credit_limit", check)
    monkeypatch.setattr("src.modules.pricing.usage_tracker.track_ai_credits", track)
    monkeypatch.setattr("src.core.deployment_mode.is_self_host_deployment", lambda: False)
    monkeypatch.setattr("src.modules.notifications.notices.notify_org_admins", tell)
    monkeypatch.setattr(MU, "included", included)
    monkeypatch.setattr(E, "_hosted_send", hosted)

    box = await S.create_account(ORG, USER, provider="email", name="Hello", external_id=f"hello-{TAG}@shop.test", address=None,
                                 credentials={"kind": "hosted"}, settings={"daily_limit": 10})
    own = await S.create_account(ORG, USER, provider="email", name="Own", external_id=f"own-{TAG}@shop.test", address=None,
                                 credentials={"kind": "smtp", "smtp_host": "smtp.shop.test", "password": "p"})
    assert MU.charged(box) and not MU.charged(own)
    assert await MU.estimate(ORG, 3) == 2  # one still included this month

    t1 = await S.thread_for(box, await S.contact_for(box, addr(1)), topic="mail:a")
    assert (await send(t1["id"], text_="Hi", purpose="reply", sender="person", user_id=USER))["status"] == "sent"
    assert spent == [] and (await MU.month(ORG))["used"] == 1  # inside the allowance: free

    t3 = await S.thread_for(box, await S.contact_for(box, addr(3)), topic="mail:b")
    got = await send(t3["id"], text_="Hi again", purpose="reply", sender="person", user_id=USER)
    assert got["status"] == "blocked" and got["code"] == "credits" and got["reason"] == MU.NO_CREDITS

    c = await MC.save(ORG, USER, account=box, name="", subject="News", body="News.", audience={"app_id": "x", "entity": "contacts"})
    c = await MC.approve(await MC.submit(c, actor=None), ADMIN, attested=True)
    told.clear()
    assert await MC.run_due() == 0 and len(told) == 1  # waits; admins are told, under one key a month
    assert await MC.run_due() == 0 and told[0] == told[1] and told[0].startswith("msg-campaign-credits:")

    balance["credits"] = 5
    assert (await send(t3["id"], text_="Hi again", purpose="reply", sender="person", user_id=USER))["status"] == "sent"
    assert spent == [1] and balance["credits"] == 4

    # Mail from the organization's own server never counts.
    t_own = await S.thread_for(own, await S.contact_for(own, addr(1)), topic="mail:c")
    balance["credits"] = 0
    assert (await send(t_own["id"], text_="From our own server", purpose="reply", sender="person", user_id=USER))["status"] == "sent"
    assert spent == [1]
