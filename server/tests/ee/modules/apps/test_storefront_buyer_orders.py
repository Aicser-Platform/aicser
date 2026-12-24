"""Storefront buyer identity, My orders and delivery-fee honesty (/api/apps/public-shop/{code}).

- The session token is accepted from X-Shop-Session or ``?token=`` (the app host's /api proxy drops the header, which
  made every GET /orders a 401 while guest orders, sent without a token, went through).
- A guest checkout's token lists exactly the orders that checkout placed, with live status and the charged total.
- A delivery fee of 0 is the field's default, so it is reported as "to_confirm", never as free delivery.
"""

from __future__ import annotations

import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from src.modules.apps import logistics as L
from src.modules.apps import records as R
from src.modules.apps import shop as SH
from src.modules.apps import shop_orders as O
from src.modules.apps import storefront as SF
from src.modules.apps import storefront_router as SR

CODE = "k5yoyu99"
APP = SimpleNamespace(id="app-1", name="Aiser Test Store", organization_id=None, created_by="owner-1", spec={"entities": []})


def _order(**over):
    base = {"id": "o1", "number": "ORD-1", "ordered_on": "2026-12-22", "status": "Accepted", "paid": "Not paid",
            "fulfilment": "Delivery", "total": 10.0, "shipping_fee": 0, "discount_amount": 0, "tax_amount": 0,
            "lines": [{"product_id": "p1", "name": "Iced coffee", "quantity": 4, "price": 2.5, "amount": 10.0}]}
    return {**base, **over}


@pytest.fixture
def client():
    api = FastAPI()
    api.include_router(SR.storefront_router)
    with patch.object(SR, "_rate_check", lambda *a, **k: None), \
         patch.object(SR, "_load_shop", AsyncMock(return_value=APP)):
        yield TestClient(api)


# ── Session token transport ──────────────────────────────────────────────────────────────────────

def test_session_token_from_header_or_query():
    assert SR._session_token("h.tok", "q.tok") == "h.tok"
    assert SR._session_token(None, "q.tok") == "q.tok"
    assert SR._session_token("  ", " q.tok ") == "q.tok"
    assert SR._session_token(None, None) is None


def test_my_orders_accepts_token_query_when_header_is_dropped(client):
    tok = SR.sign_session(CODE, "cust-guest")
    orders = AsyncMock(return_value=[_order()])
    with patch.object(SF, "customer_orders", orders), \
         patch.object(SH, "merchant", AsyncMock(return_value={"delivers": True})):
        r = client.get(f"/public-shop/{CODE}/orders", params={"token": tok})
        assert r.status_code == 200, r.text
        assert [o["number"] for o in r.json()["orders"]] == ["ORD-1"]
        assert orders.await_args.args[1] == "cust-guest"
        assert orders.await_args.kwargs["limit"] == SR.MY_ORDERS_LIMIT

        # Header still works; no token at all and a bad token are both 401 (shown as an error, not "No orders yet").
        assert client.get(f"/public-shop/{CODE}/orders", headers={"X-Shop-Session": tok}).status_code == 200
        assert client.get(f"/public-shop/{CODE}/orders").status_code == 401
        assert client.get(f"/public-shop/{CODE}/orders", params={"token": "abc.def"}).status_code == 401
        # A token for another shop is refused.
        other = SR.sign_session("zz99yy88", "cust-guest")
        assert client.get(f"/public-shop/{CODE}/orders", params={"token": other}).status_code == 401


def test_every_session_route_takes_the_token_query():
    import inspect

    for fn in (SR.storefront_sync_cart, SR.storefront_list_addresses, SR.storefront_save_address,
               SR.storefront_place_order, SR.storefront_cancel_order, SR.storefront_my_orders,
               SR.storefront_order_receipt):
        assert "token" in inspect.signature(fn).parameters, fn.__name__


# ── Guest checkout → My orders ───────────────────────────────────────────────────────────────────

def test_guest_order_token_lists_that_customers_orders_with_live_status(client):
    profile = {"delivers": True, "delivery_fee": 0, "currency": "USD"}
    placed = {"id": "o1", "number": "ORD-1", "status": "New", "paid": "Not paid", "lines": _order()["lines"]}
    with patch.object(SH, "merchant", AsyncMock(return_value=profile)), \
         patch.object(SR, "_upsert_customer", AsyncMock(return_value={"id": "cust-guest"})), \
         patch.object(O, "lookup_products", AsyncMock(return_value=[])), \
         patch.object(O, "price_lines", MagicMock(return_value={"lines": placed["lines"], "total": 10.0, "problems": []})), \
         patch.object(O, "place", AsyncMock(return_value=placed)), \
         patch.object(R, "write_record", AsyncMock(return_value={})), \
         patch.object(L, "save_customer_address", AsyncMock(return_value=[])), \
         patch.object(SR, "_has_online_payments", AsyncMock(return_value=False)), \
         patch("src.modules.apps.commerce_automation.clear_cart_snapshot", MagicMock()):
        r = client.post(f"/public-shop/{CODE}/orders", json={
            "lines": [{"product_id": "p1", "quantity": 4}], "fulfilment": "Delivery", "customer_name": "Dara",
            "address_obj": {"line1": "St 123", "phone": "012345678"},
        })
        assert r.status_code == 201, r.text
        body = r.json()
        tok = body["session_token"]
        data = SR.verify_session(tok, CODE)
        assert data["u"] == "cust-guest"
        # Guest tokens are the only way back to these orders: they last GUEST_SESSION_DAYS, not a week.
        assert data["x"] > time.time() + (SR.GUEST_SESSION_DAYS - 1) * 86400
        assert body["order"]["shipping_fee_status"] == "to_confirm"

    # The owner accepted it: the buyer's list shows the live status and payment state.
    with patch.object(SF, "customer_orders", AsyncMock(return_value=[_order(status="Accepted")])), \
         patch.object(SH, "merchant", AsyncMock(return_value=profile)):
        listed = client.get(f"/public-shop/{CODE}/orders", params={"token": tok}).json()["orders"]
    assert listed[0]["status"] == "Accepted"
    assert listed[0]["paid"] == "Not paid"
    assert listed[0]["shipping_fee_status"] == "to_confirm"


def test_my_orders_total_matches_checkout_with_exclusive_tax(client):
    tok = SR.sign_session(CODE, "c1")
    o = _order(total=100.0, discount_amount=10.0, tax_amount=9.0, shipping_fee=2.0)
    for inclusive, want in ((False, 101.0), (True, 92.0)):
        with patch.object(SF, "customer_orders", AsyncMock(return_value=[o])), \
             patch.object(SH, "merchant", AsyncMock(return_value={"tax_inclusive": inclusive})):
            got = client.get(f"/public-shop/{CODE}/orders", params={"token": tok}).json()["orders"][0]
        assert got["total"] == want
        assert got["shipping_fee_status"] == "charged"


def test_place_order_with_refused_token_is_401(client):
    with patch.object(SH, "merchant", AsyncMock(return_value={})):
        r = client.post(f"/public-shop/{CODE}/orders", params={"token": "abc.def"},
                        json={"lines": [{"product_id": "p1", "quantity": 1}], "fulfilment": "Pickup"})
    assert r.status_code == 401


# ── Delivery fee honesty ─────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("profile, subtotal, fulfilment, fee, status", [
    ({"delivers": True, "delivery_fee": 0}, 10, "Delivery", 0.0, "to_confirm"),
    ({"delivers": True}, 10, "Delivery", 0.0, "to_confirm"),
    ({"delivers": True, "delivery_fee": 1.5}, 10, "Delivery", 1.5, "charged"),
    ({"delivers": True, "delivery_fee": 1.5, "free_delivery_over": 20}, 25, "Delivery", 0.0, "free"),
    ({"delivers": True, "delivery_fee": 0, "free_delivery_over": 20}, 25, "Delivery", 0.0, "free"),
    ({"delivers": True, "delivery_fee": 0, "free_delivery_over": 20}, 5, "Delivery", 0.0, "to_confirm"),
    ({"delivers": False, "delivery_fee": 3}, 10, "Delivery", 0.0, "none"),
    ({"delivers": True, "delivery_fee": 3}, 10, "Pickup", 0.0, "none"),
])
def test_quote_shipping_fee_status(profile, subtotal, fulfilment, fee, status):
    q = L.quote_shipping(profile, subtotal, fulfilment)
    assert q["shipping_fee"] == fee
    assert q["fee_status"] == status


def test_quote_reports_fee_status_and_pickup_when_shop_does_not_deliver(client):
    with patch.object(SH, "merchant", AsyncMock(return_value={"delivers": False, "delivery_fee": 0})), \
         patch.object(O, "lookup_products", AsyncMock(return_value=[])), \
         patch.object(O, "price_lines", MagicMock(return_value={"lines": [], "total": 10.0, "problems": []})), \
         patch.object(L, "evaluate_promo", AsyncMock(return_value={"discount": 0.0, "code": None, "valid": False, "reason": None})), \
         patch.object(SH, "today", MagicMock(return_value=None)):
        q = client.post(f"/public-shop/{CODE}/quote", json={"lines": [{"product_id": "p1"}], "fulfilment": "Delivery"}).json()
    assert q["fulfilment"] == "Pickup"
    assert q["shipping_fee_status"] == "none"
    assert q["grand_total"] == 10.0


@pytest.mark.parametrize("fee, delivers, want", [(0, True, "to_confirm"), (None, True, "to_confirm"), (2, True, "charged"),
                                                (0, False, None)])
def test_order_fee_status_for_my_orders(fee, delivers, want):
    # delivers=False stands for a pickup order here.
    order = {"fulfilment": "Delivery" if delivers else "Pickup"}
    got = SR._order_fee_status(order, {"free_delivery_over": None}, 10.0, float(fee or 0))
    assert got == (want or "none")
    assert SR._order_fee_status({"fulfilment": "Delivery"}, {"free_delivery_over": 5}, 10.0, 0.0) == "free"


def test_verify_session_still_rejects_bad_tokens():
    with pytest.raises(HTTPException):
        SR.verify_session("", CODE)
