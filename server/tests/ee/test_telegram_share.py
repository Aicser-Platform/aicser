"""A group's recap or task list: checked privately, edited, warned about, and only then sent to that group."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from urllib.parse import unquote
from unittest.mock import AsyncMock

import pytest
from telegram.error import BadRequest, Forbidden

from tests.ee.test_telegram_tasks import (  # noqa: F401 - world is a fixture
    _answers,
    _english,
    _msg,
    needs_db,
    world,
)

pytest.importorskip("ee.modules.telegram.share")


def test_what_looks_sensitive_is_named():
    from src.modules.telegram.share import found_in

    for body, kinds in {
        "Call Dara on 012 345 678": ["phone"],
        "Pay ABA 001234567": ["phone"],
        "Write to dara@example.com": ["email"],
        "password: hunter2222": ["secret"],
        "Pay $500 on Friday": ["money"],
        "Sok's salary changes": ["private"],
        "ប្រាក់ខែរបស់សុខ": ["private"],
        "Meet at 5 on 2026-12-30, 3 boxes": [],
        '<a href="https://t.me/c/1234567890/15">Send the report</a>': [],
    }.items():
        assert found_in(body) == kinds, body


def test_hiding_keeps_the_rest_the_tags_and_the_links():
    from src.modules.telegram.share import found_in, hide

    link = '<a href="https://t.me/c/1234567890/15">Call 012 345 678 &amp; Sok</a>'
    out = hide(f"<b>Today</b>\n{link}\npassword: hunter2222")
    assert '<a href="https://t.me/c/1234567890/15">Call ' in out
    assert "&amp; Sok</a>" in out and out.startswith("<b>Today</b>")
    assert "012 345" not in out and "hunter" not in out and found_in(out) == []


def test_every_text_is_in_both_languages_with_the_same_blanks():
    import re

    from src.modules.telegram.share import _T

    for km, en in _T.values():
        assert km != en and set(re.findall(r"{\w+}", km)) == set(
            re.findall(r"{\w+}", en)
        )


@pytest.fixture
async def chat(world, monkeypatch):  # noqa: F811
    """Dara's private chat with the bot, and the group they are in."""
    from src.modules.telegram import share as S

    w = world
    await _english(w, datetime.now(timezone.utc))
    w.S, w.out = S, []

    async def send(chat_id, text, **kw):
        assert str(chat_id) == w.tg, "nothing but the shared message may go elsewhere"
        w.out.append(SimpleNamespace(text=text, **kw))
        return SimpleNamespace(message_id=len(w.out), delete=AsyncMock())

    w.bot = SimpleNamespace(
        username="testbot",
        send_message=send,
        send_chat_action=AsyncMock(),
        delete_message=AsyncMock(),
    )
    w.ctx = SimpleNamespace(bot=w.bot, args=[])
    w.person = SimpleNamespace(id=int(w.tg), full_name="Dara <b>", is_bot=False)

    async def tap(data, who=None):
        q = SimpleNamespace(
            data=data,
            answer=AsyncMock(),
            edit_message_text=AsyncMock(),
            edit_message_reply_markup=AsyncMock(),
            message=SimpleNamespace(delete=AsyncMock()),
        )
        who = who or w.person
        await S.on_button(
            SimpleNamespace(
                callback_query=q,
                effective_user=who,
                effective_chat=SimpleNamespace(id=who.id, type="private"),
            ),
            w.ctx,
        )
        return q

    async def write(said, **extra):
        msg = SimpleNamespace(
            text=said,
            text_html=said and said.replace("<", "&lt;"),
            reply_text=AsyncMock(),
            chat=SimpleNamespace(id=int(w.tg)),
            message_id=900,
            **extra,
        )
        assert S.is_answer(msg)
        await S.on_answer(
            SimpleNamespace(
                effective_message=msg,
                effective_user=w.person,
                effective_chat=SimpleNamespace(id=int(w.tg), type="private"),
            ),
            w.ctx,
        )
        return msg

    w.tap, w.write = tap, write
    return w


def _edit_link(shown):
    links = [b.url for r in shown.reply_markup.inline_keyboard for b in r if b.url]
    return unquote(links[0]) if links else None


def _removed(w):
    return {c.args[1] for c in w.bot.delete_message.await_args_list}


def _button(shown, start):
    rows = shown.reply_markup.inline_keyboard
    return next(
        b.callback_data
        for r in rows
        for b in r
        if (b.callback_data or "").startswith(start)
    )


async def _draft(w, text="Close at 5"):
    """/recap in the group."""
    await w.T.keep(w.row, _msg(1, "we close at 5", ago=timedelta(minutes=5)))
    _answers(w, {}, {"decided": [{"message": 1, "text": text}]})
    said = SimpleNamespace(from_user=w.person, sender_chat=None, reply_text=AsyncMock())
    await w.T.on_group_command(w.row, said, "recap", "", w.bot)
    return said


@needs_db
@pytest.mark.asyncio
async def test_a_recap_asked_in_the_group_waits_for_the_person(chat):
    w = chat
    said = await _draft(w)
    assert "privately" in said.reply_text.await_args.args[0]
    assert "Close at 5" not in str(said.reply_text.await_args)
    body, controls = w.out[-2:]
    assert "Close at 5" in body.text and "Sales KH" in controls.text
    w.posted.assert_not_awaited()

    send = _button(controls, "gs:s:")
    done = await w.tap(send)
    where, posted = w.posted.await_args.args
    assert where == w.chat and "Close at 5" in posted
    assert posted.endswith("— Shared by Dara &lt;b&gt;")
    assert "Sent to Sales KH" in done.edit_message_text.await_args.args[0]
    # A second tap, or an old button, sends nothing.
    assert "expired" in (await w.tap(send)).edit_message_text.await_args.args[0]
    assert w.posted.await_count == 1


@needs_db
@pytest.mark.asyncio
async def test_sensitive_details_are_warned_about_and_can_be_hidden(chat):
    w = chat
    await _draft(w, "Call 012 345 678")
    controls = w.out[-1]
    assert "phone or account numbers" in controls.text
    asked = await w.tap(_button(controls, "gs:s:"))
    w.posted.assert_not_awaited()  # Send only asks once more
    again = SimpleNamespace(**asked.edit_message_text.await_args.kwargs)
    assert _button(again, "gs:f:")

    await w.tap(_button(controls, "gs:h:"))
    body, controls = w.out[-2:]
    assert "012 345" not in body.text and "nothing sensitive" in controls.text
    await w.tap(_button(controls, "gs:s:"))
    assert "012 345" not in w.posted.await_args.args[1]
    # The version with the number can no longer be sent.
    await w.tap(_button(again, "gs:f:"))
    assert w.posted.await_count == 1


@needs_db
@pytest.mark.asyncio
async def test_edit_opens_the_text_and_only_the_newest_version_stays(chat):
    w = chat
    await _draft(w)
    first = len(w.out)
    old = _button(w.out[-1], "gs:s:")
    link = _edit_link(w.out[-1])  # one tap: no question in between
    assert link.startswith("https://t.me/testbot?text=")
    text = link.split("?text=")[1]
    assert "Close at 5" in text and "<b>" not in text
    ordinary = SimpleNamespace(
        text="How many sales today?", text_html="", chat=SimpleNamespace(id=int(w.tg))
    )
    assert not w.S.is_answer(ordinary)

    await w.write(text.replace("Close at 5", "Close at 6. Pay $20"))
    body, controls = w.out[-2:]
    assert "Close at 6" in body.text and "amounts of money" in controls.text
    assert _removed(w) == {
        first - 1,
        first,
        900,
    }  # old text, old buttons, their message
    await w.tap(old)
    w.posted.assert_not_awaited()

    second = _edit_link(controls).split("?text=")[1]  # and it can be edited again
    await w.write(second.replace("Close at 6", "Close at 7"))
    assert _removed(w) == {first - 1, first, first + 1, first + 2, 900}
    await w.tap(_button(w.out[-1], "gs:s:").replace("gs:s:", "gs:f:"))
    assert "Close at 7" in w.posted.await_args.args[1]
    assert not w.S.is_answer(
        SimpleNamespace(text=second, text_html="", chat=ordinary.chat)
    )


@needs_db
@pytest.mark.asyncio
async def test_a_new_recap_of_the_group_replaces_the_unsent_one(chat):
    w = chat
    await _draft(w)
    first, old = len(w.out), _button(w.out[-1], "gs:s:")
    _answers(w, {}, {"decided": [{"message": 1, "text": "Close at 5"}]})
    await w.tap(_button(w.out[-1], "gs:g:"))  # another period
    assert {first - 1, first} <= _removed(w)
    await w.tap(old)
    w.posted.assert_not_awaited()


def test_an_edit_is_told_from_a_question():
    from src.modules.telegram.share import alike

    recap = "🌆 Today · Wed 30 Dec\n3 messages\n\n• Fix dashboard\n  for Sok\n• Call Dara about the invoice"
    assert alike(recap, recap.replace("Sok", "Vanna"))
    assert alike(recap, "🌆 Today · Wed 30 Dec\nAll done, thanks everyone")
    assert alike(recap, "• Fix dashboard\n  for Sok")
    for said in ("Fix dashboard", "What did Dara say about the invoice?", "Hi", ""):
        assert not alike(recap, said), said


@needs_db
@pytest.mark.asyncio
async def test_an_edit_written_in_the_article_window(chat):
    w = chat
    await _draft(w)
    heading = w.out[-2].text.split("\n")[0].replace("<b>", "").replace("</b>", "")
    blocks = [
        {"type": "paragraph", "text": heading},
        {"type": "paragraph", "text": ["We close ", {"type": "bold", "text": "at 6"}]},
        {"type": "list", "items": [{"blocks": [{"type": "paragraph", "text": "Tea"}]}]},
    ]
    await w.write(None, api_kwargs={"rich_message": {"blocks": blocks}})
    assert w.out[-2].text.endswith("\nWe close at 6\nTea")


@needs_db
@pytest.mark.asyncio
async def test_a_text_too_long_for_the_link_can_be_copied_and_editing_can_be_left(chat):
    w = chat
    send = w.bot.send_message

    async def no_links(chat_id, text, **kw):
        rows = getattr(kw.get("reply_markup"), "inline_keyboard", [])
        if any(b.url for r in rows for b in r):
            raise BadRequest("URL is too long")
        return await send(chat_id, text, **kw)

    w.bot.send_message = no_links
    await _draft(w)
    controls = w.out[-1]
    await w.tap(_button(controls, "gs:e:"))
    assert "<code>" in w.out[-1].text and "Close at 5" in w.out[-1].text
    await w.tap(_button(w.out[-1], "gs:k:"))
    said = SimpleNamespace(
        text="hi", text_html="hi", chat=SimpleNamespace(id=int(w.tg))
    )
    assert not w.S.is_answer(said)
    await w.tap(_button(controls, "gs:e:"))
    await w.write("Something else entirely")  # after Edit, any text is the new version
    assert w.out[-2].text == "Something else entirely"
    await w.tap(_button(w.out[-1], "gs:s:"))
    assert "Something else" in w.posted.await_args.args[1]


def test_bold_and_links_come_back_where_their_words_still_are():
    from src.modules.telegram.share import restyled

    before = '<b>Today</b>\n• <a href="https://t.me/c/1/2">Fix bot</a>\n• <a href="https://t.me/c/1/3">Call Sok</a>'
    assert restyled(before, "Today\n• Fix bot now\n• Call Dara") == (
        '<b>Today</b>\n• <a href="https://t.me/c/1/2">Fix bot</a> now\n• Call Dara'
    )
    assert restyled(before, "<i>Today</i>") == "<i>Today</i>"


@needs_db
@pytest.mark.asyncio
async def test_only_its_person_while_they_are_in_the_group(chat):
    w = chat
    await _draft(w)
    send = _button(w.out[-1], "gs:s:")
    await w.tap(send, SimpleNamespace(id=5, full_name="Sok", is_bot=False))
    w.posted.assert_not_awaited()
    w.members.return_value = False  # they left the group since
    await w.tap(send)
    w.posted.assert_not_awaited()
    before = len(w.out)
    assert not await w.S.make(w.bot, w.person.id, str(w.group), "d")
    assert len(w.out) == before + 1 and "aren't in that group" in w.out[-1].text


@needs_db
@pytest.mark.asyncio
async def test_telegram_refusing_keeps_the_draft_and_no_answer_does_not_repeat_it(chat):
    w = chat
    await _draft(w)
    send = _button(w.out[-1], "gs:s:")
    w.posted.return_value = None
    q = await w.tap(send)
    assert "couldn't post" in q.edit_message_text.await_args.args[0]
    w.posted.side_effect = TimeoutError()
    assert "not sure" in (await w.tap(send)).edit_message_text.await_args.args[0]
    await w.tap(send)
    assert w.posted.await_count == 2


@needs_db
@pytest.mark.asyncio
async def test_someone_who_never_opened_the_bot_gets_a_link_and_no_ai_is_used(chat):
    w = chat
    send, w.bot.send_message = w.bot.send_message, AsyncMock(side_effect=Forbidden("x"))
    said = SimpleNamespace(from_user=w.person, sender_chat=None, reply_text=AsyncMock())
    await w.T.on_group_command(w.row, said, "tasks", "", w.bot)
    markup = said.reply_text.await_args.kwargs["reply_markup"]
    url = markup.inline_keyboard[0][0].url
    assert url == f"https://t.me/testbot?start=gr_{w.group.hex}_t"
    assert not w.ai.await_count
    w.bot.send_message = send
    upd = SimpleNamespace(effective_user=w.person)
    assert await w.S.from_link(upd, w.ctx, url.split("=")[1])
    assert "No open tasks in Sales KH" in w.out[-1].text
    assert not await w.S.from_link(upd, w.ctx, "s_shop")


@needs_db
@pytest.mark.asyncio
async def test_the_group_keeps_only_the_newest_version(chat):
    w = chat

    async def share():
        await w.S.make(w.bot, w.person.id, str(w.group), "d")
        controls = w.out[-1]
        q = await w.tap(_button(controls, "gs:s:"))
        return controls.text, q.edit_message_text.await_args.args[0]

    def removed_there():
        calls = [c.args for c in w.bot.delete_message.await_args_list]
        return [number for where, number in calls if str(where) == w.chat]

    await _draft(w)
    w.posted.return_value = 501
    await w.tap(_button(w.out[-1], "gs:s:"))
    assert removed_there() == []
    w.posted.return_value = 502
    warned, said = await share()
    assert "replaces" in warned and "was removed" in said
    assert removed_there() == [501]

    # Refused by Telegram: the one that is there stays.
    w.posted.return_value = None
    await share()
    assert removed_there() == [501]

    w.posted.return_value = 503
    w.bot.delete_message.side_effect = BadRequest("Message can't be deleted")
    assert "please delete it" in (await share())[1]
    w.bot.delete_message.side_effect = BadRequest("Message to delete not found")
    assert "was removed" in (await share())[1]

    # The task list and the week are other messages.
    w.bot.delete_message.side_effect = None
    w.bot.delete_message.reset_mock()
    await w.S.make(w.bot, w.person.id, str(w.group), "w")
    assert "replaces" not in w.out[-1].text


async def _another_group(w):
    import sqlalchemy as sa

    from src.db.session import async_session

    async with async_session() as db:
        await db.execute(
            sa.text(
                "INSERT INTO telegram_groups (id, organization_id, chat_id, kind, title, linked_by, recap) VALUES "
                "(:g, CAST(:o AS uuid), :c, 'supergroup', 'Accounts', :u, true)"
            ),
            {
                "g": uuid.uuid4(),
                "o": w.org,
                "c": "-100" + str(uuid.uuid4().int % 10**10),
                "u": w.other,
            },
        )
        await db.commit()


@needs_db
@pytest.mark.asyncio
async def test_showing_a_recap_asks_which_group(chat):
    from src.modules.telegram import recaps as R

    w, say = chat, AsyncMock()
    await _draft(w)
    here = SimpleNamespace(id=w.tg, type="private")

    async def show(data):
        q = SimpleNamespace(
            data=data, answer=AsyncMock(), message=SimpleNamespace(reply_text=say)
        )
        await R.on_button(
            SimpleNamespace(
                callback_query=q, effective_chat=here, effective_user=w.person
            ),
            w.ctx,
        )
        text, markup = say.await_args.args[0], say.await_args.kwargs["reply_markup"]
        return text, markup.inline_keyboard

    await R.save_settings(
        w.org,
        w.dara,
        {
            "daily": True,
            "weekly": True,
            "monthly": True,
            "hour": 18,
            "language": "en",
        },
    )
    assert "Close at 5" in (await show("tr:show:d"))[0]  # one group: straight to it
    await _another_group(w)
    text, rows = await show("tr:show:d")
    assert "Which group" in text
    assert [r[0].text for r in rows] == ["👥 All my groups", "Accounts", "Sales KH"]
    everything, accounts, sales = (r[0].callback_data for r in rows)
    assert "Close at 5" in (await show(everything))[0]
    text, _ = await show(accounts)
    assert "Accounts" in text and "Close at 5" not in text
    text, buttons = await show(sales)
    assert "Sales KH" in text and "Close at 5" in text
    # Sharing it doesn't ask for the group again.
    assert buttons[-1][0].callback_data == f"gs:g:{w.group.hex}:d"
    w.members.return_value = False
    text, _ = await show(sales)
    assert "Close at 5" not in text


@needs_db
@pytest.mark.asyncio
async def test_with_several_groups_the_person_picks_one(chat):
    w = chat
    await w.tap("gs:p:t")  # one group: straight to it
    assert "No open tasks in Sales KH" in w.out[-1].text
    await _another_group(w)
    await w.tap("gs:p:t")
    rows = w.out[-1].reply_markup.inline_keyboard
    assert [r[0].text for r in rows] == ["Accounts", "Sales KH"]
    await w.tap(rows[0][0].callback_data)
    assert "No open tasks in Accounts" in w.out[-1].text
