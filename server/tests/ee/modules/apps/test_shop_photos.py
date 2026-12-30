"""Product photos on Telegram: with a shop's answers, Market search results and order summaries."""

from __future__ import annotations

import io
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from PIL import Image

from src.modules.apps import marketplace as MK
from src.modules.apps import records as R
from src.modules.apps import shop as SH
from src.modules.apps import shop_desk
from src.modules.apps import shop_orders as O
from src.modules.apps import storefront as SF
from src.modules.telegram import market_bot as MB
from src.modules.telegram import shop_photos as P
from src.modules.telegram import storefront_chat as C

APP = SimpleNamespace(id="a1", name="Dara Shop", organization_id="o1", created_by="u1")


def _png(size=(3000, 1500)) -> bytes:
    out = io.BytesIO()
    Image.new("RGBA", size, (0, 0, 0, 0)).save(out, "PNG")
    return out.getvalue()


def _message():
    m = MagicMock()
    m.reply_text, m.reply_photo, m.reply_media_group = (
        AsyncMock(),
        AsyncMock(),
        AsyncMock(),
    )
    return m


@pytest.fixture
def stored(monkeypatch):
    """Products p1 and p2 have a photo, p3 has none."""

    async def record(_app, _entity, pid, *_a, **_k):
        return {"id": pid, "photo": [{"id": pid}] if pid != "p3" else None}

    async def open_file(_app, file_id, *_a):
        return {"id": file_id, "name": "p.png", "data": _png()}

    monkeypatch.setattr(R, "get_record", record)
    monkeypatch.setattr(R, "open_file", open_file)


@pytest.mark.asyncio
async def test_photos_are_small_jpegs_each_product_once_and_missing_ones_left_out(
    stored,
):
    got = await P.load(
        [
            (APP, "p1", "Coke"),
            (APP, "p3", "Rice"),
            (APP, "p1", "Coke again"),
            (APP, "p2", "Tea"),
        ]
    )
    assert [caption for _, caption in got] == ["Coke", "Tea"]
    im = Image.open(io.BytesIO(got[0][0]))
    assert im.format == "JPEG" and im.size == (1280, 640)
    assert im.getpixel((0, 0)) == (255, 255, 255)  # see-through became white


@pytest.mark.asyncio
async def test_one_photo_carries_the_text_and_buttons():
    m = _message()
    await P.reply(m, "Coke 500", [(b"x", "Coke")], "BUTTONS")
    assert m.reply_photo.await_args.kwargs == {
        "photo": b"x",
        "caption": "Coke 500",
        "reply_markup": "BUTTONS",
    }
    m.reply_text.assert_not_awaited()


@pytest.mark.asyncio
async def test_several_photos_go_as_an_album_then_the_text_with_buttons():
    m = _message()
    await P.reply(m, "Your order", [(b"x", "Coke"), (b"y", "Tea")], "BUTTONS")
    assert [x.caption for x in m.reply_media_group.await_args.kwargs["media"]] == [
        "Coke",
        "Tea",
    ]
    m.reply_text.assert_awaited_once_with("Your order", reply_markup="BUTTONS")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "photos", [[], [(b"x", "Coke")], [(b"x", "Coke"), (b"y", "Tea")]]
)
async def test_the_text_and_buttons_go_without_photos_or_when_telegram_refuses_them(
    photos,
):
    m = _message()
    m.reply_photo.side_effect = m.reply_media_group.side_effect = RuntimeError(
        "refused"
    )
    await P.reply(m, "Your order", photos, "BUTTONS")
    m.reply_text.assert_awaited_once_with("Your order", reply_markup="BUTTONS")


@pytest.mark.asyncio
async def test_a_text_too_long_for_a_caption_follows_the_photo():
    m = _message()
    await P.reply(m, "x" * 1025, [(b"x", "Coke")], "BUTTONS")
    assert m.reply_photo.await_args.kwargs["caption"] == "Coke"
    assert m.reply_text.await_args.kwargs["reply_markup"] == "BUTTONS"


def test_only_products_the_catalogue_holds_are_shown():
    catalog = [{"id": "p1", "name": "Coke"}, {"id": "p2", "name": "Tea"}]
    assert [
        p["id"] for p in SF.shown(catalog, ["tea", "Gold bar", "Tea", None, "Coke"])
    ] == ["p2", "p1"]
    assert SF.shown(catalog, None) == [] and SF.shown(catalog, "Coke") == []


# ── In a shop's chat ─────────────────────────────────────────────────────────────────────────

COKE = {"id": "p1", "name": "Coke", "price": 500, "has_photo": True}
TEA = {"id": "p2", "name": "Tea", "price": 700, "has_photo": True}


@pytest.fixture
def chat(monkeypatch, stored):
    monkeypatch.setattr(C, "admitted", AsyncMock(return_value=True))
    monkeypatch.setattr(C, "_mini_app_url", lambda _c: None)
    monkeypatch.setattr(shop_desk, "history", AsyncMock(return_value=[]))
    monkeypatch.setattr(shop_desk, "said", AsyncMock())
    monkeypatch.setattr(SH, "merchant", AsyncMock(return_value={"currency": "KHR"}))
    monkeypatch.setattr(O, "decide", AsyncMock(return_value="allow"))

    async def say(**out):
        monkeypatch.setattr(
            SF,
            "turn",
            AsyncMock(
                return_value={
                    "reply": "",
                    "draft": None,
                    "pay": None,
                    "ask_owner": False,
                    "products": [],
                    **out,
                }
            ),
        )
        m = _message()
        upd = SimpleNamespace(
            message=m, effective_message=m, effective_chat=SimpleNamespace(id=42)
        )
        ctx = SimpleNamespace(
            user_data={}, bot_data={}, bot=MagicMock(send_chat_action=AsyncMock())
        )
        await C.on_text(upd, ctx, {"app": APP, "customer": {"id": "c1"}}, "hi")
        return m

    return say


@pytest.mark.asyncio
async def test_an_answer_about_a_product_comes_with_its_photo(chat):
    m = await chat(reply="Yes, Coke is 500.", products=[COKE])
    assert m.reply_photo.await_args.kwargs["caption"] == "🛍 Yes, Coke is 500."
    m.reply_text.assert_not_awaited()


@pytest.mark.asyncio
async def test_an_order_summary_comes_with_the_photos_of_its_items_once(chat):
    draft = {
        "lines": [
            {"product_id": "p1", "name": "Coke", "quantity": 2, "amount": 1000},
            {"product_id": "p2", "name": "Tea", "quantity": 1, "amount": 700},
        ],
        "total": 1700,
        "fulfilment": "Pickup",
    }
    m = await chat(reply="Here it is.", draft=draft, products=[COKE, TEA])
    m.reply_media_group.assert_awaited_once()
    assert [x.caption for x in m.reply_media_group.await_args.kwargs["media"]] == [
        "2 × Coke",
        "1 × Tea",
    ]
    text, buttons = (
        m.reply_text.await_args.args[0],
        m.reply_text.await_args.kwargs["reply_markup"],
    )
    assert "2 × Coke" in text and "1 × Tea" in text and "Total: 1,700 KHR" in text
    assert buttons.inline_keyboard[0][0].callback_data == "sf:ok"


# ── In the Market ────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def market(monkeypatch, stored):
    items = [
        {**p, "currency": "KHR", "vendor_code": "k5", "vendor_name": "Dara Shop"}
        for p in (COKE, TEA)
    ]
    monkeypatch.setattr(
        MK,
        "search_marketplace_products",
        AsyncMock(return_value={"items": items, "total": 2}),
    )
    monkeypatch.setattr(O, "app_for_code", AsyncMock(return_value=APP))
    m = _message()
    cq = MagicMock(edit_message_text=AsyncMock())
    upd = SimpleNamespace(
        effective_message=m,
        effective_chat=SimpleNamespace(id=42),
        callback_query=cq,
        effective_user=SimpleNamespace(id=42, language_code="en"),
    )
    return (
        upd,
        SimpleNamespace(user_data={}, bot=MagicMock(send_chat_action=AsyncMock())),
        m,
        cq,
    )


@pytest.mark.asyncio
async def test_market_search_results_come_with_photos(market):
    upd, ctx, m, _cq = market
    await MB._send_product_cards(upd, ctx, query="drink")
    assert len(m.reply_media_group.await_args.kwargs["media"]) == 2
    assert "Coke" in m.reply_text.await_args.args[0]


@pytest.mark.asyncio
async def test_turning_a_page_edits_the_list_and_sends_no_album(market):
    upd, ctx, m, cq = market
    await MB._send_product_cards(upd, ctx, edit=True)
    cq.edit_message_text.assert_awaited_once()
    m.reply_media_group.assert_not_awaited()


@pytest.fixture
def concierge(market, monkeypatch):
    from src.modules.ai.services.litellm_service import LiteLLMService
    from src.shared import abuse

    monkeypatch.setattr(abuse, "allow", lambda *_a: True)

    async def ask(reply):
        said = json.dumps(
            {
                "reply": reply,
                "recommended_vendor_codes": ["k5"],
                "recommended_ids": ["p2", "made-up"],
            }
        )
        monkeypatch.setattr(
            LiteLLMService,
            "generate_completion",
            AsyncMock(return_value={"content": said}),
        )
        upd, ctx, m, _cq = market
        return await MB._concierge_reply(upd, ctx, "what is good for the evening?"), m

    return ask


@pytest.mark.asyncio
async def test_a_recommendation_shows_only_products_the_market_holds(concierge):
    answered, m = await concierge("Try the tea.")
    assert answered
    assert m.reply_photo.await_args.kwargs["caption"] == "🛍️ Try the tea."


@pytest.mark.asyncio
async def test_a_recommendation_with_a_made_up_price_is_not_sent(concierge):
    answered, m = await concierge("Try the tea, only 123 today.")
    assert not answered
    m.reply_photo.assert_not_awaited()
    m.reply_text.assert_not_awaited()


@pytest.mark.asyncio
async def test_a_flood_of_questions_spends_no_ai(concierge, monkeypatch):
    from src.shared import abuse

    monkeypatch.setattr(abuse, "allow", lambda *_a: False)
    answered, _m = await concierge("Try the tea.")
    assert not answered
