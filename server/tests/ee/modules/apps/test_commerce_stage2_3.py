"""Unit tests for Stage 2 (Logistics, Shipping, Promos, Refunds, Cart Recovery) and Stage 3 (Marketplace & Payouts)."""

from __future__ import annotations

import hashlib
import hmac
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from src.modules.apps import (
    commerce_automation as CA,
    commerce_spine,
    logistics as L,
    marketplace as M,
    marketplace_router as MR,
    records as R,
    shop as SH,
    shop_orders as O,
    storefront_router as SR,
)
from src.modules.apps.records import AppError
from src.modules.apps.spec import TEMPLATES, parse


def test_shipping_quote_and_free_threshold():
    profile = {"delivers": True, "delivery_fee": 2.5, "free_delivery_over": 20.0, "delivery_eta": "30-45 min"}
    pickup = L.quote_shipping(profile, 10.0, "Pickup")
    assert pickup["shipping_fee"] == 0.0 and pickup["fulfilment"] == "Pickup"

    under = L.quote_shipping(profile, 14.0, "Delivery")
    assert under["shipping_fee"] == 2.5
    assert under["amount_to_free"] == 6.0
    assert under["eta"] == "30-45 min"

    over = L.quote_shipping(profile, 20.0, "Delivery")
    assert over["shipping_fee"] == 0.0
    assert over["amount_to_free"] == 0.0


def test_structured_address_normalization_and_bounds():
    addr = L.normalize_address({
        "label": "Office",
        "line1": "123 Norodom Blvd",
        "landmark": "Near Independence Monument",
        "phone": "+85512345678",
        "lat": 11.556374,
        "lng": 104.928209,
    })
    assert addr["formatted"] == "123 Norodom Blvd (Near Independence Monument)"
    assert addr["lat"] == 11.556374 and addr["lng"] == 104.928209

    # Out-of-bounds GPS is safely ignored
    bad_gps = L.normalize_address({"line1": "St 271", "lat": 999, "lng": -999})
    assert bad_gps["lat"] is None and bad_gps["lng"] is None

    with pytest.raises(AppError):
        L.normalize_address({"line1": "   "})


@pytest.mark.asyncio
async def test_promo_evaluation_rules():
    app = SimpleNamespace(spec=TEMPLATES["shop"])
    promo_pct = {"id": "pr-1", "code": "SAVE20", "kind": "Percent", "value": 20, "min_order": 10,
                 "max_uses": 5, "used_count": 2, "expires_on": "2027-01-01", "active": True}
    with patch.object(R, "list_records", AsyncMock(return_value={"records": [promo_pct]})):
        ok = await L.evaluate_promo(app, "save20", 50.0, today=date(2026, 12, 13))
        assert ok["valid"] is True and ok["discount"] == 10.0

        too_small = await L.evaluate_promo(app, "SAVE20", 5.0, today=date(2026, 12, 13))
        assert too_small["valid"] is False and "Minimum order" in (too_small["reason"] or "")

        expired = await L.evaluate_promo(app, "SAVE20", 50.0, today=date(2027, 2, 1))
        assert expired["valid"] is False and "expired" in (expired["reason"] or "").lower()


def test_courier_webhook_hmac_verification():
    secret = "courier-secret-123"
    body = b'{"tracking_code":"TRK-1","status":"Delivered"}'
    sig = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    L.verify_courier_signature(secret, body, f"sha256={sig}")
    with pytest.raises(AppError):
        L.verify_courier_signature(secret, body, "sha256=deadbeef")


@pytest.mark.asyncio
async def test_buyer_cancel_auto_cancels_new_unpaid_and_escalates_paid():
    app = SimpleNamespace(id="app-1", created_by="owner-1")
    new_order = {"id": "o1", "number": "261213-1", "customer": "c1", "status": "New", "paid": "Not paid", "total": 10.0}
    with patch.object(O, "get", AsyncMock(return_value=new_order)), \
         patch.object(O, "set_status", AsyncMock()) as set_st, \
         patch.object(R, "write_record", AsyncMock()):
        res = await L.request_cancel_or_refund(app, "o1", "c1", reason="Ordered wrong size")
        assert res["action"] == "cancelled"
        set_st.assert_awaited_once()

    paid_order = {"id": "o2", "number": "261213-2", "customer": "c1", "status": "Delivered", "paid": "Paid",
                  "total": 25.0, "refund_status": "None"}
    with patch.object(O, "get", AsyncMock(return_value=paid_order)), \
         patch.object(R, "write_record", AsyncMock()) as wr, \
         patch("src.shared.deliver.telegram_to_user", AsyncMock()):
        res2 = await L.request_cancel_or_refund(app, "o2", "c1", reason="Item damaged")
        assert res2["action"] == "refund_requested"
        wr.assert_awaited_once()


@pytest.mark.asyncio
async def test_commerce_spine_refund_reversing_journal():
    shop_app = SimpleNamespace(id="shop-1", organization_id="org-1")
    books_app = SimpleNamespace(id="books-1", template="accounting", spec={}, schema_name=None)
    accounts = [{"code": "1000", "name": "Cash"}, {"code": "4000", "name": "Sales Revenue"}]
    order = {"id": "o1", "number": "261213-1", "paid": "Paid", "lines": []}
    post_mock = AsyncMock(return_value={"posted": True})

    with patch.object(commerce_spine, "_companion", AsyncMock(side_effect=[None, books_app])), \
         patch.object(commerce_spine, "_ledger_has_ref", AsyncMock(return_value=False)), \
         patch.object(R, "list_records", AsyncMock(return_value={"records": accounts})), \
         patch("src.modules.apps.books.post_journal", post_mock):
        res = await commerce_spine.on_order_refunded(shop_app, order, "2026-12-13", "user-1", amount=15.0, restock=True)

    assert res["accounting"] is True
    lines = post_mock.call_args[0][3]
    assert sum((l.get("debit") or Decimal(0) for l in lines), Decimal(0)) == Decimal("15.0")
    assert sum((l.get("credit") or Decimal(0) for l in lines), Decimal(0)) == Decimal("15.0")


@pytest.mark.asyncio
async def test_abandoned_cart_sends_single_reminder():
    store: dict[str, str] = {}
    fake_cache = SimpleNamespace(
        get=lambda k: store.get(k),
        set=lambda k, v, ttl=None: store.__setitem__(k, v),
        delete=lambda k: store.pop(k, None),
    )
    app = SimpleNamespace(id="app-1", name="Demo Shop")
    fake_tg = MagicMock()
    with patch("src.core.cache.cache", fake_cache), \
         patch.dict("sys.modules", {"telegram": fake_tg, "telegram.ext": fake_tg.ext}), \
         patch.object(SH, "merchant", AsyncMock(return_value={"trading_name": "Demo Shop", "currency": "USD"})), \
         patch("src.core.config.settings", SimpleNamespace(FRONTEND_URL="https://app.aicser.com")), \
         patch("src.shared.deliver.telegram_to_chat", AsyncMock(return_value=True)) as send_mock:
        CA.save_cart_snapshot("app-1", "c1", telegram_id="777", code="abc12345",
                              items=[{"name": "Latte", "quantity": 2}], total=9.0, now=1_000_000)
        # Too recent: no reminder yet
        r0 = await CA.send_abandoned_cart_reminders(app, min_age_seconds=3600, now=1_000_500)
        assert r0["sent"] == 0
        # Past threshold: sends once
        r1 = await CA.send_abandoned_cart_reminders(app, min_age_seconds=3600, now=1_004_000)
        assert r1["sent"] == 1
        # Repeated run: already reminded, never spams
        r2 = await CA.send_abandoned_cart_reminders(app, min_age_seconds=3600, now=1_008_000)
        assert r2["sent"] == 0
        assert send_mock.await_count == 1


def test_marketplace_split_math_and_tool_policies():
    split = M.compute_split(99.99, 5.0)
    assert split["platform_fee"] == 5.0
    assert split["vendor_net"] == 94.99
    assert round(split["platform_fee"] + split["vendor_net"], 2) == 99.99

    # Commission capped at 50%
    capped = M.compute_split(100.0, 80.0)
    assert capped["commission_pct"] == 50.0 and capped["platform_fee"] == 50.0

    # Verify all storefront + marketplace routes are decided in apps/tool_policy.py
    from src.core.route_ids import base_operation_id
    from src.modules.apps.tool_policy import ROUTES

    all_routes = list(SR.storefront_router.routes) + list(MR.marketplace_router.routes)
    assert len(all_routes) == 20  # public storefront logo and category picture, the market quote and the market Telegram sign-in
    for r in all_routes:
        rid = base_operation_id(r)
        assert rid in ROUTES, f"{rid} missing from apps/tool_policy.py"

    # Verify additive Stage 2/3 fields parse cleanly on shop template
    s = parse(dict(TEMPLATES["shop"]))
    assert s.entity("promos") is not None
    assert "delivery_fee" in {f.name for f in s.entity("merchant").fields}
    assert "tracking_status" in {f.name for f in s.entity("orders").fields}
    assert "saved_addresses" in {f.name for f in s.entity("customers").fields}


def test_order_receipt_json_and_html():
    from src.modules.apps import receipts

    app = SimpleNamespace(id="app-1", name="Demo Shop")
    order = {
        "id": "ord-1",
        "number": "261213-7",
        "ordered_on": "2026-12-13",
        "paid": "Paid",
        "payment_ref": "KHQR-9988",
        "fulfilment": "Delivery",
        "shipping_fee": 2.0,
        "discount_amount": 1.0,
        "promo_code": "WELCOME",
        "tax_amount": 1.82,
        "lines": [{"name": "Iced Latte", "quantity": 2, "price": 10.5, "amount": 21.0}],
    }
    profile = {"trading_name": "Aicser Cafe", "currency": "USD", "tax_rate": 10, "tax_inclusive": True, "district": "Daun Penh"}
    rct = receipts.build_order_receipt(app, order, profile, customer={"name": "Dara"}, seller_tax_id="K001-123")
    assert rct["receipt_number"] == "RCT-261213-7"
    assert rct["total"] == 22.0  # 21.0 - 1.0 + 2.0 (tax inclusive)
    assert rct["tax_amount"] == 1.82
    html_out = receipts.render_receipt_html(rct)
    assert "RCT-261213-7" in html_out and "K001-123" in html_out and "PAID" in html_out


@pytest.mark.asyncio
async def test_agent_kill_switch_and_guardrails():
    from src.modules.agent import policy as agent_policy

    g = agent_policy.clean_guardrails({"paused": True, "max_daily_spend_usd": 50, "max_external_msgs_per_hour": 25})
    assert g == {"paused": True, "max_daily_spend_usd": 50.0, "max_external_msgs_per_hour": 25}

    with patch.object(agent_policy, "get_policy", AsyncMock(return_value={"trust": {"guardrails": {"paused": True}}})):
        ok, reason = await agent_policy.check_agent_guardrails("org-1")
        assert ok is False and "paused" in (reason or "").lower()

    with patch.object(agent_policy, "get_policy", AsyncMock(return_value={"trust": {"guardrails": {"paused": False, "max_external_msgs_per_hour": 50}}})):
        ok2, reason2 = await agent_policy.check_agent_guardrails("org-1")
        assert ok2 is True and reason2 is None


def test_shop_capture_routes_in_tool_policy():
    from src.modules.apps.tool_policy import ROUTES

    assert "apps.shop_barcode_lookup" in ROUTES
    assert "apps.shop_quick_product" in ROUTES
