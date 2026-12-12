"""Exceptions as records: credit notes and refunds are their own records, the invoice keeps what was sent, balances
count them, amounts can't go past what's left, the books post them, providers' refunds land once, and apps made
from the earlier template are upgraded."""

import copy
import json
from decimal import Decimal

import pytest
import sqlalchemy as sa

from tests.ee.modules.apps.test_platform import USER, _app, env  # noqa: F401 - the platform tests' database fixture


async def _paid_invoice(S, app, total=100, paid=100):
    cust = await S.write_record(app, "customers", {"name": "Big C"}, USER)
    inv = await S.write_record(app, "invoices", {"number": "INV-9", "customer": cust["id"], "issued_on": "2027-01-05",
                                                 "status": "Sent"}, USER)
    await S.write_record(app, "invoice_lines", {"invoice": inv["id"], "description": "Rice", "quantity": 1, "unit_price": total}, USER)
    if paid:
        await S.write_record(app, "payments", {"invoice": inv["id"], "amount": paid, "paid_on": "2027-01-06"}, USER)
    return inv


def _d(v):
    return Decimal(str(v))


@pytest.mark.asyncio
async def test_a_return_is_a_credit_note_then_a_refund_and_the_invoice_comes_to_zero(env):
    S, org, _ = env
    app = await _app(S, org, "invoicing")
    inv = await _paid_invoice(S, app)
    note = await S.write_record(app, "credit_notes", {"number": "CN-1", "invoice": inv["id"], "issued_on": "2027-01-07",
                                                     "reason": "Return", "amount": 30}, USER)
    assert _d((await S.get_record(app, "invoices", inv["id"]))["balance"]) == 0  # a draft takes nothing off
    await S.write_record(app, "credit_notes", {"status": "Issued"}, USER, record_id=note["id"])
    after = await S.get_record(app, "invoices", inv["id"])
    assert _d(after["credited"]) == 30 and _d(after["balance"]) == -30  # the customer is owed 30
    assert _d(after["total"]) == 100  # the invoice itself is unchanged

    with pytest.raises(Exception, match="more than is left on the invoice"):
        await S.write_record(app, "credit_notes", {"number": "CN-2", "invoice": inv["id"], "issued_on": "2027-01-07",
                                                  "amount": 71}, USER)
    with pytest.raises(Exception, match="more than was paid"):
        await S.write_record(app, "refunds", {"invoice": inv["id"], "amount": 101, "refunded_on": "2027-01-08"}, USER)
    refund = await S.write_record(app, "refunds", {"invoice": inv["id"], "credit_note": note["id"], "amount": 30,
                                                   "refunded_on": "2027-01-08", "method": "Bank transfer"}, USER)
    done = await S.get_record(app, "invoices", inv["id"])
    assert _d(done["balance"]) == 0 and _d(done["refunded"]) == 30
    # Changing a refund gives its own old amount back first: 30 → 70 fits what was paid (100).
    await S.write_record(app, "refunds", {"amount": 70}, USER, record_id=refund["id"])
    with pytest.raises(Exception, match="more than was paid"):
        await S.write_record(app, "refunds", {"amount": 101}, USER, record_id=refund["id"])


@pytest.mark.asyncio
async def test_credit_notes_made_at_once_cant_both_pass(env):
    import asyncio

    S, org, _ = env
    app = await _app(S, org, "invoicing")
    inv = await _paid_invoice(S, app, paid=0)
    tries = [S.write_record(app, "credit_notes", {"number": f"CN-{i}", "invoice": inv["id"], "issued_on": "2027-01-07",
                                                 "amount": 60, "status": "Issued"}, USER) for i in range(2)]
    results = await asyncio.gather(*tries, return_exceptions=True)
    assert sum(not isinstance(r, Exception) for r in results) == 1
    assert _d((await S.get_record(app, "invoices", inv["id"]))["credited"]) == 60


@pytest.mark.asyncio
async def test_the_books_post_an_issued_credit_note_and_a_refund_in_balance(env, monkeypatch):
    from src.modules.apps import automations, packages

    monkeypatch.setattr(automations, "kick", lambda app_id: None)  # the test runs dispatch itself, in order

    S, org, _ = env
    app = await _app(S, org, "accounting")
    await packages.set_up(app, USER)  # its postings, as creating it from the gallery does
    inv = await _paid_invoice(S, app, total=100, paid=0)
    await S.write_record(app, "credit_notes", {"number": "CN-1", "invoice": inv["id"], "issued_on": "2027-01-07",
                                              "amount": 40, "status": "Issued"}, USER)
    await S.write_record(app, "payments", {"invoice": inv["id"], "amount": 60, "paid_on": "2027-01-08"}, USER)
    await S.write_record(app, "refunds", {"invoice": inv["id"], "amount": 10, "refunded_on": "2027-01-09"}, USER)
    for _ in range(4):  # the postings run after each write, as the worker does
        await automations.dispatch(str(app.id))
    ledger = (await S.list_records(app, "ledger", limit=200))["records"]
    for source in ("Credit note", "Refund"):
        lines = [r for r in ledger if r["source"] == source]
        assert lines, source
        assert sum(_d(r["debit"] or 0) for r in lines) == sum(_d(r["credit"] or 0) for r in lines)
    assert _d((await S.get_record(app, "invoices", inv["id"]))["balance"]) == 10  # 100 − 40 credited − 60 paid + 10 back


@pytest.mark.asyncio
async def test_an_invoicing_app_from_before_credit_notes_is_upgraded(env):
    from src.modules.apps import upgrade
    from src.modules.apps.spec import TEMPLATES

    S, org, engine = env
    old = copy.deepcopy(TEMPLATES["invoicing"])
    old["entities"] = [e for e in old["entities"] if e["name"] not in ("credit_notes", "refunds")]
    inv_e = next(e for e in old["entities"] if e["name"] == "invoices")
    inv_e["fields"] = [f for f in inv_e["fields"] if f["name"] not in ("credited", "refunded", "creditable", "refundable")]
    next(f for f in inv_e["fields"] if f["name"] == "balance")["formula"] = "total - paid"
    inv_e["collect"].pop("refund", None)
    made = await S.create_app(organization_id=org, project_id=None, user_id=USER, spec=old)
    async with engine.begin() as conn:
        await conn.execute(sa.text("UPDATE app_definitions SET template = 'invoicing' WHERE id = :i"), {"i": made["id"]})
    app = await S.load(made["id"], org)
    inv = await _paid_invoice(S, app, paid=40)
    assert upgrade.available(app)
    await upgrade.apply(made["id"], org, USER, app.version)
    app = await S.load(made["id"], org)
    assert not upgrade.available(app)
    await S.write_record(app, "credit_notes", {"number": "CN-1", "invoice": inv["id"], "issued_on": "2027-01-07",
                                              "amount": 10, "status": "Issued"}, USER)
    assert _d((await S.get_record(app, "invoices", inv["id"]))["balance"]) == 50  # 100 − 10 − 40


@pytest.mark.asyncio
async def test_a_providers_refunds_are_recorded_once_and_part_refunds_keep_it_paid(env, monkeypatch):
    import hashlib
    import hmac
    import time

    from src.modules.apps import pay_providers as PP
    from src.modules.apps import payments as P
    from src.modules.apps.pay_providers import stripe as stripe_mod

    S, org, engine = env
    monkeypatch.setattr(P, "async_session", __import__("src.db.session", fromlist=["x"]).async_session)
    from src.modules.apps import work  # bound the pooled maker at import: use this test's engine (its own loop)
    monkeypatch.setattr(work, "async_session", __import__("src.db.session", fromlist=["x"]).async_session)
    app = await _app(S, org, "invoicing")
    acct = await P.save_account(org, USER, "stripe", "Stripe", {}, {"secret_key": "sk_test_1", "webhook_secret": "whsec_t"})

    async def fake_link(creds, settings, **kw):
        return PP.Link(url="https://checkout.stripe.test/x", provider_ref=f"cs_{kw['request_id'][:8]}")

    monkeypatch.setattr(stripe_mod.PROVIDER, "create_link", fake_link)

    def signed(raw):
        at = int(time.time())
        return {"stripe-signature": f"t={at},v1=" + hmac.new(b"whsec_t", f"{at}.".encode() + raw, hashlib.sha256).hexdigest()}

    try:
        inv = await _paid_invoice(S, app, paid=0)
        link = await P.create_request(app, "invoices", inv["id"], USER)
        paid = json.dumps({"type": "checkout.session.completed", "data": {"object": {
            "id": link["provider_ref"], "payment_status": "paid", "amount_total": 10000, "currency": "usd",
            "client_reference_id": link["id"], "payment_intent": "pi_7"}}}).encode()
        await P.webhook(acct["id"], paid, signed(paid))

        def refund(total):
            return json.dumps({"type": "charge.refunded", "data": {"object": {
                "id": "ch_7", "payment_intent": "pi_7", "amount_refunded": total, "currency": "usd",
                "refunded": total >= 10000, "metadata": {"request_id": link["id"]}}}}).encode()

        part = refund(2500)
        await P.webhook(acct["id"], part, signed(part))
        await P.webhook(acct["id"], part, signed(part))  # retried: once
        lines = (await S.list_records(app, "refunds"))["records"]
        assert [_d(r["amount"]) for r in lines] == [25]
        assert (await P.for_record(app, "invoices", inv["id"]))[0]["status"] == "paid"
        full = refund(10000)
        await P.webhook(acct["id"], full, signed(full))
        lines = (await S.list_records(app, "refunds"))["records"]
        assert sorted(_d(r["amount"]) for r in lines) == [25, 75]
        assert (await P.for_record(app, "invoices", inv["id"]))[0]["status"] == "refunded"
        assert _d((await S.get_record(app, "invoices", inv["id"]))["balance"]) == 100  # owed again
    finally:
        async with engine.begin() as conn:
            await conn.execute(sa.text("DELETE FROM app_pay_requests WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
            await conn.execute(sa.text("DELETE FROM app_pay_accounts WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
