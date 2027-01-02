"""Email as a messaging channel: addresses, subjects and quoted text, the mail that goes out (threading headers,
unsubscribe), robots never answered, signed links and webhooks, Google/Microsoft mailboxes through their APIs, and a
conversation kept together by its Message-IDs against a real database (skipped without one)."""

import base64
import hashlib
import hmac
import time
import uuid

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(not is_ee_enabled(), reason="Messaging is enterprise-only")

ORG = str(uuid.uuid4())
USER = str(uuid.uuid4())
BOX = f"sales-{uuid.uuid4().hex[:6]}@example.com"


def _account(kind="smtp", **creds):
    return {"id": str(uuid.uuid4()), "organization_id": ORG, "provider": "email", "name": "Sales", "external_id": BOX,
            "settings": {}, "status": "on", "credentials": {"kind": kind, **creds}}


def _raw(*, frm="Dara <Dara@Customer.com>", subject="Price list", body="Hello, can I get prices?", extra=""):
    return (f"From: {frm}\r\nTo: {BOX}\r\nSubject: {subject}\r\nMessage-ID: <m-{uuid.uuid4().hex}@customer.com>\r\n{extra}"
            f"Content-Type: text/plain; charset=utf-8\r\n\r\n{body}\r\n").encode()


# ── Words ─────────────────────────────────────────────────────────────────────────────────────

def test_addresses_subjects_and_quoted_text():
    from src.modules.messaging.adapters import email as E

    assert E.clean_address("Dara <Dara@Example.COM>") == "dara@example.com"
    assert E.clean_address("not an address") is None
    assert E.base_address("sales+t12@example.com") == "sales@example.com"
    assert E.subject_root("RE: Fwd: Re[2]: Price list") == "price list"
    assert E.reply_subject("Price list") == "Re: Price list" and E.reply_subject("Re: Price list") == "Re: Price list"
    reply = "Yes please.\n\nOn Mon, 1 Jan 2027 at 10:00, Sales <sales@example.com> wrote:\n> Here are the prices"
    assert E.strip_quoted(reply) == "Yes please."
    assert E.strip_quoted("> only a quote") == "> only a quote"  # nothing new: keep what came
    assert "<a href=\"https://x.test/a\">" in E.text_to_html("See https://x.test/a") and "<script" not in E.text_to_html("<script>")


def test_the_mail_that_goes_out_carries_its_thread_and_unsubscribe():
    from src.modules.messaging.adapters import Outgoing
    from src.modules.messaging.adapters import email as E

    account = {**_account(), "settings": {"from_name": "Aicser Shop", "signature": "— Sales team"}}
    msg, mid = E.build(account, "dara@customer.com", Outgoing(text="Here you go.", mail={
        "subject": "Re: Price list", "in_reply_to": "<a@c>", "references": ["<a@c>"], "unsubscribe": "https://api.test/u/x"}))
    assert msg["From"] == f"Aicser Shop <{BOX}>" and msg["Subject"] == "Re: Price list" and msg["Message-ID"] == mid
    assert msg["In-Reply-To"] == "<a@c>" and msg["References"] == "<a@c>"
    assert msg["List-Unsubscribe"] == "<https://api.test/u/x>" and msg["List-Unsubscribe-Post"] == "List-Unsubscribe=One-Click"
    assert "— Sales team" in msg.get_body(("plain",)).get_content()


def test_incoming_mail_robots_and_the_mailbox_itself():
    from src.modules.messaging.adapters import email as E

    account = _account()
    item = E.parse_mime(_raw(body="Hi!\n\n> old words"), account)
    assert item.sender_id == "dara@customer.com" and item.name == "Dara" and item.text == "Hi!"
    assert item.mail["subject"] == "Price list" and not item.mail["automatic"]
    auto = E.parse_mime(_raw(subject="Out of office", extra="Auto-Submitted: auto-replied\r\n"), account)
    assert auto.mail["automatic"]
    listed = E.parse_mime(_raw(extra="List-Id: <news.example.com>\r\n"), account)
    assert listed.mail["automatic"]
    assert E.parse_mime(_raw(frm=BOX), account) is None  # our own mail, copied back: never a conversation


def test_unsubscribe_links_and_webhook_signatures_cannot_be_forged():
    from src.modules.messaging.adapters import email as E

    token = E.unsubscribe_token(ORG, "c1")
    assert E.read_unsubscribe(token) == (ORG, "c1")
    raw, sig = token.rsplit(".", 1)
    other = base64.urlsafe_b64encode(f"{ORG}.c2".encode()).decode().rstrip("=")
    assert E.read_unsubscribe(f"{other}.{sig}") is None and E.read_unsubscribe("junk") is None

    key = b"0123456789abcdef0123456789abcdef"
    secret = "whsec_" + base64.b64encode(key).decode()
    now = int(time.time())
    body = b'{"type":"email.delivered"}'
    good = base64.b64encode(hmac.new(key, f"msg_1.{now}.".encode() + body, hashlib.sha256).digest()).decode()
    assert E.verify_signature(secret, "msg_1", str(now), body, f"v1,bad v1,{good}")
    assert not E.verify_signature(secret, "msg_1", str(now), body + b" ", f"v1,{good}")
    assert not E.verify_signature(secret, "msg_1", str(now - 900), body, f"v1,{good}")  # replayed later
    assert not E.verify_signature("", "msg_1", str(now), body, f"v1,{good}")


async def test_own_server_mail_goes_over_smtp_and_its_refusals_are_plain(monkeypatch):
    import smtplib

    from src.modules.messaging.adapters import Outgoing, SendError
    from src.modules.messaging.adapters import email as E

    sent = []
    monkeypatch.setattr(E, "_smtp_send", lambda creds, msg: sent.append((creds["smtp_host"], msg["To"])))
    mid = await E.send(_account(smtp_host="smtp.example.com", password="p"), "dara@customer.com",
                       Outgoing(text="Hi", mail={"subject": "Hello"}))
    assert sent == [("smtp.example.com", "dara@customer.com")] and mid.startswith("<")

    def refuse(creds, msg):
        raise smtplib.SMTPAuthenticationError(535, b"no")

    monkeypatch.setattr(E, "_smtp_send", refuse)
    with pytest.raises(SendError) as exc:
        await E.send(_account(smtp_host="smtp.example.com", password="p"), "dara@customer.com", Outgoing(text="Hi"))
    assert exc.value.account_problem and "535" not in str(exc.value)
    with pytest.raises(SendError):
        await E.send(_account(), "not-an-address", Outgoing(text="Hi"))


async def test_google_mailboxes_send_and_read_through_the_api(monkeypatch):
    import httpx

    from src.modules.messaging.adapters import Outgoing
    from src.modules.messaging.adapters import email as E
    from src.modules.messaging.adapters import mailbox_api as API

    calls = []
    raw_in = base64.urlsafe_b64encode(_raw(body="Thanks!")).decode()

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        path = request.url.path
        if path.endswith("/messages/send"):
            return httpx.Response(200, json={"id": "g1"})
        if path.endswith("/messages/g1"):
            return httpx.Response(200, json={"payload": {"headers": [{"name": "Message-Id", "value": "<gmail-own@mail.gmail.com>"}]}})
        if path.endswith("/history"):
            return httpx.Response(200, json={"historyId": "12", "history": [
                {"messagesAdded": [{"message": {"id": "in1", "labelIds": ["INBOX"]}}, {"message": {"id": "sent1", "labelIds": ["SENT"]}}]}]})
        if path.endswith("/messages/in1"):
            return httpx.Response(200, json={"raw": raw_in})
        return httpx.Response(404)

    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))

    async def token(_a):
        return "tok"

    monkeypatch.setattr(API, "_token", token)
    account = _account("google", oauth_connection_id="c1")
    mid = await E.send(account, "dara@customer.com", Outgoing(text="Hi", mail={"subject": "Hello"}))
    assert mid == "<gmail-own@mail.gmail.com>"  # the Message-ID replies will point at

    mails, cursor = await API.poll({**account, "settings": {"cursor": "10"}})
    assert cursor == "12" and [m[0] for m in mails] == ["in1"]  # only what reached the inbox
    assert E.parse_mime(mails[0][1], account, "in1").text == "Thanks!"

    def expired(request):
        return httpx.Response(401)

    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(expired), **kw))
    with pytest.raises(API.SignInExpired):
        await API.poll({**account, "settings": {"cursor": "12"}})


# ── A conversation against the database ──────────────────────────────────────────────────────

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
        pytest.skip("needs the test database with the email migration")
    maker = async_sessionmaker(engine, expire_on_commit=False)
    from src.modules.messaging import inbox, send, store

    for mod in (session, store, send, inbox):
        monkeypatch.setattr(mod, "async_session", maker)

    async def allowed(*_a, **_k):
        return True

    async def none(*_a, **_k):
        return None

    monkeypatch.setattr("src.shared.integration_access.allowed", allowed)
    monkeypatch.setattr("src.core.events.publish", lambda *a, **k: none())
    monkeypatch.setattr("src.modules.notifications.notices.send", lambda *a, **k: none())
    monkeypatch.setattr("src.modules.messaging.router.public_base", lambda: "https://api.test")
    yield maker
    async with engine.begin() as c:
        await c.execute(text("DELETE FROM msg_accounts WHERE organization_id::text = :o"), {"o": ORG})
        await c.execute(text("DELETE FROM msg_contacts WHERE organization_id::text = :o"), {"o": ORG})
    await engine.dispose()


async def test_replies_stay_in_their_conversation_and_robots_are_not_answered(db, monkeypatch):
    from src.modules.messaging import store as S
    from src.modules.messaging.adapters import email as E
    from src.modules.messaging.inbound import receive
    from src.modules.messaging.send import send

    out = []

    def smtp(creds, msg):
        out.append(msg)

    monkeypatch.setattr(E, "_smtp_send", smtp)
    account = await S.create_account(ORG, USER, provider="email", name="Sales", external_id=BOX, address=BOX,
                                     credentials={"kind": "smtp", "smtp_host": "smtp.example.com", "password": "p"})
    assert S.account_out(account)["connected"] and "password" not in str(S.account_out(account))

    first = _raw(subject="Price list", body="Can I get prices?")
    await receive(account, [E.parse_mime(first, account)])
    from sqlalchemy import text

    async with db() as s:
        tid = (await s.execute(text("SELECT id::text FROM msg_threads WHERE account_id::text = :a"), {"a": account["id"]})).scalar()
    t = await S.thread(tid)
    assert t["subject"] == "Price list" and t["topic"].startswith("mail:")

    res = await send(t["id"], text_="Here they are.", sender="person", user_id=USER)
    assert res["status"] == "sent"
    ours = out[-1]
    first_id = E.parse_mime(first, account).mail["message_id"]
    assert ours["Subject"] == "Re: Price list" and ours["In-Reply-To"] == first_id and not ours["List-Unsubscribe"]

    # Their answer points at our mail, under a changed subject: still the same conversation.
    answer = _raw(subject="Re: Price list (updated)", body="Thanks!", extra=f"In-Reply-To: {ours['Message-ID']}\r\n")
    await receive(account, [E.parse_mime(answer, account)])
    assert [m["body"] for m in await S.messages(t["id"])][-1] == "Thanks!"

    # An out-of-office note is kept but nobody answers it.
    before = len(out)
    auto = _raw(subject="Re: Price list", body="I'm away", extra="Auto-Submitted: auto-replied\r\n")
    await receive(account, [E.parse_mime(auto, account)])
    assert len(out) == before

    # An update carries an unsubscribe link; following it stops updates but not replies.
    await send(t["id"], text_="New prices next week.", purpose="update", sender="person", user_id=USER)
    link = out[-1]["List-Unsubscribe"].strip("<>")
    who = E.read_unsubscribe(link.rsplit("/", 1)[1])
    await S.set_contact(who[1], who[0], opted_out=True)
    assert (await send(t["id"], text_="More offers", purpose="update", sender="person", user_id=USER))["status"] == "blocked"
    assert (await send(t["id"], text_="Your order shipped.", purpose="reply", sender="person", user_id=USER))["status"] == "sent"
