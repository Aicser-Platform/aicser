"""Market bot (@AicserMarketBot): real marketplace calls, the verified shops list, store links beating a waiting
profile step, honest copy, and the buyer hearing when the shop moves their order."""

from __future__ import annotations

import ast
import inspect
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from src.modules.apps import marketplace as MK
from src.modules.apps import shop_notify as N
from src.modules.apps import shop_orders as O
from src.modules.telegram import market_bot as MB
from src.modules.telegram import storefront_chat as SF


# ── Every module attribute the bot uses exists ─────────────────────────────────────────────────

def _used_attrs(module, alias: str) -> set:
    tree = ast.parse(inspect.getsource(module))
    return {n.attr for n in ast.walk(tree)
            if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id == alias}


@pytest.mark.parametrize("alias,target", [("MK", MK), ("SF", SF), ("O", O)])
def test_every_module_attribute_market_bot_uses_exists(alias, target):
    used = _used_attrs(MB, alias)
    assert used, f"market_bot no longer uses {alias}; update this test"
    missing = sorted(a for a in used if not hasattr(target, a))
    assert missing == [], f"market_bot calls {alias}.{missing} which {target.__name__} doesn't define"


# ── Shops list ───────────────────────────────────────────────────────────────────────────────

def _update(text: str = "", *, callback: str = ""):
    msg = MagicMock()
    msg.text = text
    msg.reply_text = AsyncMock()
    user = SimpleNamespace(id=42, first_name="Dara", last_name=None, username="dara", language_code="en")
    cq = None
    if callback:
        cq = MagicMock()
        cq.data = callback
        cq.message = msg
        cq.answer = AsyncMock()
        cq.edit_message_text = AsyncMock()
    return SimpleNamespace(effective_message=msg, message=None if callback else msg, effective_user=user,
                           effective_chat=SimpleNamespace(id=42), callback_query=cq, update_id=None)


def _context():
    return SimpleNamespace(user_data={}, args=[], bot=MagicMock(), bot_data={})


@pytest.mark.asyncio
async def test_shops_lists_verified_shops_with_storefront_and_chat_buttons(monkeypatch):
    monkeypatch.setattr(MK, "shop_directory", AsyncMock(return_value=[
        {"code": "k5yoyu99", "name": "Aiser Test Store", "products": 12, "delivers": True, "delivery_eta": "same day"},
        {"code": "pick0001", "name": "Pickup Cafe", "products": 1, "delivers": False},
    ]))
    monkeypatch.setattr("src.modules.apps.commerce_layers.frontend_base", lambda: "https://stagging.aicserstore.com")
    upd = _update("/shops")
    await MB._send_verified_shops(upd, _context())

    text = upd.effective_message.reply_text.await_args.args[0]
    markup = upd.effective_message.reply_text.await_args.kwargs["reply_markup"]
    assert "Aiser Test Store · 12 products · Delivers (same day)" in text
    assert "Pickup Cafe · 1 product · Pickup only" in text
    first = markup.inline_keyboard[0]
    assert first[0].web_app.url == "https://stagging.aicserstore.com/tg/s/k5yoyu99"
    assert first[1].callback_data == "mk:enter:k5yoyu99"
    assert "soon" not in text


@pytest.mark.asyncio
async def test_shops_empty_says_so_plainly(monkeypatch):
    monkeypatch.setattr(MK, "shop_directory", AsyncMock(return_value=[]))
    upd = _update("/shops")
    await MB._send_verified_shops(upd, _context())
    text = upd.effective_message.reply_text.await_args.args[0]
    assert text.startswith("No verified shops are listed yet.")


@pytest.mark.asyncio
async def test_shop_directory_counts_products_and_hides_internal_fields(monkeypatch):
    app = SimpleNamespace(id="a1")
    monkeypatch.setattr(MK, "list_vendors", AsyncMock(return_value=[
        {"code": "k5yoyu99", "name": "Aiser Test Store", "delivers": True, "delivery_eta": None, "currency": "USD",
         "commission_pct": 5.0, "fx_rate": 4100, "store_path": "/tg/s/k5yoyu99", "_app": app}]))
    monkeypatch.setattr(O, "search_catalogue", AsyncMock(return_value={"items": [{}], "total": 7}))
    out = await MK.shop_directory()
    assert out == [{"code": "k5yoyu99", "name": "Aiser Test Store", "products": 7, "delivers": True,
                    "delivery_eta": None, "currency": "USD", "store_path": "/tg/s/k5yoyu99"}]


@pytest.mark.asyncio
async def test_featured_uses_marketplace_search(monkeypatch):
    search = AsyncMock(return_value={"items": [{"id": "p1", "name": "Matcha", "price": 3, "currency": "USD",
                                                "vendor_code": "k5yoyu99", "vendor_name": "Aiser Test Store"}],
                                     "total": 1})
    monkeypatch.setattr(MK, "search_marketplace_products", search)
    upd = _update("/featured")
    await MB._send_product_cards(upd, _context(), query="", limit=4)
    search.assert_awaited_once_with(query="", limit=4, offset=0)
    assert "Matcha" in upd.effective_message.reply_text.await_args.args[0]


# ── Store links and the waiting email step ────────────────────────────────────────────────────

@pytest.mark.parametrize("text,code", [
    ("https://stagging.aicserstore.com/tg/s/k5yoyu99", "k5yoyu99"),
    ("look at this https://stagging.aicserstore.com/store/k5yoyu99.", "k5yoyu99"),
    ("t.me/AicserMarketBot?start=s_k5yoyu99", "k5yoyu99"),
    ("https://t.me/AicserMarketBot/shop?startapp=k5yoyu99", "k5yoyu99"),
    ("https://t.me/AicserMarketBot/shop?startapp=s_k5yoyu99", "k5yoyu99"),
    ("name@example.com", None),
    ("matcha latte", None),
])
def test_store_code_from_text(text, code):
    assert MB.store_code_from_text(text) == code


@pytest.mark.asyncio
async def test_pasted_store_link_opens_store_even_while_email_is_pending(monkeypatch):
    enter = AsyncMock(return_value=True)
    monkeypatch.setattr(SF, "enter", enter)
    monkeypatch.setattr(MB, "_save_buyer_profile", lambda *a, **k: {})
    ctx = _context()
    MB._set_pending(ctx, "email")
    upd = _update("https://stagging.aicserstore.com/tg/s/k5yoyu99")
    await MB._handle_text(upd, ctx)

    enter.assert_awaited_once()
    assert enter.await_args.args[2] == "k5yoyu99"
    assert MB.PENDING_KEY not in ctx.user_data
    replies = [c.args[0] for c in upd.effective_message.reply_text.await_args_list]
    assert not any("email" in r.lower() for r in replies)


@pytest.mark.asyncio
async def test_expired_email_step_lets_the_message_through(monkeypatch):
    monkeypatch.setattr(MB, "_save_buyer_profile", lambda *a, **k: {})
    cards = AsyncMock()
    monkeypatch.setattr(MB, "_send_product_cards", cards)
    monkeypatch.setattr(MB, "_concierge_reply", AsyncMock(return_value=False))
    ctx = _context()
    ctx.user_data[MB.PENDING_KEY] = {"step": "email", "at": time.time() - MB.PENDING_TTL - 1}
    upd = _update("matcha")
    await MB._handle_text(upd, ctx)
    cards.assert_awaited_once()
    assert MB.PENDING_KEY not in ctx.user_data


@pytest.mark.asyncio
async def test_invalid_email_offers_cancel_and_cancel_clears(monkeypatch):
    monkeypatch.setattr(MB, "_save_buyer_profile", lambda *a, **k: {})
    ctx = _context()
    MB._set_pending(ctx, "email")
    upd = _update("not an email")
    await MB._handle_text(upd, ctx)
    kb = upd.effective_message.reply_text.await_args.kwargs["reply_markup"]
    assert kb.inline_keyboard[0][0].callback_data == "mk:cancel"

    await MB._cancel_command(_update("/cancel"), ctx)
    assert MB.PENDING_KEY not in ctx.user_data


# ── Honest, bilingual copy ────────────────────────────────────────────────────────────────────

def test_copy_has_same_keys_in_english_and_khmer():
    assert set(MB._COPY["en"]) == set(MB._COPY["km"])


@pytest.mark.parametrize("phrase", ["Every listed shop is verified", "Cash on Delivery", "COD", "delivery ETAs",
                                    "Instant order confirmation", "launching here soon", "Instant receipt"])
def test_copy_makes_no_unbacked_claims(phrase):
    assert all(phrase.lower() not in v.lower() for lang in MB._COPY.values() for v in lang.values())


# ── The buyer hears when their order moves ────────────────────────────────────────────────────

def _orders_app(monkeypatch, *, channel="Telegram", telegram_id="777", start="New"):
    state = {"status": start, "paid": "Not paid"}
    app = SimpleNamespace(id="app-1", name="Aiser Test Store", organization_id="org-1", created_by="owner", spec={})

    async def fake_get(_app, oid, actor=None):
        return {"id": oid, "number": "A-0001", "status": state["status"], "paid": state["paid"], "channel": channel,
                "customer": "c1", "fulfilment": "Delivery", "lines": [], "total": 10.0}

    async def fake_write(_app, entity, fields, *_a, **_k):
        if entity == "orders":
            state.update({k: v for k, v in fields.items() if k in ("status", "paid")})
        return {"id": "x", **fields}

    monkeypatch.setattr(O, "get", fake_get)
    monkeypatch.setattr(O.R, "write_record", fake_write)
    monkeypatch.setattr(O.R, "get_record", AsyncMock(return_value={"id": "c1", "telegram_id": telegram_id}))
    monkeypatch.setattr(O.R, "list_records", AsyncMock(return_value={"records": []}))
    monkeypatch.setattr(O, "emit", AsyncMock())
    monkeypatch.setattr(O, "link_code", AsyncMock(return_value="k5yoyu99"))
    monkeypatch.setattr(O, "_buyer_lang", lambda _tg: "en")
    monkeypatch.setattr("src.modules.apps.shop.merchant", AsyncMock(return_value={"trading_name": "Aiser Test Store"}))
    monkeypatch.setattr("src.modules.apps.commerce_layers.frontend_base", lambda: "https://stagging.aicserstore.com")
    sent = AsyncMock(return_value=101)
    monkeypatch.setattr("src.shared.deliver.telegram_to_chat", sent)
    seen: set = set()

    def reserve(key, _value, _ttl):
        if key in seen:
            return False
        seen.add(key)
        return True

    monkeypatch.setattr("src.shared.middleware.idempotency.STORE.reserve", reserve)
    return app, sent


@pytest.mark.asyncio
async def test_status_change_tells_telegram_buyer_once_via_market_bot(monkeypatch):
    app, sent = _orders_app(monkeypatch)
    await O.set_status(app, "o1", "Accepted")
    assert sent.await_count == 1
    args, kwargs = sent.await_args
    assert args[0] == "777"
    assert "A-0001" in args[1] and "accepted" in args[1]
    assert kwargs["market"] is True
    button = args[2]["inline_keyboard"][0][0]
    assert button["web_app"]["url"] == "https://stagging.aicserstore.com/tg/s/k5yoyu99?tab=orders"

    await O.set_status(app, "o1", "Accepted")  # unchanged: nothing
    assert sent.await_count == 1
    await O.set_status(app, "o1", "Ready")
    assert sent.await_count == 2
    assert "ready and on its way" in sent.await_args.args[1]


@pytest.mark.asyncio
async def test_paid_tells_buyer_once(monkeypatch):
    app, sent = _orders_app(monkeypatch, start="Accepted")
    await O.mark_paid(app, "o1", payment_ref="REF1")
    assert sent.await_count == 1
    assert "paid" in sent.await_args.args[1]
    await O.mark_paid(app, "o1", payment_ref="REF1")  # already paid: returns early, no second message
    assert sent.await_count == 1


@pytest.mark.asyncio
async def test_falls_back_to_aicser_bot_when_market_bot_cannot_reach(monkeypatch):
    app, sent = _orders_app(monkeypatch)
    sent.side_effect = [None, 55]
    await O.set_status(app, "o1", "Accepted")
    assert [c.kwargs.get("market", False) for c in sent.await_args_list] == [True, False]


@pytest.mark.asyncio
@pytest.mark.parametrize("channel,tg", [("Walk-in", "777"), ("Telegram", None)])
async def test_no_notice_for_non_telegram_orders(monkeypatch, channel, tg):
    app, sent = _orders_app(monkeypatch, channel=channel, telegram_id=tg)
    await O.set_status(app, "o1", "Accepted")
    sent.assert_not_awaited()


@pytest.mark.asyncio
async def test_tell_customer_leaves_telegram_buyers_to_set_status(monkeypatch):
    monkeypatch.setattr("src.modules.apps.records.get_record", AsyncMock(return_value={"id": "c1", "telegram_id": "777"}))
    tell = AsyncMock()
    monkeypatch.setattr(N, "tell", tell)
    app = SimpleNamespace(id="a", name="S", organization_id="o")
    await N.tell_customer(app, {"customer": "c1", "channel": "Telegram", "number": "A-1"}, "Accepted")
    tell.assert_not_awaited()
    await N.tell_customer(app, {"customer": "c1", "channel": "WhatsApp", "number": "A-1"}, "Accepted")
    tell.assert_awaited_once()
