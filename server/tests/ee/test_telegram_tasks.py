"""Requests in Telegram groups: kept messages, tasks read from them, recaps, buttons and the work board."""

from __future__ import annotations

import json
import os
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(
    not is_ee_enabled(), reason="Telegram is enterprise-only (AISER_EDITION=enterprise)"
)
needs_db = pytest.mark.skipif(
    "127.0.0.1:55432" not in os.getenv("DATABASE_URL", ""),
    reason="needs the throwaway database",
)


def test_the_models_answer_is_checked():
    from src.modules.telegram.tasks import parse

    got = parse(
        "```json\n"
        + json.dumps(
            {
                "new": [
                    {
                        "message": 3,
                        "title": " Send  the price list ",
                        "assignee": "Dara",
                        "due": "2026-12-25",
                    },
                    {"message": 1, "title": "old message"},
                    {"message": 99, "title": "invented"},
                    {"message": True, "title": "x"},
                    {
                        "message": 4,
                        "title": "Fix login",
                        "assignee": None,
                        "due": "Friday",
                    },
                    "junk",
                ],
                "updates": [
                    {"task": 1, "status": "done"},
                    {"task": 7, "status": "done"},
                    {"task": 1, "status": "dropped"},
                ],
            }
        )
        + "\n```",
        3,
        4,
        2,
    )
    assert got == {
        "new": [
            {
                "message": 3,
                "title": "Send the price list",
                "assignee": "Dara",
                "due": date(2026, 12, 25),
            },
            {"message": 4, "title": "Fix login", "assignee": None, "due": None},
        ],
        "updates": [{"task": 1, "status": "done"}],
    }
    assert parse("Sorry, no.", 1, 2, 0) is None and parse('{"new": 5}', 1, 2, 0) == {
        "new": [],
        "updates": [],
    }


def test_a_name_becomes_an_account_only_when_it_is_one_person():
    from src.modules.telegram.tasks import who_is

    people = [
        {"tg": "1", "name": "Dara Kim", "username": "darak", "user_id": "u1"},
        {"tg": "2", "name": "Sok Dara", "username": None},
        {"tg": "3", "name": "Bopha", "username": "bo"},
    ]
    assert (
        who_is("@darak", people)["user_id"] == "u1"
        and who_is("dara kim", people)["tg"] == "1"
    )
    assert who_is("Dara", people) == {"name": "Dara", "tg": None, "user_id": None}
    assert who_is("bopha", people)["tg"] == "3" and who_is(None, people)["name"] is None


def test_group_commands_are_for_this_bot():
    from src.modules.telegram.tasks import group_command

    assert group_command("/summary 7d", "aicser_bot") == ("summary", "7d")
    assert group_command("/tasks@Aicser_Bot", "aicser_bot") == ("tasks", "")
    assert group_command("/recap@aicser_bot week", "aicser_bot") == ("recap", "week")
    assert (
        group_command("/tasks@other_bot", "aicser_bot") is None
        and group_command("/tasksx", "b") is None
    )


def test_links_only_where_telegram_has_them():
    from src.modules.telegram.tasks import message_link

    assert (
        message_link("-1001234567890", 5) == "https://t.me/c/1234567890/5"
        and message_link("-4567", 5) is None
    )


@pytest.mark.asyncio
async def test_never_on_without_seeing_messages_and_telling_the_group(monkeypatch):
    from src.modules.telegram.safety import scan
    from src.modules.telegram.groups import GroupError
    from src.modules.telegram.tasks import turn_on

    def bot(status, sees=False, send=None):
        return SimpleNamespace(
            id=1,
            get_chat_member=AsyncMock(return_value=SimpleNamespace(status=status)),
            get_me=AsyncMock(
                return_value=SimpleNamespace(can_read_all_group_messages=sees)
            ),
            send_message=AsyncMock(side_effect=send),
        )

    monkeypatch.setattr(scan, "settings_of", AsyncMock(return_value={"language": "en"}))
    group = SimpleNamespace(kind="supergroup", chat_id="-1001", organization_id="o")
    ok = bot("administrator")
    await turn_on(ok, group)
    assert "31 days" in ok.send_message.await_args.args[1]
    for bad, row in (
        (bot("member"), group),
        (bot("administrator", send=RuntimeError()), group),
        (
            bot("administrator"),
            SimpleNamespace(kind="channel", chat_id="-1002", organization_id="o"),
        ),
    ):
        with pytest.raises(GroupError):
            await turn_on(bad, row)


@pytest.fixture
async def world(monkeypatch):
    """An organization with a followed group; Dara linked Telegram and is in the group."""
    import sqlalchemy as sa

    from src.db.session import async_engine, async_session
    from src.modules.telegram import chat_ai, tasks as T
    from src.shared import abuse, deliver, integration_access

    await async_engine.dispose()  # its connections belong to the test before's event loop
    monkeypatch.setattr(abuse, "_redis", lambda: None)
    abuse._local.clear()
    w = SimpleNamespace(
        T=T,
        org=str(uuid.uuid4()),
        dara=uuid.uuid4(),
        other=uuid.uuid4(),
        group=uuid.uuid4(),
        tg=str(uuid.uuid4().int % 10**10),
        sent=[],
        ai=AsyncMock(),
        chat="-100" + str(uuid.uuid4().int % 10**10),
        members=AsyncMock(return_value=True),
    )

    w.posted = AsyncMock(return_value=1)
    monkeypatch.setattr(deliver, "telegram_to_chat", w.posted)

    async def deliver_to(user_id, body, markup=None, html=False):
        w.sent.append((str(user_id), body, markup))
        return True

    monkeypatch.setattr(chat_ai, "complete", w.ai)
    monkeypatch.setattr(T, "in_group", w.members)
    monkeypatch.setattr(deliver, "telegram_to_user", deliver_to)
    monkeypatch.setattr(integration_access, "allowed", AsyncMock(return_value=True))
    async with async_session() as db:
        run = lambda q, **p: db.execute(sa.text(q), p)  # noqa: E731
        await run(
            "INSERT INTO organizations (id, name, slug) VALUES (CAST(:o AS uuid), 'Shop', :o)",
            o=w.org,
        )
        kind = (
            await run(
                "SELECT udt_name FROM information_schema.columns WHERE table_name = 'roles' AND column_name = 'scope'"
            )
        ).scalar()
        role = (
            await run(
                f"INSERT INTO roles (name, display_name, scope) VALUES (:n, 'Member', (enum_range(NULL::{kind}))[1]) "
                "RETURNING id",
                n=f"tg-{w.org[:8]}",
            )
        ).scalar()
        for uid, tg in ((w.dara, w.tg), (w.other, None)):
            await run(
                "INSERT INTO users (id, username, email, telegram_chat_id, telegram_username, telegram_status, timezone) VALUES "
                "(:u, :n, :e, :t, :tn, CAST(:st AS telegram_status_enum), 'Asia/Phnom_Penh')",
                u=uid,
                n=f"n{uid.hex[:8]}",
                e=f"{uid.hex}@example.com",
                t=tg,
                tn=f"d{uid.hex[:8]}" if tg else None,
                st="connected" if tg else "disconnected",
            )
            await run(
                "INSERT INTO user_roles (id, user_id, role_id, organization_id, is_active, is_deleted) VALUES "
                "(:i, :u, :r, CAST(:o AS uuid), true, false)",
                i=uuid.uuid4(),
                u=uid,
                r=role,
                o=w.org,
            )
        await run(
            "INSERT INTO telegram_groups (id, organization_id, chat_id, kind, title, linked_by, recap, month_since) VALUES "
            "(:g, CAST(:o AS uuid), :c, 'supergroup', 'Sales KH', :u, true, now() - interval '20 days')",
            g=w.group,
            o=w.org,
            c=w.chat,
            u=w.other,
        )
        await db.commit()
    w.row = SimpleNamespace(
        id=w.group, organization_id=w.org, recap=True, linked_by=w.other, chat_id=w.chat
    )
    w.user = SimpleNamespace(
        id=w.dara,
        telegram_chat_id=w.tg,
        timezone="Asia/Phnom_Penh",
        telegram_status="connected",
    )
    yield w
    async with async_session() as db:
        for t in (
            "telegram_safety",
            "telegram_recaps",
            "telegram_tasks",
            "telegram_groups",
            "user_roles",
        ):
            await db.execute(
                sa.text(f"DELETE FROM {t} WHERE organization_id = CAST(:o AS uuid)"),
                {"o": w.org},
            )
        await db.execute(
            sa.text("DELETE FROM users WHERE id = ANY(:u)"), {"u": [w.dara, w.other]}
        )
        await db.execute(sa.text("DELETE FROM roles WHERE id = :r"), {"r": role})
        await db.execute(
            sa.text("DELETE FROM organizations WHERE id = CAST(:o AS uuid)"),
            {"o": w.org},
        )
        await db.commit()
    await async_engine.dispose()


def _msg(mid, said, who="Sok", uid=77, ago=timedelta(hours=3), **extra):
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
            "sender_chat",
            "reply_to_message",
        )
    )
    return SimpleNamespace(
        **{
            **fields,
            "message_id": mid,
            "text": said,
            "date": datetime.now(timezone.utc) - ago,
            "from_user": SimpleNamespace(
                id=uid, full_name=who, username=None, is_bot=False
            ),
            **extra,
        }
    )


def _answers(w, *answers):
    w.ai.side_effect = [
        (json.dumps(a), None) if isinstance(a, dict) else a for a in answers
    ]


async def _group(w):
    return next(g for g in await w.T._groups(w.org))


async def _one(w):
    return (
        await w.T.tasks_of(
            w.org, done_since=datetime.now(timezone.utc) - timedelta(days=1)
        )
    )[0]


@needs_db
@pytest.mark.asyncio
async def test_from_messages_to_a_task_a_recap_and_done(world):
    w, T = world, world.T
    await T.keep(w.row, _msg(1, "Hello all"))
    await T.keep(w.row, _msg(2, "Dara, send the price list by Friday"))
    await T.keep(
        w.row, _msg(2, "Dara Kim, send the NEW price list by Friday")
    )  # edited
    await T.keep(w.row, _msg(3, "/tasks"))
    await T.keep(w.row, _msg(4, "ok", "Dara Kim", int(w.tg)))
    raw = await T._rows(
        "SELECT body FROM telegram_group_messages WHERE group_id = :g", g=w.group
    )
    assert len(raw) == 3 and not any("price" in r["body"] for r in raw)

    due = (datetime.now(timezone.utc) + timedelta(days=2)).date()
    _answers(
        w,
        {
            "new": [
                {
                    "message": 2,
                    "title": "Send the new price list",
                    "assignee": "Dara Kim",
                    "due": due.isoformat(),
                }
            ]
        },
    )
    assert await T.read_group(await _group(w)) == "read"
    prompt = w.ai.await_args.kwargs["prompt"]
    assert (
        "2. NEW [" in prompt and "NEW price list" in prompt and "/tasks" not in prompt
    )
    task = await _one(w)
    assert (
        task["requester"],
        task["assignee"],
        task["assignee_user_id"],
        task["due"],
    ) == ("Sok", "Dara Kim", str(w.dara), due)
    assert task["link"].endswith("/2")
    assert await T.read_group(await _group(w)) == "none"  # read once

    # "Sent" in the chat only suggests it is done.
    await T.keep(w.row, _msg(5, "Sent!", "Dara Kim", int(w.tg)))
    _answers(w, {"updates": [{"task": 1, "status": "done"}]})
    assert await T.read_group(await _group(w)) == "read"
    assert (
        "1. Send the new price list (for Dara Kim, asked by Sok)"
        in w.ai.await_args.kwargs["prompt"]
    )
    assert (await _one(w))["status"] == "open"
    body, numbered = await T.view_for(w.org, w.user)
    assert (
        "Waiting for you (1)" in body
        and "looks done: confirm?" in body
        and "Next: Send the new price list (for Sok)" in body
    )
    assert all(
        len(b["callback_data"].encode()) <= 64
        for r in T.buttons(numbered)["inline_keyboard"]
        for b in r
    )

    mine = await T.board(w.org, str(w.dara))
    assert mine[0]["column"] == "review" and mine[0]["moves"]["done"] == "set_status"
    assert (
        await T.board(w.org, str(w.other)) == []
        and (await T.board(w.org, str(w.other), everyone=True))[0]["moves"] == {}
    )
    assert await T.is_assignee(
        w.org, task["id"], str(w.dara)
    ) and not await T.is_assignee(w.org, task["id"], str(w.other))

    assert (
        await T.set_status(str(uuid.uuid4()), task["id"], "done", str(w.dara)) is None
    )  # another organization
    assert (await T.set_status(w.org, task["id"], "done", str(w.dara)))[
        "status"
    ] == "done"
    assert "✅ Done (1)" in (await T.view_for(w.org, w.user))[0]


@needs_db
@pytest.mark.asyncio
async def test_people_see_only_groups_they_are_in(world):
    w, T = world, world.T
    await T.keep(w.row, _msg(1, "Someone please call the supplier"))
    # Finished in the same messages: on the list to confirm, not as plain open work.
    _answers(w, {"new": [{"message": 1, "title": "Call the supplier", "done": True}]})
    await T.read_group(await _group(w))
    assert "Nobody has taken (1)" in (await T.view_for(w.org, w.user))[0]
    task = await _one(w)
    assert task["status"] == "open" and task["looks_done_at"]
    tap = SimpleNamespace(
        callback_query=SimpleNamespace(
            data=f"tt:g:{uuid.UUID(task['id']).hex}",
            answer=AsyncMock(),
            edit_message_text=AsyncMock(),
        ),
        effective_chat=SimpleNamespace(id=w.tg),
    )
    w.members.return_value = False
    assert (await T.view_for(w.org, w.user))[0] is None
    await T.on_button(tap, None)
    assert (await _one(w))["status"] == "open"
    w.members.return_value = True
    await T.on_button(tap, None)  # "I'm on it": now it is theirs
    task = await _one(w)
    assert task["status"] == "doing" and task["assignee_user_id"] == str(w.dara)
    assert "You're on it (1)" in tap.callback_query.edit_message_text.await_args.args[0]


async def _english(w, now):
    await w.T._run(
        "INSERT INTO telegram_safety (organization_id, language) VALUES (CAST(:o AS uuid), 'en')",
        o=w.org,
    )
    await w.T._run(
        "UPDATE telegram_groups SET month_since = :t WHERE id = :g",
        t=now - timedelta(days=40),
        g=w.group,
    )


def _at(monkeypatch, T, when):
    monkeypatch.setattr(T, "_now", lambda: when)


@needs_db
@pytest.mark.asyncio
async def test_recaps_go_once_in_the_evening_and_not_when_muted(world, monkeypatch):
    w, T = world, world.T
    friday = datetime(2026, 12, 25, 11, 5, tzinfo=timezone.utc)  # 18:05 in Phnom Penh
    await _english(w, friday)
    _at(monkeypatch, T, friday)
    await T.keep(
        w.row, _msg(1, "Dara Kim fix login", date=friday - timedelta(minutes=5))
    )
    await T.keep(
        w.row, _msg(2, "ok", "Dara Kim", int(w.tg), date=friday - timedelta(minutes=4))
    )
    _answers(
        w, {"new": [{"message": 1, "title": "Fix login", "assignee": "Dara Kim"}]}, {}
    )
    assert (await T.sweep())[
        "recaps"
    ] == 1  # read first, though the messages are only minutes old
    assert (
        w.sent[0][0] == str(w.dara)
        and "Your week" in w.sent[0][1]
        and "Fix login" in w.sent[0][1]
        and w.sent[0][2]
    )
    assert (await T.sweep())["recaps"] == 0
    for when in (
        friday + timedelta(hours=14),
        friday + timedelta(days=2),
    ):  # Saturday morning, Sunday evening
        _at(monkeypatch, T, when)
        assert (await T.sweep())["recaps"] == 0
    _at(monkeypatch, T, friday + timedelta(days=3))
    await T._run("UPDATE telegram_recaps SET muted = true WHERE user_id = :u", u=w.dara)
    assert (await T.sweep())["recaps"] == 0
    await T._run(
        "UPDATE telegram_recaps SET muted = false WHERE user_id = :u", u=w.dara
    )
    assert (
        (await T.sweep())["recaps"] == 1
        and "🌆 Today · Mon 28 Dec" in w.sent[-1][1]
        and "waiting 3 days" in w.sent[-1][1]
    )


@needs_db
@pytest.mark.asyncio
async def test_no_credits_bad_answers_and_old_messages(world):
    from src.modules.telegram import chat_ai

    w, T = world, world.T
    await T.keep(w.row, _msg(1, "please fix it"))
    w.ai.return_value = (None, chat_ai.NO_CREDITS)
    assert (
        await T.read_group(await _group(w)) == "no_credits"
        and (await _group(w))["waiting"] == 1
    )
    w.ai.return_value = ("not json", None)
    assert [await T.read_group(await _group(w)) for _ in range(3)] == [
        "failed",
        "failed",
        "read",
    ]
    # Told 20 days ago: what was sent before keeps its seven days, what came after has a month.
    await T.keep(w.row, _msg(2, "before the notice", ago=timedelta(days=21)))
    await T.keep(w.row, _msg(3, "two weeks ago", ago=timedelta(days=14)))
    await T.sweep()
    left = (
        "SELECT message_id FROM telegram_group_messages WHERE group_id = :g ORDER BY 1"
    )
    assert [r["message_id"] for r in await T._rows(left, g=w.group)] == [1, 3]
    # Never told (Telegram refused the notice): still seven days.
    w.posted.return_value = None
    await T._run(
        "UPDATE telegram_groups SET month_since = NULL WHERE id = :g", g=w.group
    )
    await T.sweep()
    assert [
        r["message_id"]
        for r in await T._rows(
            "SELECT message_id FROM telegram_group_messages WHERE group_id = :g",
            g=w.group,
        )
    ] == [1]
    await T.forget(w.group)
    assert not await T._rows(
        "SELECT 1 FROM telegram_group_messages WHERE group_id = :g", g=w.group
    )


@needs_db
@pytest.mark.asyncio
async def test_recap_and_summary_in_the_group(world):
    from src.modules.telegram import recaps as R

    w, T = world, world.T
    await _english(w, datetime.now(timezone.utc))
    say = SimpleNamespace(reply_text=AsyncMock())
    said = lambda: say.reply_text.await_args.args[0]  # noqa: E731
    await T.on_group_command(w.row, say, "recap", "")
    assert "Nothing to recap" in said() and not w.ai.await_count
    await T.keep(w.row, _msg(1, "old news", ago=timedelta(days=3)))
    await T.keep(w.row, _msg(2, "Rith, call the bank", ago=timedelta(minutes=5)))
    task = {"new": [{"message": 2, "title": "Call the bank", "assignee": "Rith"}]}
    note = {
        "gist": "They planned the bank <visit>.",
        "decided": [{"message": 1, "text": "Go on Monday"}],
    }
    _answers(w, task, note)
    await T.on_group_command(w.row, say, "recap", "")
    first = said()
    assert "🌆 Today" in first and "📝 They planned the bank &lt;visit&gt;." in first
    assert (
        "Other people's tasks</b> (1)" in first
        and "for Rith" in first
        and "Go on Monday" in first
    )
    row = say.reply_text.await_args.kwargs["reply_markup"].inline_keyboard[0]
    assert [b.callback_data for b in row] == ["tr:g:d:", "tr:g:w:", "tr:g:m:"]
    assert row[0].text.startswith("✅")

    # The other name is the same command, and nothing new was written: no AI, no refusal.
    await T.on_group_command(w.row, say, "summary", "")
    assert said() == first and w.ai.await_count == 2
    # The week reaches further back, so it reads once more; a button changes the message in place.
    _answers(
        w, {"gist": "A week of news.", "results": [{"message": 1, "text": "Moved in"}]}
    )
    tap = SimpleNamespace(
        callback_query=SimpleNamespace(
            data="tr:g:w:", answer=AsyncMock(), edit_message_text=AsyncMock()
        ),
        effective_chat=SimpleNamespace(id=w.chat, type="supergroup"),
    )
    await R.on_button(tap, None)
    week = tap.callback_query.edit_message_text.await_args.args[0]
    assert "🗓 This week" in week and "Moved in" in week and w.ai.await_count == 3
    await T.on_group_command(
        SimpleNamespace(**{**vars(w.row), "recap": False}), say, "summary", ""
    )
    assert "are off" in said()


@needs_db
@pytest.mark.asyncio
async def test_the_switch_the_group_and_the_board_endpoint(world, monkeypatch):
    from fastapi import HTTPException

    from src.modules.telegram import auth, groups as G, tasks_router as R

    w, T = world, world.T
    bot = SimpleNamespace(
        id=1,
        username="aicser_bot",
        send_message=AsyncMock(),
        get_chat_member=AsyncMock(return_value=SimpleNamespace(status="administrator")),
        get_me=AsyncMock(
            return_value=SimpleNamespace(can_read_all_group_messages=False)
        ),
    )
    monkeypatch.setattr(G, "_bot", lambda: bot)

    async def post(mid, said):
        m = _msg(mid, said)
        await G.on_group_message(
            SimpleNamespace(
                effective_message=m,
                effective_chat=SimpleNamespace(id=w.chat, type="supergroup"),
                edited_message=None,
            ),
            SimpleNamespace(bot=bot),
        )

    async def saved():
        return len(
            await T._rows(
                "SELECT 1 FROM telegram_group_messages WHERE group_id = :g", g=w.group
            )
        )

    await post(1, "call the bank please")
    assert await saved() == 1
    assert (await G.update(w.org, str(w.group), {"recap": False}))[
        "recap"
    ] is False and await saved() == 0
    await post(2, "not saved")
    assert await saved() == 0 and not bot.send_message.await_count
    assert (await G.update(w.org, str(w.group), {"recap": True}))[
        "recap"
    ] is True and bot.send_message.await_count == 1
    await post(3, "call the bank please")
    _answers(w, {"new": [{"message": 1, "title": "Call the bank"}]})
    await T.read_group(await _group(w))
    task_id = uuid.UUID((await _one(w))["id"])

    async def caller(_token, _org):
        return SimpleNamespace(organization_id=w.org, user_id=w.dara)

    monkeypatch.setattr(R, "_caller", caller)
    admin = AsyncMock(return_value=False)
    monkeypatch.setattr(auth, "is_org_admin", admin)
    with pytest.raises(HTTPException) as no:
        await R.move_task(
            task_id, R.MoveBody(column="done"), token={}, x_organization_id=None
        )
    assert no.value.status_code == 403
    admin.return_value = True
    assert (
        await R.move_task(
            task_id, R.MoveBody(column="done"), token={}, x_organization_id=None
        )
    )["status"] == "done"
    await G.bot_left(w.chat)
    assert await saved() == 0 and (await _one(w))["title"] == "Call the bank"
