"""Aicser Market buying across shops: every available product is listed (photo or not), the cart splits into one
order per shop with each shop's own delivery/pickup, and a Telegram buyer's id comes only from initData the server
verified, so each shop's status notices reach them."""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from urllib.parse import urlencode

import pytest

from src.modules.apps import marketplace as M
from src.modules.apps import marketplace_router as MR
from src.modules.apps import shop as SH
from src.modules.apps import shop_money as money
from src.modules.apps import shop_orders as O
from src.modules.apps import storefront_router as SR

BOT_TOKEN = "123456:TEST-market-bot-token"


def _init_data(user_id: int, token: str = BOT_TOKEN, auth_date: int | None = None) -> str:
    fields = {"auth_date": str(auth_date or int(time.time())), "query_id": "AAE",
              "user": json.dumps({"id": user_id, "first_name": "Dara", "username": "dara"}, separators=(",", ":"))}
    check = "\n".join(f"{k}={fields[k]}" for k in sorted(fields))
    secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    fields["hash"] = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    return urlencode(fields)


def _vendor(code: str, name: str) -> dict:
    return {"code": code, "app_id": f"app-{code}", "organization_id": "org", "name": name, "verified": True,
            "currency": "USD", "delivers": True, "delivery_fee": 0.0, "delivery_fee_status": "to_confirm",
            "free_delivery_over": None, "delivery_eta": None, "commission_pct": 5.0, "second_currency": None,
            "fx_rate": None, "has_qr": True, "qr_scheme": "KHQR", "logo_url": None, "bot_url": None,
            "store_path": f"/tg/s/{code}", "_app": SimpleNamespace(id=f"app-{code}", name=name)}


# ── Listing ──────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_photo_less_products_are_listed_after_the_ones_with_photos():
    items = [
        {"id": "p1", "name": "Bottled Water", "price": 0.5, "has_photo": True, "in_stock": None, "category": "Drinks"},
        {"id": "p2", "name": "Apple Juice", "price": 1.2, "has_photo": False, "in_stock": None, "category": "Drinks"},
        {"id": "p3", "name": "Bread", "price": 1.0, "has_photo": False, "in_stock": None, "category": "Bakery"},
        {"id": "p4", "name": "Cake", "price": 3.0, "has_photo": False, "video_url": None, "in_stock": None},
    ]
    with patch.object(M, "list_vendors", AsyncMock(return_value=[_vendor("shop1234", "Aiser Test Store")])), \
         patch.object(O, "search_catalogue", AsyncMock(return_value={"items": items, "total": 4, "categories": []})), \
         patch.object(SR, "_has_online_payments", AsyncMock(return_value=False)):
        res = await M.search_marketplace_products()

    assert res["total"] == 4
    assert [i["id"] for i in res["items"]][0] == "p1"  # the photo product ranks first
    assert {i["id"] for i in res["items"]} == {"p1", "p2", "p3", "p4"}
    no_photo = next(i for i in res["items"] if i["id"] == "p2")
    assert no_photo["photo_url"] is None and no_photo["vendor_code"] == "shop1234"
    assert res["category_images"] == {"Drinks": "/api/apps/public-shop/shop1234/products/p1/photo"}
    vendor = res["vendors"][0]
    assert vendor["products"] == 4 and vendor["has_qr"] is True and vendor["online_payments"] is False
    assert "app_id" not in vendor and "organization_id" not in vendor and "commission_pct" not in vendor


def test_newest_sort_puts_recently_added_first():
    items = [{"name": "Old", "created_at": "2026-01-01T00:00:00"}, {"name": "New", "created_at": "2026-12-01T00:00:00"}]
    M.sort_items(items, "", "newest")
    assert [i["name"] for i in items] == ["New", "Old"]


# ── Per-shop split ───────────────────────────────────────────────────────────────────────────────

def _shop_app(code: str) -> SimpleNamespace:
    return SimpleNamespace(id=f"app-{code}", name=code, organization_id="org", created_by="owner", spec={})


@pytest.mark.asyncio
async def test_cart_splits_into_one_order_per_shop_each_with_its_own_fulfilment():
    apps = {"aaaa1111": _shop_app("aaaa1111"), "bbbb2222": _shop_app("bbbb2222")}
    profiles = {
        "app-aaaa1111": {"trading_name": "Delivers Co", "marketplace_listed": True, "marketplace_status": "Verified",
                         "currency": "USD", "delivers": True, "delivery_fee": 1.5},
        "app-bbbb2222": {"trading_name": "Pickup Only", "marketplace_listed": True, "marketplace_status": "Verified",
                         "currency": "USD", "delivers": False},
    }
    catalogs = {
        "app-aaaa1111": [{"id": "a1", "name": "Water", "price": 0.5, "in_stock": None, "left": None}],
        "app-bbbb2222": [{"id": "b1", "name": "Bread", "price": 2.0, "in_stock": None, "left": None}],
    }

    async def merchant(app, _actor):
        return profiles[app.id]

    async def lookup(app, _names, _ids):
        return catalogs[app.id]

    lines = [
        {"vendor_code": "aaaa1111", "product_id": "a1", "quantity": 2},
        {"vendor_code": "bbbb2222", "product_id": "b1", "quantity": 1},
    ]
    with patch.object(O, "app_for_code", AsyncMock(side_effect=lambda c: apps[c])), \
         patch.object(SH, "upgrade", AsyncMock(side_effect=lambda a: a)), \
         patch.object(SH, "merchant", merchant), \
         patch.object(O, "lookup_products", lookup), \
         patch.object(money, "rate_for", AsyncMock(return_value=1.0)):
        prepared = await M.prepare(lines, "Pickup", {"aaaa1111": "Delivery", "bbbb2222": "Delivery"})

    assert prepared["problems"] == []
    shops = {s["vendor_code"]: s for s in prepared["shops"]}
    assert set(shops) == {"aaaa1111", "bbbb2222"}
    assert shops["aaaa1111"]["fulfilment"] == "Delivery" and shops["aaaa1111"]["shipping_fee_status"] == "charged"
    assert shops["aaaa1111"]["total_pay"] == 2.5  # 2 × 0.50 + 1.50 delivery
    # A shop that doesn't deliver stays pickup whatever was asked, and says so.
    assert shops["bbbb2222"]["fulfilment"] == "Pickup" and shops["bbbb2222"]["shipping_fee_status"] == "none"
    assert len(prepared["_orders"]) == 2
    assert all(len(o["lines"]) == 1 for o in prepared["_orders"])


# ── Verified Telegram buyer ──────────────────────────────────────────────────────────────────────

def _prepared_two_shops() -> dict:
    def shop(code: str, fulfilment: str) -> dict:
        return {"app": _shop_app(code), "profile": {"qr_image": [{"id": "f"}], "qr_scheme": "KHQR"},
                "vendor_code": code, "vendor_name": code.upper(), "lines": [{"product_id": "x", "name": "X", "quantity": 1,
                                                                            "price": 1.0, "amount": 1.0}],
                "fulfilment": fulfilment, "book_currency": "USD", "pay_currency": "USD", "fx_rate": 1.0,
                "subtotal_book": 1.0, "subtotal_pay": 1.0, "shipping_book": 0.0, "shipping_pay": 0.0,
                "total_book": 1.0, "total_pay": 1.0, "shipping_fee_status": "none" if fulfilment == "Pickup" else "to_confirm"}
    orders = [shop("aaaa1111", "Pickup"), shop("bbbb2222", "Pickup")]
    return {"shops": [], "by_currency": [{"currency": "USD", "total": 2.0}], "problems": [], "_orders": orders}


async def _checkout(init_data: str | None):
    upserts: list = []

    async def upsert(app, **kw):
        upserts.append(kw)
        return {"id": f"cust-{app.id}", "name": kw.get("name")}

    n = {"i": 0}

    async def place(app, **kw):
        n["i"] += 1
        return {"id": f"ord-{n['i']}", "number": f"261223-{n['i']}", "status": "New", "paid": "Not paid", "lines": kw["lines"]}

    body = MR.MarketplaceCheckoutIn(lines=[{"vendor_code": "aaaa1111", "product_id": "x"}], fulfilment="Pickup",
                                    customer_name="Dara", customer_phone="012345678", init_data=init_data)
    request = SimpleNamespace(headers={}, client=SimpleNamespace(host="1.2.3.4"))
    with patch.dict("os.environ", {"TELEGRAM_MARKET_BOT_TOKEN": BOT_TOKEN}), \
         patch.object(M, "prepare", AsyncMock(return_value=_prepared_two_shops())), \
         patch.object(SR, "_upsert_customer", upsert), \
         patch.object(SR, "_has_online_payments", AsyncMock(return_value=False)), \
         patch.object(SR, "_session_key", lambda: b"k" * 32), \
         patch.object(O, "place", place), \
         patch.object(O, "link_url", lambda code: f"https://t.me/AicserMarketBot?start=s_{code}"), \
         patch.object(M, "record_vendor_payout", AsyncMock(return_value={"status": "skipped"})), \
         patch("src.modules.apps.records.write_record", AsyncMock()), \
         patch("src.modules.apps.shop_notify.tell_owner_new", AsyncMock()) as owner, \
         patch("src.shared.deliver.telegram_to_chat", AsyncMock(return_value=True)) as buyer, \
         patch("src.shared.abuse.allow", lambda *a, **k: True):
        res = await MR.marketplace_checkout(body, request)
    return res, upserts, owner, buyer


@pytest.mark.asyncio
async def test_verified_init_data_puts_telegram_id_on_every_shops_customer():
    res, upserts, owner, buyer = await _checkout(_init_data(777001))

    assert res["telegram_verified"] is True
    assert [u["telegram_id"] for u in upserts] == ["777001", "777001"]
    assert [o["vendor_code"] for o in res["orders"]] == ["aaaa1111", "bbbb2222"]
    with patch.object(SR, "_session_key", lambda: b"k" * 32):
        for o in res["orders"]:
            sess = SR.verify_session(o["session_token"], o["vendor_code"])
            assert sess["tg"] == "777001" and sess["u"] == f"cust-app-{o['vendor_code']}"
    # Payment the way each shop's own storefront shows it.
    assert res["orders"][0]["qr_url"] == "/api/apps/public-shop/aaaa1111/qr" and res["orders"][0]["has_qr"] is True
    assert owner.await_count == 2
    buyer.assert_awaited_once()
    assert buyer.await_args.args[0] == "777001"


@pytest.mark.asyncio
async def test_forged_init_data_never_attaches_a_telegram_id():
    forged = _init_data(777001, token="999:someone-elses-bot")
    res, upserts, _owner, buyer = await _checkout(forged)

    assert res["telegram_verified"] is False
    assert all(u["telegram_id"] is None for u in upserts)
    buyer.assert_not_awaited()
    with patch.object(SR, "_session_key", lambda: b"k" * 32):
        assert "tg" not in SR.verify_session(res["orders"][0]["session_token"], "aaaa1111")


@pytest.mark.asyncio
async def test_market_session_returns_tokens_only_for_shops_the_buyer_bought_from():
    vendors = [_vendor("aaaa1111", "A"), _vendor("bbbb2222", "B")]

    async def list_records(app, entity, conditions=None, limit=None):
        assert entity == "customers" and conditions[0]["value"] == "777001"
        return {"records": [{"id": "cust-a", "name": "Dara", "phone": "012"}] if app.id == "app-aaaa1111" else []}

    body = MR.MarketplaceSessionIn(init_data=_init_data(777001))
    request = SimpleNamespace(headers={}, client=SimpleNamespace(host="1.2.3.4"))
    with patch.dict("os.environ", {"TELEGRAM_MARKET_BOT_TOKEN": BOT_TOKEN}), \
         patch.object(M, "list_vendors", AsyncMock(return_value=vendors)), \
         patch("src.modules.apps.records.list_records", list_records), \
         patch.object(SR, "_session_key", lambda: b"k" * 32), \
         patch("src.shared.abuse.allow", lambda *a, **k: True):
        res = await MR.marketplace_session(body, request)
        assert [s["vendor_code"] for s in res["sessions"]] == ["aaaa1111"]
        assert SR.verify_session(res["sessions"][0]["session_token"], "aaaa1111")["u"] == "cust-a"
    assert res["telegram_id"] == "777001" and res["customer"]["phone"] == "012"


@pytest.mark.asyncio
async def test_existing_customer_found_by_phone_gets_the_verified_telegram_id():
    app = SimpleNamespace(created_by="owner")
    writes: list = []

    async def list_records(_app, _entity, conditions=None, limit=None):
        return {"records": [{"id": "c1", "name": "Dara", "phone": "012"}] if conditions[0]["field"] == "phone" else []}

    async def write_record(_app, _entity, patch_, _who, record_id=None, via=None):
        writes.append(patch_)
        return {"id": record_id, **patch_}

    with patch("src.modules.apps.records.list_records", list_records), \
         patch("src.modules.apps.records.write_record", write_record):
        got = await SR._upsert_customer(app, name="Dara", phone="012", telegram_id="777001")
    assert writes and writes[0]["telegram_id"] == "777001"
    assert got["id"] == "c1"
