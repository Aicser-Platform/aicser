"""Forward messages to the bot, then /summary."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(
    not is_ee_enabled(), reason="Telegram is enterprise-only (AISER_EDITION=enterprise)"
)

NOON = datetime(2026, 12, 24, 12, 0, tzinfo=timezone.utc)


@pytest.fixture
def bot(monkeypatch):
    from src.modules.ai.services import litellm_service
    from src.modules.pricing import usage_tracker
    from src.modules.telegram import forwarded as F
    from src.modules.telegram import handlers, shop_chat, storefront_chat

    from src.shared import abuse

    monkeypatch.setattr(F, "_redis", lambda: None)
    monkeypatch.setattr(abuse, "_redis", lambda: None)
    F._local.clear()
    abuse._local.clear()
    user = SimpleNamespace(id="u1", telegram_status="active")
    st = SimpleNamespace(
        F=F,
        user=user,
        llm=AsyncMock(return_value={"success": True, "content": "Dara will pay."}),
        check=AsyncMock(return_value=(True, 0, 10, "")),
        track=AsyncMock(return_value=(True, "")),
        message=AsyncMock(),
        media=AsyncMock(),
        shop=AsyncMock(return_value=None),
        session=AsyncMock(return_value=None),
        allowed=AsyncMock(return_value=True),
    )
    monkeypatch.setattr(
        F, "get_user_by_chat_id", AsyncMock(side_effect=lambda _c: st.user)
    )
    monkeypatch.setattr(F, "get_user_org_id", AsyncMock(return_value="org1"))
    monkeypatch.setattr(F, "_allowed", st.allowed)
    monkeypatch.setattr(litellm_service.LiteLLMService, "__init__", lambda self: None)
    monkeypatch.setattr(
        litellm_service.LiteLLMService,
        "generate_completion",
        lambda self, **kw: st.llm(**kw),
    )
    monkeypatch.setattr(usage_tracker, "check_ai_credit_limit", st.check)
    monkeypatch.setattr(usage_tracker, "track_ai_credits", st.track)
    monkeypatch.setattr(handlers, "handle_message", st.message)
    monkeypatch.setattr(handlers, "handle_media", st.media)
    monkeypatch.setattr(shop_chat, "shop_for", st.shop)
    monkeypatch.setattr(storefront_chat, "session", st.session)
    return st


def _update(text=None, who="Dara", minute=0, mid=1, **extra):
    fields = dict.fromkeys(
        (
            "caption",
            "photo",
            "voice",
            "audio",
            "video",
            "video_note",
            "document",
            "sticker",
            "location",
            "contact",
            "poll",
        )
    )
    origin = SimpleNamespace(
        sender_user=SimpleNamespace(full_name=who),
        date=NOON + timedelta(minutes=minute),
    )
    msg = SimpleNamespace(
        **{
            **fields,
            "text": text,
            "chat_id": 5,
            "message_id": mid,
            "forward_origin": origin,
            "reply_text": AsyncMock(),
            **extra,
        }
    )
    return SimpleNamespace(
        message=msg, effective_message=msg, effective_chat=SimpleNamespace(id=5)
    )


CTX = SimpleNamespace(bot=None, user_data={})


def _said(update):
    return " ".join(c.args[0] for c in update.message.reply_text.await_args_list)


@pytest.mark.asyncio
async def test_forwards_are_collected_quietly_then_summarized_once_and_deleted(bot):
    first, second = _update("I'll pay Friday", minute=5, mid=1), _update(
        "When can you pay?", "Sok", 0, 2
    )
    await bot.F.on_forward(first, CTX)
    await bot.F.on_forward(second, CTX)
    assert "/summary" in _said(first) and not second.message.reply_text.await_count
    bot.message.assert_not_awaited()  # never answered one by one
    assert "pay Friday" not in str(bot.F._local)  # encrypted while it waits

    ask = _update()
    await bot.F.summary_command(ask, CTX)
    sent = bot.llm.await_args.kwargs
    assert sent["prompt"].index("Sok: When can you pay?") < sent["prompt"].index(
        "Dara: I'll pay Friday"
    )
    assert sent["protected_terms"] == ["Dara", "Sok"]
    assert "Summary of 2 messages" in _said(ask) and "Dara will pay." in _said(ask)
    assert bot.track.await_count == 1 and bot.F._count(5) == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "answer",
    [
        {"success": False, "content": "help text"},
        {"success": True, "content": ""},
        RuntimeError("quoted conversation"),
    ],
)
async def test_a_failed_summary_keeps_the_messages_and_costs_nothing(
    bot, answer, caplog
):
    await bot.F.on_forward(_update("hello"), CTX)
    bot.llm.side_effect = [answer]
    ask = _update()
    await bot.F.summary_command(ask, CTX)
    assert "try /summary again" in _said(ask) and "help text" not in _said(ask)
    assert bot.F._count(5) == 1 and not bot.track.await_count
    assert "quoted conversation" not in caplog.text
    bot.llm.side_effect = None
    again = _update()
    await bot.F.summary_command(again, CTX)  # not locked out
    assert "Dara will pay." in _said(again)


@pytest.mark.asyncio
async def test_no_credits_no_summary(bot):
    await bot.F.on_forward(_update("hello"), CTX)
    bot.check.return_value = (False, 10, 10, "")
    ask = _update()
    await bot.F.summary_command(ask, CTX)
    assert (
        "no AI credits" in _said(ask)
        and not bot.llm.await_count
        and bot.F._count(5) == 1
    )


@pytest.mark.asyncio
async def test_messages_forwarded_during_the_summary_wait_for_the_next(bot):
    await bot.F.on_forward(_update("one"), CTX)

    async def slow(**_kw):
        await bot.F.on_forward(_update("two", mid=2), CTX)
        return {"success": True, "content": "ok"}

    bot.llm.side_effect = slow
    await bot.F.summary_command(_update(), CTX)
    assert [e["text"] for e in bot.F._read(5)] == ["two"]


@pytest.mark.asyncio
async def test_shop_chats_and_unlinked_people_work_as_before(bot):
    bot.shop.return_value = ("app", "actor", None)
    await bot.F.on_forward(
        _update(photo=["p"]), CTX
    )  # the owner forwards a supplier's bill
    assert bot.media.await_count == 1
    bot.session.return_value = {"app": 1}
    await bot.F.on_forward(_update("2 iced lattes"), CTX)  # a shop's customer
    bot.session.return_value, bot.user = None, None
    await bot.F.on_forward(_update("hi"), CTX)
    assert bot.message.await_count == 2 and bot.F._count(5) == 0


@pytest.mark.asyncio
async def test_photos_are_named_the_limit_is_said_once_and_discard_deletes(
    bot, monkeypatch
):
    monkeypatch.setattr(bot.F, "MAX_MESSAGES", 1)
    await bot.F.on_forward(_update(photo=["p"], caption="the bill"), CTX)
    assert bot.F._read(5)[0]["text"] == "[photo] the bill"
    over = [_update("x", mid=2), _update("y", mid=3)]
    for u in over:
        await bot.F.on_forward(u, CTX)
    assert (
        "weren't added" in _said(over[0])
        and not _said(over[1])
        and bot.F._count(5) == 1
    )
    tap = _update()
    tap.callback_query = SimpleNamespace(data=bot.F.DISCARD, answer=AsyncMock())
    await bot.F.on_button(tap, CTX)
    assert bot.F._count(5) == 0


def test_a_long_chat_keeps_its_newest_messages(bot, monkeypatch):
    monkeypatch.setattr(bot.F, "MAX_CHARS", 80)
    entries = [{"who": "A", "at": i, "id": i, "text": f"message {i}"} for i in range(9)]
    text, used = bot.F.transcript(entries)
    assert 0 < used < 9 and "message 8" in text and "message 0" not in text


def test_hidden_people_and_channels_have_names(bot):
    assert (
        bot.F.sender_name(SimpleNamespace(sender_user_name="Hidden  Person"))
        == "Hidden Person"
    )
    assert (
        bot.F.sender_name(SimpleNamespace(chat=SimpleNamespace(title="News"))) == "News"
    )


def test_telegrams_own_forwarded_updates_are_recognised(bot):
    from telegram import Update
    from telegram.ext import filters

    def update(**extra):
        return Update.de_json(
            {
                "update_id": 1,
                "message": {
                    "message_id": 7,
                    "date": 1766577600,
                    "chat": {"id": 5, "type": "private", "first_name": "Me"},
                    "from": {"id": 5, "is_bot": False, "first_name": "Me"},
                    "text": "/start",
                    **extra,
                },
            },
            None,
        )

    origin = {
        "type": "user",
        "date": 1766570000,
        "sender_user": {
            "id": 9,
            "is_bot": False,
            "first_name": "Dara",
            "last_name": "Kim",
        },
    }
    wanted = filters.ChatType.PRIVATE & filters.FORWARDED
    forwarded = update(forward_origin=origin)
    assert wanted.check_update(forwarded) and not wanted.check_update(update())
    assert bot.F.sender_name(forwarded.message.forward_origin) == "Dara Kim"
    assert forwarded.message.forward_origin.date.timestamp() == 1766570000
    assert bot.F.content(forwarded.message) == "/start"


def test_redis_keeps_order_expires_and_drops_only_what_was_summarized(bot, monkeypatch):
    fakeredis = pytest.importorskip("fakeredis")
    r = fakeredis.FakeRedis(decode_responses=True)
    monkeypatch.setattr(bot.F, "_redis", lambda: r)
    assert [bot.F._add(5, {"text": t}) for t in "abc"] == [1, 2, 3]
    assert 0 < r.ttl(bot.F._key(5)) <= bot.F.KEEP_SECONDS
    bot.F._drop(5, 2)
    assert [e["text"] for e in bot.F._read(5)] == ["c"] and bot.F._count(5) == 1
    bot.F._drop(5)
    assert bot.F._count(5) == 0
