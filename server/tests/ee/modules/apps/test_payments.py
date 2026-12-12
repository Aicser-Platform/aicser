"""Getting paid for app records (payments.py, pay_providers.py): links for what a record owes, the customer's page, QR
payments confirmed by a person, Stripe webhooks verified and applied once, and the money written into the app."""

import hashlib
import hmac
import json
import time
from decimal import Decimal

import pytest
import sqlalchemy as sa

from src.modules.apps import pay_providers as PP


def test_amounts_are_sent_in_each_currencys_smallest_unit():
    assert PP.minor_units(Decimal("12.50"), "usd") == 1250
    assert PP.minor_units(Decimal("150000"), "VND") == 150000  # no cents in dong
    assert PP.minor_units(Decimal("3000"), "JPY") == 3000
    assert PP.minor_units(Decimal("1.234"), "KWD") == 1234
    assert PP.from_minor(1250, "USD") == Decimal("12.5")


def _signed(secret: str, body: bytes, at: int = None) -> str:
    at = at or int(time.time())
    return f"t={at},v1=" + hmac.new(secret.encode(), f"{at}.".encode() + body, hashlib.sha256).hexdigest()


def test_stripe_webhooks_are_verified():
    body = b'{"type":"x"}'
    PP.stripe_verify("whsec_1", body, _signed("whsec_1", body))
    for header in (_signed("whsec_2", body), _signed("whsec_1", body, at=int(time.time()) - 3600), "", "t=1"):
        with pytest.raises(PP.PayError):
            PP.stripe_verify("whsec_1", body, header)


def test_only_paid_sessions_count():
    paid = {"type": "checkout.session.completed", "data": {"object": {
        "id": "cs_1", "payment_status": "paid", "amount_total": 1250, "currency": "usd", "client_reference_id": "r1",
        "customer_details": {"email": "a@b.co"}, "payment_intent": "pi_1"}}}
    [ev] = PP.stripe_events(paid)
    assert (ev.status, ev.amount, ev.request_id) == ("paid", Decimal("12.5"), "r1")
    paid["data"]["object"]["payment_status"] = "unpaid"  # a bank debit still clearing
    assert PP.stripe_events(paid) == []
    assert PP.stripe_events({"type": "customer.created", "data": {"object": {}}}) == []


def test_qr_accounts_need_a_code_or_bank_details():
    assert PP.qr_settings({"scheme": "KHQR", "qr_payload": "000201..."})["scheme"] == "KHQR"
    with pytest.raises(PP.PayError):
        PP.qr_settings({"scheme": "KHQR"})
    with pytest.raises(PP.PayError):
        PP.qr_settings({"scheme": "Bitcoin", "instructions": "x"})


# ── With a database ──────────────────────────────────────────────────────────────────────────

from tests.ee.modules.apps.test_platform import USER, _app, env  # noqa: E402,F401 - the platform tests' database fixture


@pytest.fixture
async def pay(env, monkeypatch):
    from src.modules.apps import payments as P

    S, org, engine = env
    monkeypatch.setattr(P, "async_session", __import__("src.db.session", fromlist=["x"]).async_session)
    yield S, org, P
    async with engine.begin() as conn:
        await conn.execute(sa.text("DELETE FROM app_pay_requests WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
        await conn.execute(sa.text("DELETE FROM app_pay_accounts WHERE organization_id = CAST(:o AS uuid)"), {"o": org})


async def _invoice(S, app, total="100"):
    cust = await S.write_record(app, "customers", {"name": "Big C"}, USER)
    inv = await S.write_record(app, "invoices", {"number": "INV-7", "customer": cust["id"], "issued_on": "2027-01-05",
                                                 "currency": "USD", "status": "Sent"}, USER)
    await S.write_record(app, "invoice_lines", {"invoice": inv["id"], "description": "Consulting", "quantity": 1,
                                                "unit_price": total}, USER)
    return inv


@pytest.mark.asyncio
async def test_a_qr_payment_is_paid_only_when_a_person_confirms_it(pay):
    S, org, P = pay
    app = await _app(S, org, "invoicing")
    await P.save_account(org, USER, "qr", "ABA KHQR", {"scheme": "KHQR", "qr_payload": "00020101021229370016"}, {})
    inv = await _invoice(S, app)

    link = await P.create_request(app, "invoices", inv["id"], USER)
    assert link["amount"] == "100.0000" and link["status"] == "open" and "/pay/" in link["url"]
    assert (await P.create_request(app, "invoices", inv["id"], USER))["id"] == link["id"]  # reused, not a second link
    page = await P.public_view(link["token"])
    assert page["qr"]["scheme"] == "KHQR" and page["amount"] == "100.0000" and "checkout_url" not in page

    await P.claim(link["token"], "ABA 99812", "Dara")
    assert (await S.get_record(app, "invoices", inv["id"]))["status"] == "Sent"  # the customer's word isn't enough

    done = await P.confirm(app, link["id"], USER)
    assert done["status"] == "paid"
    after = await S.get_record(app, "invoices", inv["id"])
    assert after["status"] == "Paid" and Decimal(str(after["balance"])) == 0 and after["paid_on"]
    lines = await S.list_records(app, "payments")
    assert len(lines["records"]) == 1 and lines["records"][0]["method"] in ("Other", "Bank transfer") and lines["records"][0]["reference"] == "ABA 99812"

    await P.confirm(app, link["id"], USER)  # confirming twice adds nothing
    assert len((await S.list_records(app, "payments"))["records"]) == 1
    with pytest.raises(Exception, match="Nothing is owed"):
        await P.create_request(app, "invoices", inv["id"], USER)


@pytest.mark.asyncio
async def test_a_stripe_payment_arrives_by_webhook_once_and_part_payments_leave_a_balance(pay, monkeypatch):
    S, org, P = pay
    app = await _app(S, org, "invoicing")
    acct = await P.save_account(org, USER, "stripe", "Stripe", {}, {"secret_key": "sk_test_1", "webhook_secret": "whsec_t"})
    assert acct["connected"] and acct["webhook_ready"] and "credentials" not in acct

    async def fake_link(creds, **kw):
        assert creds["secret_key"] == "sk_test_1"
        return PP.Link(url="https://checkout.stripe.test/cs_1", provider_ref=f"cs_{kw['request_id'][:8]}", expires_at=None)

    monkeypatch.setattr(PP, "stripe_link", fake_link)
    inv = await _invoice(S, app, total="100")
    part = await P.create_request(app, "invoices", inv["id"], USER, amount="40")
    assert (await P.public_view(part["token"]))["checkout_url"].startswith("https://checkout.stripe.test")
    with pytest.raises(Exception, match="more than"):
        await P.create_request(app, "invoices", inv["id"], USER, amount="500")

    event = {"type": "checkout.session.completed", "data": {"object": {
        "id": part["provider_ref"], "payment_status": "paid", "amount_total": 4000, "currency": "usd",
        "client_reference_id": part["id"], "payment_intent": "pi_9", "customer_details": {"email": "ap@bigc.co"}}}}
    raw = json.dumps(event).encode()
    assert await P.webhook(acct["id"], raw, {"stripe-signature": _signed("whsec_t", raw)}) == 1
    assert await P.webhook(acct["id"], raw, {"stripe-signature": _signed("whsec_t", raw)}) == 1  # a retry: settled once
    lines = (await S.list_records(app, "payments"))["records"]
    assert len(lines) == 1 and Decimal(str(lines[0]["amount"])) == 40 and lines[0]["method"] == "Card"
    after = await S.get_record(app, "invoices", inv["id"])
    assert Decimal(str(after["balance"])) == 60 and after["status"] == "Sent"  # still owes 60

    with pytest.raises(PP.PayError):  # a forged notice changes nothing
        await P.webhook(acct["id"], raw, {"stripe-signature": _signed("whsec_wrong", raw)})


@pytest.mark.asyncio
async def test_an_order_without_payment_lines_is_marked_paid(pay):
    S, org, P = pay
    app = await _app(S, org, "shop")
    await P.save_account(org, USER, "qr", "Bank", {"scheme": "Bank transfer", "instructions": "ABA 000 111 222"}, {})
    product = await S.write_record(app, "products", {"name": "Coffee", "price": 2.5}, USER)
    order = await S.write_record(app, "orders", {"number": "A-1", "ordered_on": "2027-01-05"}, USER)
    await S.write_record(app, "order_lines", {"order": order["id"], "product": product["id"], "quantity": 4, "price": 2.5}, USER)
    link = await P.create_request(app, "orders", order["id"], USER)
    assert link["amount"] == "10.0000"
    await P.claim(link["token"], "TRX-55", None)
    await P.confirm(app, link["id"], USER)
    after = await S.get_record(app, "orders", order["id"])
    assert after["paid"] == "Paid" and after["payment_ref"] == "TRX-55"
