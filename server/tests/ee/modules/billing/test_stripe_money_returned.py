"""Refunds and lost card disputes are recorded once, as negative payments naming the payment they return."""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from ee.modules.billing.stripe.stripe_webhook_handler import StripeWebhookHandler


def _db(duplicate=False):
    db = MagicMock()
    result = MagicMock()
    result.first.return_value = ("id",) if duplicate else None
    db.execute = AsyncMock(return_value=result)
    db.commit = AsyncMock()
    return db


ORIGINAL = SimpleNamespace(id="ph-1", organization_id="org-1", currency="USD", payment_method="card",
                           provider_metadata={"kind": None}, paid_at=datetime(2027, 1, 5, tzinfo=timezone.utc))
CHARGE = SimpleNamespace(id="ch_1", payment_intent="pi_1", invoice="in_1",
                         refunds=SimpleNamespace(data=[SimpleNamespace(id="re_1", amount=1800, currency="usd",
                                                                       status="succeeded", created=1767225600,
                                                                       reason="requested_by_customer")]))


@pytest.mark.asyncio
async def test_a_refund_is_a_negative_payment_naming_what_it_returns():
    db = _db()
    h = StripeWebhookHandler(db)
    with patch.object(h, "_original", AsyncMock(return_value=ORIGINAL)):
        out = await h.handle_charge_refunded(CHARGE)
    row = db.add.call_args.args[0]
    assert out["refunds"][0]["amount"] == -18.0
    assert row.amount == -18.0 and row.provider_invoice_id == "refund:re_1"
    assert row.provider_metadata["kind"] == "refund" and row.provider_metadata["of_payment"] == "ph-1"
    assert row.provider_metadata["original_paid_at"].startswith("2027-01-05")


@pytest.mark.asyncio
async def test_a_replayed_refund_changes_nothing_and_an_unknown_payment_is_skipped():
    db = _db(duplicate=True)
    h = StripeWebhookHandler(db)
    assert (await h.handle_charge_refunded(CHARGE))["refunds"][0]["duplicate"]
    db.add.assert_not_called()
    db = _db()
    h = StripeWebhookHandler(db)
    with patch.object(h, "_original", AsyncMock(return_value=None)):
        assert (await h.handle_charge_refunded(CHARGE))["refunds"][0]["skipped"]
    db.add.assert_not_called()


@pytest.mark.asyncio
async def test_a_dispute_takes_the_money_back_and_a_won_one_returns_it():
    dispute = SimpleNamespace(id="dp_1", amount=1800, currency="usd", charge=CHARGE, created=1767225600,
                              reason="fraudulent", status="won")
    db = _db()
    h = StripeWebhookHandler(db)
    with patch.object(h, "_original", AsyncMock(return_value=ORIGINAL)):
        assert (await h.handle_dispute_created(dispute))["amount"] == -18.0
        assert (await h.handle_dispute_closed(dispute))["amount"] == 18.0
        lost = SimpleNamespace(**{**dispute.__dict__, "status": "lost"})
        assert (await h.handle_dispute_closed(lost)) == {"dispute": "dp_1", "status": "lost"}
