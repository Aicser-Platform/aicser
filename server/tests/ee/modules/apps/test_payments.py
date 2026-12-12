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
from src.modules.apps.pay_providers import stripe as stripe_mod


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
    stripe_mod.verify("whsec_1", body, _signed("whsec_1", body))
    for header in (_signed("whsec_2", body), _signed("whsec_1", body, at=int(time.time()) - 3600), "", "t=1"):
        with pytest.raises(PP.PayError):
            stripe_mod.verify("whsec_1", body, header)


def test_only_paid_sessions_count():
    paid = {"type": "checkout.session.completed", "data": {"object": {
        "id": "cs_1", "payment_status": "paid", "amount_total": 1250, "currency": "usd", "client_reference_id": "r1",
        "customer_details": {"email": "a@b.co"}, "payment_intent": "pi_1"}}}
    [ev] = stripe_mod.parse(paid)
    assert (ev.status, ev.amount, ev.request_id) == ("paid", Decimal("12.5"), "r1")
    paid["data"]["object"]["payment_status"] = "unpaid"  # a bank debit still clearing
    assert stripe_mod.parse(paid) == []
    assert stripe_mod.parse({"type": "customer.created", "data": {"object": {}}}) == []


def test_qr_accounts_need_a_code_or_bank_details():
    qr = PP.get("qr")
    assert qr.clean_settings({"scheme": "KHQR", "qr_payload": "000201..."})["scheme"] == "KHQR"
    with pytest.raises(PP.PayError):
        qr.clean_settings({"scheme": "KHQR"})
    with pytest.raises(PP.PayError):
        qr.clean_settings({"scheme": "Bitcoin", "instructions": "x"})


def test_every_provider_describes_itself_for_the_settings_form():
    cat = {p["key"]: p for p in PP.catalog()}
    assert {"stripe", "paypal", "cutluy", "qr", "link"} <= set(cat)
    for p in cat.values():
        assert p["label"] and p["confirms"] in ("provider", "person")
    assert any(f["name"] == "secret_key" and f["secret"] for f in cat["stripe"]["credentials"])
    assert cat["link"]["confirms"] == "person" and cat["paypal"]["confirms"] == "provider"
    with pytest.raises(PP.PayError, match="Choose one of"):
        PP.get("bitcoin")


def test_any_payment_page_opens_with_the_amount_filled_in():
    link = PP.get("link")
    s = link.clean_settings({"service": "PayPal", "url": "https://paypal.me/bigc/{amount}{currency}"})
    shown = link.public(s, {"amount": "12.5", "currency": "USD"}, "AB12CD34")
    assert shown["pay_url"] == "https://paypal.me/bigc/12.50USD" and shown["reference"] == "AB12CD34"
    assert link.public({**s, "url": "https://pay.example/{amount}"}, {"amount": "150000", "currency": "VND"}, "R")["pay_url"] \
        == "https://pay.example/150000"
    assert link.methods(s)[0] == "PayPal"
    for bad in ("http://paypal.me/x", "javascript:alert(1)", "https://user@evil.example/", ""):
        with pytest.raises(PP.PayError):
            link.clean_settings({"service": "X", "url": bad})


class _PayPalStub:
    """PayPal's API as far as the adapter uses it: sign-in, verify-webhook-signature, orders and capture."""

    def __init__(self, verified=True, capture_status="COMPLETED"):
        self.verified, self.capture_status, self.calls = verified, capture_status, []

    def handler(self, request):
        import httpx

        self.calls.append((request.method, request.url.path, dict(request.headers)))
        path = request.url.path
        if path == "/v1/oauth2/token":
            return httpx.Response(200, json={"access_token": "A21", "expires_in": 3600})
        if path == "/v1/notifications/verify-webhook-signature":
            body = json.loads(request.content)
            assert body["webhook_id"] == "WH-1" and body["transmission_id"] == "t-1"
            return httpx.Response(200, json={"verification_status": "SUCCESS" if self.verified else "FAILURE"})
        if path == "/v2/checkout/orders":
            body = json.loads(request.content)
            assert body["purchase_units"][0]["amount"] == {"currency_code": "JPY", "value": "3000"}
            return httpx.Response(201, json={"id": "ORDER1", "links": [{"rel": "payer-action", "href": "https://www.sandbox.paypal.com/x"}]})
        if path == "/v2/checkout/orders/ORDER1/capture":
            return httpx.Response(201, json={"id": "ORDER1", "payer": {"email_address": "b@c.co", "name": {"given_name": "Bo"}},
                                             "purchase_units": [{"payments": {"captures": [{
                                                 "id": "CAP1", "status": self.capture_status, "custom_id": "req-1",
                                                 "amount": {"value": "40.00", "currency_code": "USD"},
                                                 "seller_receivable_breakdown": {"paypal_fee": {"value": "1.66"}}}]}}]})
        return httpx.Response(404, json={})


_PP_HEADERS = {"paypal-auth-algo": "SHA256withRSA", "paypal-cert-url": "https://api.sandbox.paypal.com/cert",
               "paypal-transmission-id": "t-1", "paypal-transmission-sig": "sig", "paypal-transmission-time": "2027-01-01T00:00:00Z"}
_PP_CREDS = {"client_id": "cid", "client_secret": "sec", "webhook_id": "WH-1"}


def _stub(monkeypatch, stub):
    import httpx

    from src.modules.apps.pay_providers import paypal

    real = httpx.AsyncClient
    monkeypatch.setattr(paypal.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(stub.handler), **kw))
    paypal._tokens.clear()
    return paypal.PROVIDER


@pytest.mark.asyncio
async def test_paypal_orders_are_made_and_approved_orders_captured_once_verified(monkeypatch):
    stub = _PayPalStub()
    pp = _stub(monkeypatch, stub)
    link = await pp.create_link(_PP_CREDS, {"environment": "sandbox"}, request_id="req-1", token="t", amount=Decimal("3000"),
                                currency="JPY", title="Invoice 7", return_url="https://app/pay/t")
    assert (link.url, link.provider_ref) == ("https://www.sandbox.paypal.com/x", "ORDER1")
    assert any(h.get("paypal-request-id") == "aicser-req-1" for _, p, h in stub.calls if p == "/v2/checkout/orders")

    approved = json.dumps({"event_type": "CHECKOUT.ORDER.APPROVED", "resource": {"id": "ORDER1"}}).encode()
    [ev] = await pp.events(_PP_CREDS, {"environment": "sandbox"}, approved, _PP_HEADERS)
    assert (ev.status, ev.provider_ref, ev.amount, ev.fee, ev.request_id) == ("paid", "ORDER1", Decimal("40.00"), Decimal("1.66"), "req-1")
    assert ev.payer["payment_ref"] == "CAP1" and ev.payer["email"] == "b@c.co"
    assert sum(1 for _, p, _h in stub.calls if p == "/v1/oauth2/token") == 1  # the sign-in is reused

    refunded = json.dumps({"event_type": "PAYMENT.CAPTURE.REFUNDED", "resource": {
        "id": "REF1", "amount": {"value": "40.00"},
        "links": [{"rel": "up", "href": "https://api.sandbox.paypal.com/v2/payments/captures/CAP1"}]}}).encode()
    [back] = await pp.events(_PP_CREDS, {"environment": "sandbox"}, refunded, _PP_HEADERS)
    assert (back.status, back.provider_ref) == ("refunded", "CAP1")


@pytest.mark.asyncio
async def test_paypal_notices_are_believed_only_when_paypal_verifies_them(monkeypatch):
    pp = _stub(monkeypatch, _PayPalStub(verified=False))
    raw = json.dumps({"event_type": "CHECKOUT.ORDER.APPROVED", "resource": {"id": "ORDER1"}}).encode()
    with pytest.raises(PP.PayError, match="Bad signature"):
        await pp.events(_PP_CREDS, {}, raw, _PP_HEADERS)
    with pytest.raises(PP.PayError, match="Missing signature"):
        await pp.events(_PP_CREDS, {}, raw, {})
    with pytest.raises(PP.PayError, match="webhook ID"):
        await pp.events({**_PP_CREDS, "webhook_id": ""}, {}, raw, _PP_HEADERS)


@pytest.mark.asyncio
async def test_a_pending_paypal_capture_waits_for_its_completed_notice(monkeypatch):
    pp = _stub(monkeypatch, _PayPalStub(capture_status="PENDING"))
    raw = json.dumps({"event_type": "CHECKOUT.ORDER.APPROVED", "resource": {"id": "ORDER1"}}).encode()
    assert await pp.events(_PP_CREDS, {}, raw, _PP_HEADERS) == []
    done = json.dumps({"event_type": "PAYMENT.CAPTURE.COMPLETED", "resource": {
        "id": "CAP1", "amount": {"value": "40.00"}, "supplementary_data": {"related_ids": {"order_id": "ORDER1"}}}}).encode()
    [ev] = await pp.events(_PP_CREDS, {}, done, _PP_HEADERS)
    assert (ev.status, ev.provider_ref, ev.payer["payment_ref"]) == ("paid", "ORDER1", "CAP1")


# ── With a database ──────────────────────────────────────────────────────────────────────────

from tests.ee.modules.apps.test_platform import USER, _app, env  # noqa: E402,F401 - the platform tests' database fixture


@pytest.fixture
async def pay(env, monkeypatch):
    from src.modules.apps import payments as P

    S, org, engine = env
    monkeypatch.setattr(P, "async_session", __import__("src.db.session", fromlist=["x"]).async_session)
    from src.modules.apps import work  # bound the pooled maker at import: use this test's engine (its own loop)
    monkeypatch.setattr(work, "async_session", __import__("src.db.session", fromlist=["x"]).async_session)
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

    async def fake_link(creds, settings, **kw):
        assert creds["secret_key"] == "sk_test_1"
        return PP.Link(url="https://checkout.stripe.test/cs_1", provider_ref=f"cs_{kw['request_id'][:8]}", expires_at=None)

    monkeypatch.setattr(stripe_mod.PROVIDER, "create_link", fake_link)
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


@pytest.mark.asyncio
async def test_an_outside_payment_page_is_paid_when_a_person_confirms(pay):
    S, org, P = pay
    app = await _app(S, org, "invoicing")
    acct = await P.save_account(org, USER, "link", "Payoneer", {"service": "Payoneer", "url": "https://link.payoneer.com/Token?t=X&amt={amount}"}, {})
    assert acct["connected"] and acct["confirms"] == "person"
    inv = await _invoice(S, app, total="80")
    link = await P.create_request(app, "invoices", inv["id"], USER)
    page = await P.public_view(link["token"])
    assert page["pay_url"].endswith("amt=80.00") and page["service"] == "Payoneer" and page["reference"]
    await P.claim(link["token"], "PO-7781", "Big Co")
    assert (await S.get_record(app, "invoices", inv["id"]))["status"] != "Paid"  # the customer's word alone changes nothing
    await P.confirm(app, link["id"], USER)
    assert (await S.get_record(app, "invoices", inv["id"]))["status"] == "Paid"
    with pytest.raises(Exception, match="Add a new account"):
        await P.save_account(org, USER, "stripe", "x", {}, {}, account_id=acct["id"])


@pytest.mark.asyncio
async def test_cutluy_notices_are_verified_and_the_payment_read_back(monkeypatch):
    import httpx

    from src.modules.apps.pay_providers import cutluy

    status = {"v": "paid"}

    def handler(request):
        assert request.headers["authorization"] == "Bearer ck_1"
        if request.method == "POST":
            body = json.loads(request.content)
            assert body["amount"] == 25.0 and body["metadata"]["request_id"] == "req-9"
            return httpx.Response(200, json={"id": "pay_1", "checkout_url": "https://cutluy.test/c/pay_1"})
        return httpx.Response(200, json={"id": "pay_1", "status": status["v"], "amount": 25, "currency": "USD",
                                         "metadata": {"request_id": "req-9"}})

    real = httpx.AsyncClient
    monkeypatch.setattr(cutluy.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    creds = {"api_key": "ck_1", "webhook_secret": "cs_1"}
    link = await cutluy.PROVIDER.create_link(creds, {}, request_id="req-9", token="t", amount=Decimal("25"), currency="USD",
                                             title="Booking", return_url="https://app/pay/t")
    assert link.url == "https://cutluy.test/c/pay_1" and link.provider_ref == "pay_1"
    with pytest.raises(PP.PayError, match="USD only"):
        await cutluy.PROVIDER.create_link(creds, {}, request_id="r", token="t", amount=Decimal("100000"), currency="KHR",
                                          title="x", return_url="u")

    raw = json.dumps({"type": "payment.completed", "data": {"payment": {"id": "pay_1"}}}).encode()
    [ev] = await cutluy.PROVIDER.events(creds, {}, raw, {"x-cutluy-signature": _signed("cs_1", raw)})
    assert (ev.status, ev.amount, ev.request_id) == ("paid", Decimal("25"), "req-9")
    status["v"] = "pending"  # the notice says completed, CutLuy itself doesn't: nothing is paid
    assert await cutluy.PROVIDER.events(creds, {}, raw, {"x-cutluy-signature": _signed("cs_1", raw)}) == []
    with pytest.raises(PP.PayError):
        await cutluy.PROVIDER.events(creds, {}, raw, {"x-cutluy-signature": _signed("wrong", raw)})


# ── Aicser's fee on payments (pricing/payment_fees.py) ──────────────────────────────────────

def test_fees_are_percent_plus_fixed_within_the_cap_and_never_more_than_the_payment():
    from src.modules.pricing import payment_fees as F

    t = {"percent": "2.5", "fixed_usd": "0.30", "cap_usd": None}
    assert F.compute(t, Decimal("100"), Decimal(1)) == {"fee": Decimal("2.8000"), "fee_usd": Decimal("2.8000")}
    assert F.compute({**t, "cap_usd": "2"}, Decimal("100"), Decimal(1))["fee_usd"] == Decimal("2.0000")
    assert F.compute(t, Decimal("0.10"), Decimal(1))["fee_usd"] == Decimal("0.1000")  # not more than was paid
    khr = F.compute(t, Decimal("400000"), Decimal("0.00025"))  # 400,000 riel ≈ 100 USD
    assert khr["fee_usd"] == Decimal("2.8000") and khr["fee"] == Decimal("11200.0000")
    assert F.compute(t, Decimal("400000"), None) == {"fee": Decimal("10000.0000"), "fee_usd": None}  # percent only, USD later


def test_fee_terms_are_checked_and_off_by_default():
    from src.modules.pricing import payment_fees as F

    assert F.clean({})["enabled"] is False
    for bad in ({"percent": "25"}, {"percent": "x"}, {"fixed_usd": "-1"}):
        with pytest.raises(F.FeeError):
            F.clean(bad)
    cfg = F.clean({"enabled": True, "percent": "1", "plans": {"team": {"percent": "0.5"}}, "orgs": {"o1": {"enabled": False}}})
    assert cfg["plans"]["team"] == {"percent": "0.5"} and cfg["orgs"]["o1"] == {"enabled": False}


@pytest.mark.asyncio
async def test_the_organizations_terms_win_over_its_plans_and_the_default(monkeypatch):
    from src.modules.pricing import payment_fees as F

    cfg = F.clean({"enabled": True, "percent": "2", "plans": {"team": {"percent": "1"}},
                   "orgs": {"waived": {"enabled": False}, "deal": {"percent": "0.5", "cap_usd": "5"}}})

    async def config():
        return cfg

    async def plan(org):
        return "team"

    monkeypatch.setattr(F, "config", config)
    monkeypatch.setattr(F, "_plan", plan)
    monkeypatch.setattr(F, "is_self_host_deployment", lambda: False)
    assert (await F.terms_for("someone"))["percent"] == "1"
    assert await F.terms_for("waived") is None
    deal = await F.terms_for("deal")
    assert (deal["percent"], deal["cap_usd"]) == ("0.5", "5")
    monkeypatch.setattr(F, "is_self_host_deployment", lambda: True)
    assert await F.terms_for("someone") is None  # self-hosted installs are never charged
    cfg["enabled"] = False
    monkeypatch.setattr(F, "is_self_host_deployment", lambda: False)
    assert await F.terms_for("someone") is None


@pytest.mark.asyncio
async def test_a_paid_request_keeps_its_fee_and_refunds_carry_none(pay, monkeypatch):
    from datetime import datetime, timedelta, timezone

    from src.db.session import async_session
    from src.modules.pricing import payment_fees as F

    S, org, P = pay
    app = await _app(S, org, "invoicing")
    await P.save_account(org, USER, "qr", "Bank", {"scheme": "KHQR", "qr_payload": "000201"}, {})
    inv = await _invoice(S, app, total="200")
    link = await P.create_request(app, "invoices", inv["id"], USER)
    assert link["platform_fee"] is None  # off by default

    async def terms(o):
        return {"enabled": True, "percent": "1", "fixed_usd": "0", "cap_usd": None, "plan": "team"}

    monkeypatch.setattr(F, "terms_for", terms)
    paid = await P.confirm(app, link["id"], USER)
    assert Decimal(paid["platform_fee"]) == Decimal("2")
    async with async_session() as db:
        now = datetime.now(timezone.utc)
        bill = await F.month(db, org, now - timedelta(days=1), now + timedelta(days=1))
        assert bill == {"payments": 1, "fees_usd": Decimal("2.00"), "unconverted": 0}
        await db.execute(sa.text("UPDATE app_pay_requests SET status = 'refunded' WHERE id = CAST(:i AS uuid)"), {"i": link["id"]})
        assert (await F.month(db, org, now - timedelta(days=1), now + timedelta(days=1)))["payments"] == 0


# ── Calls from outside agents count against the plan (pricing/usage_tracker.track_api_call) ──────

@pytest.mark.asyncio
async def test_outside_agent_calls_stop_at_the_plans_monthly_limit(pay, monkeypatch):
    import asyncio

    from src.db.session import async_session
    from src.modules.pricing import usage_tracker as U

    S, org, P = pay
    limit = {"n": 3}

    async def limits(o, db):
        return "team", {"api_calls_per_month": limit["n"]}

    monkeypatch.setattr(U, "_get_effective_plan_limits", limits)
    monkeypatch.setattr(U, "is_self_host_deployment", lambda: False)
    try:
        results = await asyncio.gather(*(U.track_api_call(org) for _ in range(6)))  # arriving together
        assert sum(ok for ok, _ in results) == 3
        ok, why = await U.track_api_call(org)
        assert not ok and "used up" in why
        limit["n"] = 0
        ok, why = await U.track_api_call(org)
        assert not ok and "doesn't include" in why
        limit["n"] = -1
        assert (await U.track_api_call(org))[0]
        monkeypatch.setattr(U, "is_self_host_deployment", lambda: True)
        limit["n"] = 0
        assert (await U.track_api_call(org))[0]  # self-hosted: not metered
    finally:
        async with async_session() as db:
            await db.execute(sa.text("DELETE FROM organization_usage WHERE organization_id = CAST(:o AS uuid) AND metric = 'api_calls'"),
                             {"o": org})
            await db.commit()


def test_payment_routes_resolve_to_themselves_not_to_an_app():
    """Fixed paths sit before /apps/{app_id}, and record routes aren't doubled (/apps/apps/…)."""
    from starlette.routing import Match

    from src.modules.apps.router import public_router, router

    def first(method, path):
        for r in router.routes + public_router.routes:
            m, _ = r.matches({"type": "http", "path": path, "method": method})
            if m == Match.FULL:
                return r.name
        return None

    assert first("GET", "/apps/payment-accounts") == "list_payment_accounts"
    assert first("DELETE", "/apps/payment-accounts/a1") == "remove_payment_account"
    assert first("POST", "/apps/a1/entities/invoices/records/r1/payment-link") == "create_payment_link"
    assert first("GET", "/apps/a1/entities/invoices/records/r1/payments") == "list_record_payments"
    assert first("POST", "/apps/a1/payments/q1/confirm") == "confirm_payment"
    assert first("GET", "/apps/public-pay/tok") == "open_payment"
