"""Daily, weekly and monthly recaps of Telegram groups: the notes behind them, the messages, and what people choose."""

from __future__ import annotations

import os
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from src.core.edition import is_ee_enabled
from tests.ee.test_telegram_tasks import (  # noqa: F401 - world is a fixture
    _answers,
    _at,
    _english,
    _group,
    _msg,
    world,
)

pytestmark = pytest.mark.skipif(
    not is_ee_enabled(), reason="Telegram is enterprise-only (AISER_EDITION=enterprise)"
)
needs_db = pytest.mark.skipif(
    "127.0.0.1:55432" not in os.getenv("DATABASE_URL", ""),
    reason="needs the throwaway database",
)
THURSDAY = datetime(2026, 12, 24, 11, 5, tzinfo=timezone.utc)  # 18:05 in Phnom Penh


def test_a_note_keeps_only_what_points_at_a_message():
    from src.modules.telegram.recaps import parse_day

    said = [
        {"message_id": 70, "who": "Bopha", "sender_id": "1"},
        {"message_id": 71, "who": "Dara", "sender_id": "2"},
    ]
    got = parse_day(
        '{"decided": [{"message": 2, "text": " Close  at 5 "}, {"message": 9, "text": "invented"}, {"message": true, "text": "x"}],'
        ' "questions": [{"message": 1, "text": "Who has the key?"}], "results": [{"message": 2, "text": "Sold 40", "big": "yes"}],'
        ' "dates": [{"message": 1, "text": "Meeting", "on": "2026-12-28"}, {"message": 1, "text": "Past", "on": "2026-12-01"},'
        ' {"message": 1, "text": "Bad", "on": "Monday"}], "topics": ["stock", 5, "a", "b", "c"]}',
        said,
        date(2026, 12, 24),
    )
    assert got == {
        "decided": [{"m": 71, "text": "Close at 5", "by": "2"}],
        "questions": [
            {"m": 70, "text": "Who has the key?", "by": "1", "who": "Bopha", "to": None}
        ],
        "results": [{"m": 71, "text": "Sold 40", "by": "2", "big": False}],
        "dates": [{"m": 70, "text": "Meeting", "by": "1", "on": "2026-12-28"}],
        "gist": "",
        "answered": [],
        "topics": ["stock", "a", "b"],
    }
    assert parse_day("Sorry", said, date(2026, 12, 24)) is None
    assert parse_day('{"decided": 5}', said, date(2026, 12, 24))["decided"] == []


def test_when_each_recap_is_due(monkeypatch):
    from src.modules.telegram import recaps as R, tasks as T

    p = dict(timezone=None, daily=True, weekly=True, monthly=True, hour=18)
    p.update(sent_on=None, month_sent_on=None)

    def at(day, clock, month=12, **changes):
        year = 2027 if month == 1 else 2026
        local = datetime(year, month, day, clock, 5, tzinfo=T._zone(None))
        monkeypatch.setattr(T, "_now", lambda: local.astimezone(timezone.utc))
        got = R.due({**p, **changes})
        return got and got[0]

    assert (at(24, 17), at(24, 18), at(24, 20), at(24, 21)) == (None, "d", "d", None)
    assert at(24, 17, hour=17) == "d" and at(24, 18, sent_on=date(2026, 12, 24)) is None
    assert at(25, 18) == "w" and at(25, 18, weekly=False) == "d"  # Friday
    assert at(26, 18) == "d" and at(27, 18) is None  # Saturday, Sunday
    assert at(1, 9, 1) == "m" and at(1, 8, 1) is None
    assert at(1, 18, 1, month_sent_on=date(2027, 1, 1)) == "w"
    assert at(1, 9, 1, monthly=False) is None and at(24, 18, daily=False) is None


def test_texts_exist_in_both_languages_and_long_ones_stay_whole():
    import re

    from src.modules.telegram import recaps as R

    for key, (km, en) in R._T.items():
        assert re.findall(r"{(n|when|title|who)}", km) == re.findall(
            r"{(n|when|title|who)}", en
        ), key
    for words in (R.START, R.NOTICE):
        assert "31" in words["km"] and "31" in words["en"]
    part = '<a href="https://t.me/c/1/2">' + "x" * 900 + "</a>"
    kept = R._fit([part] * 9)
    assert kept.count("<a ") == kept.count("</a>") == 4


async def _day(w, monkeypatch, when, first_id, note, tasks=None, said=("a", "b", "c")):
    """One evening: three messages, what AI answers, and the sweep."""
    _at(monkeypatch, w.T, when)
    for i, words in enumerate(said):
        at = when - timedelta(minutes=9 - i)
        await w.T.keep(w.row, _msg(first_id + i, words, "Bopha <b>", date=at))
    _answers(w, tasks or {}, note)
    return await w.T.sweep()


@needs_db
@pytest.mark.asyncio
async def test_the_day(world, monkeypatch):  # noqa: F811
    from src.modules.telegram import recaps as R

    w, T = world, world.T
    await _english(w, THURSDAY)
    note = {
        "decided": [{"message": 1, "text": "Close at 5 & rest"}],
        "questions": [{"message": 2, "text": "Who has the key?"}],
    }
    task = {
        "new": [
            {"message": 3, "title": "Send prices", "assignee": f"d{w.dara.hex[:8]}"}
        ]
    }
    done = await _day(w, monkeypatch, THURSDAY, 1, note, task)
    assert done["recaps"] == 1 and w.ai.await_count == 2
    _, body, markup = w.sent[0]
    assert (
        "🌆 Today · Thu 24 Dec" in body and "1 group · 3 messages · 1 needs you" in body
    )
    assert (
        "🔴 Your open tasks</b> (1)\n1. <a href=" in body
        and "➡️ Start with: Send prices" in body
    )
    assert '/1">Close at 5 &amp; rest</a>' in body
    assert "Bopha &lt;b&gt;: <a href=" in body and "Who has the key?" in body
    assert [b["text"] for b in markup["inline_keyboard"][0]] == [
        "1 ✅ Done",
        "1 I'm on it",
    ]
    # Encrypted, and written once however often the worker runs.
    raw = await T._rows(
        "SELECT body FROM telegram_group_notes WHERE group_id = :g", g=w.group
    )
    assert len(raw) == 1 and "Close" not in raw[0]["body"]
    assert (await T.sweep())["recaps"] == 0 and w.ai.await_count == 2

    # Tapping Done changes the recap itself, and keeps what was decided.
    tap = SimpleNamespace(
        callback_query=SimpleNamespace(
            data=markup["inline_keyboard"][0][0]["callback_data"],
            answer=AsyncMock(),
            edit_message_text=AsyncMock(),
            message=SimpleNamespace(date=THURSDAY),
        ),
        effective_chat=SimpleNamespace(id=w.tg),
    )
    _at(monkeypatch, T, datetime.now(timezone.utc))
    await T.on_button(tap, None)
    shown = tap.callback_query.edit_message_text.await_args
    assert "Close at 5" in shown.args[0] and "Your open tasks" not in shown.args[0]
    assert (
        "🌆 Today · Thu 24 Dec" in shown.args[0]
        and shown.kwargs["parse_mode"] == "HTML"
    )

    # Someone who isn't in the group sees none of it.
    w.members.return_value = False
    person = SimpleNamespace(id=w.other, telegram_chat_id="5", timezone=None)
    assert await R.compose("d", w.org, person, "en", now=THURSDAY) == (None, [])


@needs_db
@pytest.mark.asyncio
async def test_a_quiet_or_failed_day(world, monkeypatch):  # noqa: F811
    from src.modules.telegram import chat_ai

    w, T = world, world.T
    await _english(w, THURSDAY)
    assert (await _day(w, monkeypatch, THURSDAY, 1, {}))["recaps"] == 0  # only chatter
    assert not w.sent

    monday = THURSDAY + timedelta(days=4)
    task = {"new": [{"message": 4, "title": "Call the bank"}]}
    assert (await _day(w, monkeypatch, monday, 10, ("oops", None), task))["recaps"] == 0
    _answers(w, {"decided": [{"message": 1, "text": "Pay cash"}]})
    assert (await T.sweep())["recaps"] == 1  # it waited for the note
    assert "Pay cash" in w.sent[0][1] and "Nobody has taken this" in w.sent[0][1]

    tuesday = monday + timedelta(days=1)
    none = (None, chat_ai.NO_CREDITS)
    assert (await _day(w, monkeypatch, tuesday, 20, none, none))["recaps"] == 1
    assert "No AI credits left" in w.sent[1][1] and "Pay cash" not in w.sent[1][1]


@needs_db
@pytest.mark.asyncio
async def test_the_week_and_the_month(world, monkeypatch):  # noqa: F811
    w, T = world, world.T
    await _english(w, THURSDAY)
    tuesday = THURSDAY - timedelta(days=2)
    for n, when in enumerate((tuesday, tuesday + timedelta(days=1), THURSDAY)):
        note = {
            "results": [{"message": 1, "text": f"Result {n}", "big": n == 1}],
            "dates": [{"message": 2, "text": "Stock count", "on": "2026-12-29"}],
            "topics": ["late stock"],
        }
        await _day(w, monkeypatch, when, 1 + n * 10, note)

    async def task(title, asked, status="open", done=None, due=None):
        await T._run(
            "INSERT INTO telegram_tasks (organization_id, group_id, group_title, message_id, title, requester, assignee, "
            "due, status, requested_at, done_at) VALUES (CAST(:o AS uuid), :g, 'Sales KH', 1, :t, 'Sok', 'Rith', :d, :s, :a, :x)",
            **dict(o=w.org, g=w.group, t=title, d=due, s=status, a=asked, x=done),
        )

    ago = lambda days: THURSDAY - timedelta(days=days)  # noqa: E731
    await task("Old one", ago(9))
    await task("Late one", ago(2), due=date(2026, 12, 23))
    for n in range(3):
        due = date(2026, 12, 18) if n == 0 else None
        await task(f"Finished {n}", ago(8), "done", ago(4), due)
    await task("In November", ago(40), "done", ago(35))
    w.ai.reset_mock()
    friday = THURSDAY + timedelta(days=1)
    _at(monkeypatch, T, friday)
    assert (await T.sweep())[
        "recaps"
    ] == 1 and not w.ai.await_count  # no new messages: no AI
    week = w.sent[-1][1]
    assert "🗓 Your week · Sat 19 Dec – Fri 25 Dec" in week
    assert "✅ 3 done · 🔴 2 open · ⏰ 1 late" in week
    assert week.index("Result 1") < week.index("Result 2") < week.index("Result 0")
    assert "Late or stuck</b> (2)\n1. Late one" in week and "for Rith" in week
    assert "Next 7 days" in week and "Tue 29 Dec: <a href=" in week

    # The first of January, nine in the morning.
    _at(monkeypatch, T, datetime(2027, 1, 1, 2, 5, tzinfo=timezone.utc))
    answer = {
        "top": [3, 3, 99],
        "repeated": [
            {"name": "Late stock", "days": [1, 2, 3, 44]},
            {"name": "Once", "days": [1]},
        ],
        "tip": "Count stock on Mondays",
    }
    _answers(w, answer)
    assert (await T.sweep())["recaps"] == 1 and w.ai.await_count == 1
    month = w.sent[-1][1]
    assert "📊 Your month · December 2026" in month
    assert "✅ 3 done (▲ 2 more than the month before)" in month
    assert "Usually finished in 4 days" in month and "1 finished late" in month
    assert "Result 2" in month and "Result 0" not in month
    assert "Late stock: on 3 days" in month and "Once" not in month
    assert "Still open</b> (2)" in month and "Count stock on Mondays" in month
    assert "Notes start on Tue 22 Dec" in month
    # Its only button shares that same month, not the one that has just begun.
    (row,) = w.sent[-1][2]["inline_keyboard"]
    assert [b["callback_data"] for b in row] == ["gs:p:l"]
    from src.modules.telegram import recaps as R

    shared, note = await R.for_group(await _group(w), "l", "en")
    assert "December 2026" in shared and "Result 2" in shared and not note
    assert (await T.sweep())["recaps"] == 0

    _at(monkeypatch, T, datetime(2027, 2, 2, 2, 5, tzinfo=timezone.utc))
    await T.sweep()
    assert not await T._rows(
        "SELECT 1 FROM telegram_group_notes WHERE group_id = :g", g=w.group
    )


@needs_db
@pytest.mark.asyncio
async def test_groups_hear_about_the_month_once(world, monkeypatch):  # noqa: F811
    from src.modules.telegram import recaps as R

    w, T = world, world.T
    since = "SELECT month_since FROM telegram_groups WHERE id = :g"
    await T._run(
        "UPDATE telegram_groups SET month_since = NULL WHERE id = :g", g=w.group
    )
    w.posted.return_value = None
    group = await _group(w)
    assert await R.tell_groups([group]) == 0
    assert (await T._rows(since, g=w.group))[0]["month_since"] is None
    assert await R.note_day(group) == "none"  # nothing is kept a month before they know
    from src.shared import abuse

    abuse._local.clear()
    w.posted.return_value = 5
    assert await R.tell_groups([await _group(w)]) == 1
    assert w.posted.await_args.args == (w.chat, R.NOTICE["km"])
    assert await R.tell_groups([await _group(w)]) == 0 and w.posted.await_count == 2


@needs_db
@pytest.mark.asyncio
async def test_choosing_recaps(world):  # noqa: F811
    from src.modules.telegram import recaps as R

    w, T = world, world.T
    say = AsyncMock()
    chat = SimpleNamespace(id=w.tg)
    ask = SimpleNamespace(
        effective_message=SimpleNamespace(reply_text=say), effective_chat=chat
    )
    await R.recap_command(ask, None)
    assert "សេចក្តីសង្ខេប" in say.await_args.args[0]

    async def tap(data):
        query = SimpleNamespace(
            data=data,
            answer=AsyncMock(),
            edit_message_text=AsyncMock(),
            message=SimpleNamespace(reply_text=say),
        )
        await R.on_button(
            SimpleNamespace(callback_query=query, effective_chat=chat),
            SimpleNamespace(bot=None),
        )
        return query

    for data in ("tr:set:d", "tr:hour:20", "tr:lang:en", "tr:hour:3", "tr:lang:xx"):
        await tap(data)
    chosen = {
        "daily": False,
        "weekly": True,
        "monthly": True,
        "hour": 20,
        "language": "en",
    }
    assert await R.settings_of(w.org, w.dara) == chosen
    assert [(p["hour"], p["daily"]) for p in await R.people([w.org])] == [(20, False)]
    await tap("tr:show:m")
    assert "Nothing to recap" in say.await_args.args[0]

    # Asked for at any hour: the newest messages are read then.
    await T.keep(w.row, _msg(1, "we close at 5", ago=timedelta(minutes=2)))
    _answers(w, {}, {"decided": [{"message": 1, "text": "Close at 5"}]})
    await tap("tr:show:d")
    assert "Close at 5" in say.await_args.args[0]
    w.members.return_value = False
    await tap("tr:show:d")
    assert "None of the groups" in say.await_args.args[0]
    w.members.return_value = True

    # /tasks off stops all of them, /tasks on brings them back.
    async def word(said):
        ask.effective_message.reply_text = say
        await T.tasks_command(ask, SimpleNamespace(args=[said]))

    await word("off")
    assert await R.people([w.org]) == []
    assert not (await R.settings_of(w.org, w.dara))["weekly"]
    await word("on")
    assert await R.settings_of(w.org, w.dara) == chosen
    for data in ("tr:set:w", "tr:set:m"):
        await tap(data)
    assert await R.people([w.org]) == []
    await word("on")
    assert (await R.settings_of(w.org, w.dara))["daily"]


def test_what_follows_the_command():
    from src.modules.telegram.recaps import kind_of

    asked = ("", "today", "1d", "week", "7d", "month", "30d", "សប្ដាហ៍", "ខែ")
    assert "".join(kind_of(a) for a in asked) == "dddwwmmwm"


@needs_db
@pytest.mark.asyncio
async def test_asked_early_isnt_repeated_later(world, monkeypatch):  # noqa: F811
    from src.modules.telegram import recaps as R

    w, T = world, world.T
    await _english(w, THURSDAY)
    noon = THURSDAY - timedelta(hours=5)
    _at(monkeypatch, T, noon)
    await T.keep(w.row, _msg(1, "close at 5", date=noon - timedelta(minutes=5)))
    _answers(w, {"decided": [{"message": 1, "text": "Close at 5"}]})
    assert await R.look_now(await _group(w), "d") == "made"
    note = {
        "decided": [
            {"message": 1, "text": "Close at 5"},
            {"message": 2, "text": "Pay cash"},
        ]
    }
    await _day(w, monkeypatch, THURSDAY, 10, note)
    assert w.sent[0][1].count("Close at 5") == 1 and "Pay cash" in w.sent[0][1]
    # Later that evening only what is new is read, and both are shown.
    late = THURSDAY + timedelta(hours=2)
    _at(monkeypatch, T, late)
    await T.keep(w.row, _msg(20, "open sunday", date=late - timedelta(minutes=1)))
    _answers(w, {"decided": [{"message": 1, "text": "Open Sunday"}]})
    assert await R.look_now(await _group(w), "d") == "made"
    assert "close at 5" not in w.ai.await_args.kwargs["prompt"]
    everyone = SimpleNamespace(id="", telegram_chat_id=None, timezone=None)
    body, _ = await R.compose("d", w.org, everyone, "en", group=str(w.group))
    assert "Pay cash" in body and "Open Sunday" in body


@needs_db
@pytest.mark.asyncio
async def test_what_is_left_done_and_waiting_for_me(world, monkeypatch):  # noqa: F811
    """The recap of whoever asks: their tasks, what they did, and who waits for their answer."""
    from src.modules.telegram import recaps as R

    w, T = world, world.T
    await _english(w, THURSDAY)
    _at(monkeypatch, T, THURSDAY)
    at = lambda n: THURSDAY - timedelta(minutes=30 - n)  # noqa: E731
    me = ("Dara Kim", int(w.tg))

    async def show(user=str(w.dara), telegram=w.tg):
        """What this person reads about the group, the newest messages included."""
        assert await R._refresh([await _group(w)], "d") == "ok"
        who = SimpleNamespace(id=user, telegram_chat_id=telegram, timezone=None)
        one = dict(so_far=True, group=str(w.group))
        return (await R.compose("d", w.org, who, "en", **one))[0]

    async def reply(mid, words, to, who, n):
        asked = SimpleNamespace(message_id=to)
        await T.keep(w.row, _msg(mid, words, *who, date=at(n), reply_to_message=asked))

    await T.keep(
        w.row, _msg(1, "After work I will prepare the release", *me, date=at(1))
    )
    await T.keep(w.row, _msg(2, "I sent the invoice", *me, date=at(2)))
    await reply(3, "Which bank account?", 2, ("Sok", 77), 3)
    await T.keep(w.row, _msg(4, "Rith, is the car ready?", "Bopha", 78, date=at(4)))
    plan = {
        "new": [{"message": 1, "title": "Prepare the release", "assignee": "Dara Kim"}]
    }
    note = {
        "results": [{"message": 2, "text": "Invoice sent"}],
        "questions": [
            {"message": 3, "text": "Which bank account?"},
            {"message": 4, "text": "Is the car ready?", "to": "Rith"},
        ],
    }

    async def answers(*_, system, **__):
        import json

        return json.dumps(plan if system == T.SYSTEM else note), None

    w.ai.side_effect = answers
    body = await show()
    left, waiting, did, rest = (
        body.index(x)
        for x in (
            "Your open tasks",
            "Waiting for your reply",
            "What you did",
            "No answer yet",
        )
    )
    assert (
        left
        < body.index("Prepare the release")
        < waiting
        < body.index("Which bank account?")
    )
    assert did < body.index("Invoice sent") < rest < body.index("Is the car ready?")
    assert "asked by Dara" not in body  # their own plan

    # Written a moment later, asked again: it is read, with no waiting time.
    note = {"gist": "Lunch was planned."}
    plan = {}
    await T.keep(w.row, _msg(5, "lunch?", "Bopha", 78, date=at(5)))
    assert "Lunch was planned." in await show()

    # What is drafted for the whole group singles nobody out.
    shared, _ = await R.for_group(await _group(w), "d", "en")
    assert "Prepare the release" in shared and "Your open tasks" not in shared

    # Someone else who asks sees their own part, and Dara's task under other people's.
    theirs = await show("", "78")
    assert "I see no open tasks" in theirs and "Other people's tasks" in theirs

    # The next day the question to Dara still waits; a reply ends it.
    note = {"questions": [{"message": 3, "text": "Which bank account?"}]}
    await T._run("DELETE FROM telegram_group_notes WHERE group_id = :g", g=w.group)
    group = await _group(w)
    assert await R.note_day(group) == "made"
    dara = SimpleNamespace(id=str(w.dara), telegram_chat_id=w.tg, timezone=None)
    late = THURSDAY + timedelta(days=1, hours=3)
    _at(monkeypatch, T, late)
    ask = dict(so_far=True, group=str(w.group))
    body, _ = await R.compose("d", w.org, dara, "en", **ask)
    assert "Waiting for your reply" in body and "No answer yet" not in body
    asked = SimpleNamespace(message_id=3)
    await T.keep(w.row, _msg(6, "ABA", *me, date=late, reply_to_message=asked))
    body, _ = await R.compose("d", w.org, dara, "en", **ask)
    assert "Waiting for your reply" not in body

    # Answered without using reply: AI says so in the next note.
    await T._run(
        "DELETE FROM telegram_group_messages WHERE message_id = 6 AND group_id = :g",
        g=w.group,
    )
    await T.keep(w.row, _msg(7, "the bank is ABA", *me, date=late))
    note = {"answered": [1, 9]}
    assert await R.look_now(group, "d") == "made"
    assert "1. Sok: Which bank account?" in w.ai.await_args.kwargs["prompt"]
    body, _ = await R.compose("d", w.org, dara, "en", **ask)
    assert "Waiting for your reply" not in (body or "")
