"""Asking the workspace from Telegram: the web's modes and entry point, and answers people can read."""

from __future__ import annotations

import re
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(
    not is_ee_enabled(), reason="Telegram is enterprise-only"
)


def _user():
    return SimpleNamespace(
        id="00000000-0000-4000-8000-000000000001",
        timezone="Asia/Phnom_Penh",
        email=None,
        telegram_status="connected",
    )


# ── Formatting ─────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "said, shown",
    [
        ("There are **4** open disputes.", "There are <b>4</b> open disputes."),
        (
            "_Based on records (status: Open)._",
            "<i>Based on records (status: Open).</i>",
        ),
        ("## Sales by region", "<b>Sales by region</b>"),
        ("- one\n  - *two*", "• one\n  • <i>two</i>"),
        ("Use `a_b` & <b>", "Use <code>a_b</code> &amp; &lt;b&gt;"),
        ("loan_status_code and 2 * 3 * 4", "loan_status_code and 2 * 3 * 4"),
        (
            "[Open **it**](https://x.com/a_b_c)",
            '<a href="https://x.com/a_b_c">Open <b>it</b></a>',
        ),
        ("[Chart](/charts/1)", "Chart"),
        ("```sql\nSELECT **1** < 2\n```", "<pre>SELECT **1** &lt; 2</pre>"),
        ("a\n\n---\n\nb", "a\n\nb"),
        ("ចំនួន **៤** ករណី", "ចំនួន <b>៤</b> ករណី"),
    ],
)
def test_markdown_becomes_what_telegram_shows(said, shown):
    from src.modules.telegram.formatting import to_html

    assert to_html(said) == shown


def test_tables_fit_a_phone_or_become_a_list():
    from src.modules.telegram.formatting import to_html

    assert to_html("| Bank | Loans |\n|---|---:|\n| ABA | 4 |").startswith(
        "<pre>Bank  Loans\n─"
    )
    wide = (
        "| Customer | Address | Total |\n|---|---|---|\n| **Dara** | "
        + "x" * 60
        + " | 5 |"
    )
    assert to_html(wide) == f"• <b>Dara</b> · Address: {'x' * 60} · Total: 5"


def test_long_answers_are_cut_between_paragraphs_and_keep_every_word():
    from src.modules.telegram.formatting import PIECE, pieces, to_html

    text = "\n\n".join(f"**Part {n}** " + "word " * 120 for n in range(20))
    text += "\n\n```\n" + "row\n" * 1500 + "```\n\n" + "y" * 9000
    parts = pieces(text)
    assert all(len(p) <= PIECE + 10 for p in parts) and len(parts) > 5
    joined = " ".join(parts)
    for word, times in (("word", 2400), ("row", 1500)):
        assert len(re.findall(rf"\b{word}\b", joined)) == times
    assert joined.count("y") == 9000
    for part in parts:
        shown = to_html(part)
        assert shown.count("<pre>") == shown.count("</pre>") and "```" not in shown


@pytest.mark.asyncio
async def test_words_arrive_even_when_telegram_refuses_the_formatting():
    from telegram.error import BadRequest

    from src.modules.telegram import formatting as F

    message = SimpleNamespace(
        reply_text=AsyncMock(side_effect=[BadRequest("can't parse"), "sent"])
    )
    assert await F.reply(message, "**4** open") == "sent"
    assert message.reply_text.await_args.args[0] == "4 open"


# ── Modes ──────────────────────────────────────────────────────────────────────────────────


def test_choices_from_the_menus_before_become_the_webs_modes():
    from src.modules.telegram.constants import (
        MODES,
        OLD_BUTTONS,
        brought_up_to_date,
        mode_of,
    )

    assert list(MODES) == ["auto", "conversational", "standard", "agent"]
    assert set(OLD_BUTTONS.values()) <= set(MODES)
    for saved, mode in (
        ({}, "auto"),
        ({"analysis_mode": "standard", "mode_label": "💬 Chat"}, "auto"),
        (
            {
                "analysis_mode": "standard",
                "mode_label": "🔮 Predictive",
                "analytics_type": "predictive",
            },
            "standard",
        ),
        (
            {"analysis_mode": "executive_report", "mode_label": "📋 Executive Report"},
            "standard",
        ),
        ({"analysis_mode": "agent", "mode_label": "🤖 Agent (does the work)"}, "agent"),
        ({"analysis_mode": "conversational"}, "conversational"),
    ):
        brought_up_to_date(saved)
        assert mode_of(saved) == mode and "analytics_type" not in saved
    old = {
        "model": "openrouter_gpt6_luna",
        "model_label": "⚡ GPT-6 Luna",
        "conv_title": "Selected Conversation",
    }
    brought_up_to_date(old)
    assert not old["model"] and "conv_title" not in old


def test_agent_only_when_chosen():
    from src.modules.telegram.agent_chat import wants_agent

    assert not wants_agent({}, True) and not wants_agent(
        {"analysis_mode": "auto"}, True
    )
    assert wants_agent({"analysis_mode": "agent"}, True)
    assert not wants_agent({"analysis_mode": "agent"}, False)


@pytest.mark.asyncio
async def test_the_mode_menu_shows_what_is_on_and_what_the_plan_lacks(monkeypatch):
    from src.modules.telegram import agent_chat, screens

    monkeypatch.setattr(agent_chat, "entitled", AsyncMock(return_value=False))
    message = SimpleNamespace(reply_text=AsyncMock())
    await screens.render_mode_selection(message, SimpleNamespace(user_data={}), _user())
    rows = message.reply_text.await_args.kwargs["reply_markup"].inline_keyboard
    labels = {b.callback_data: b.text for r in rows for b in r}
    assert labels["mode:auto"].startswith("✅") and labels["mode:agent"].startswith(
        "🔒"
    )


@pytest.mark.asyncio
async def test_models_are_the_ones_the_web_offers(monkeypatch):
    from ee.modules.ai.services import model_access
    from src.modules.telegram import screens

    long_id = "byok_" + "m" * 80
    choices = AsyncMock(
        return_value={"models": [{"id": long_id, "name": "Mine"}, {"id": "auto"}]}
    )
    monkeypatch.setattr(model_access, "choices", choices)
    context = SimpleNamespace(user_data={"org_id": "o", "model": long_id})
    message = SimpleNamespace(reply_text=AsyncMock())
    await screens.render_model_selection(message, context, _user())
    rows = message.reply_text.await_args.kwargs["reply_markup"].inline_keyboard
    assert [r[0].text for r in rows[:-1]] == ["✨ Best available", "✅ Mine"]
    assert all(len(b.callback_data.encode()) <= 64 for r in rows for b in r)


# ── Asking ─────────────────────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_a_question_goes_through_the_webs_entry_point_as_the_person(monkeypatch):
    from ee.modules.ai import api_streaming
    from src.modules.telegram import asking

    ask = AsyncMock(return_value={"analysis": "4"})
    monkeypatch.setattr(api_streaming, "analyze_unified", ask)
    chosen = {"org_id": "o1", "proj_id": "p1", "data_source_id": "d1", "model": None}
    assert await asking.answer(_user(), chosen, "How many?", "c1") == {"analysis": "4"}
    sent = ask.await_args.kwargs
    request = sent["request"]
    assert (request.analysis_mode, request.analytics_type) == ("auto", None)
    assert (request.data_source_id, request.project_id, request.conversation_id) == (
        "d1",
        "p1",
        "c1",
    )
    # Claimed, not proven: the route checks they belong to it.
    assert (
        request.organization_id == "o1"
        and "organization_id" not in sent["current_token"]
    )
    assert sent["stream"] is False and sent["current_token"]["id"] == _user().id


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "status, detail, words, code",
    [
        (
            422,
            {"code": "needs_data_source", "message": "Pick a data source."},
            "Pick a data",
            "needs_data_source",
        ),
        (
            403,
            {"code": "data_source_access_denied", "reason": "row 5"},
            "don't have access",
            "data_source_access_denied",
        ),
        (
            429,
            {"error": "ai_credits_exhausted", "message": "No credits left."},
            "No credits",
            "ai_credits_exhausted",
        ),
        (429, "Rate limit exceeded", "Ask again in a minute", ""),
    ],
)
async def test_a_refusal_is_said_in_words(monkeypatch, status, detail, words, code):
    from fastapi import HTTPException

    from ee.modules.ai import api_streaming
    from src.modules.telegram import asking

    monkeypatch.setattr(
        api_streaming,
        "analyze_unified",
        AsyncMock(side_effect=HTTPException(status, detail=detail)),
    )
    with pytest.raises(asking.Refused) as said:
        await asking.answer(_user(), {}, "How many?", "c1")
    assert words in str(said.value) and said.value.code == code


@pytest.mark.asyncio
async def test_an_answer_comes_with_the_next_questions(monkeypatch):
    from src.modules.telegram import asking

    message = SimpleNamespace(reply_text=AsyncMock(), reply_photo=AsyncMock())
    await asking.send(
        message,
        {
            "analysis": "There are **4** open disputes.",
            "insights": [{"title": "Old cases", "what": "3 are older than 90 days"}],
            "follow_up_questions": [
                "Which are oldest?",
                {"label": "By branch", "goal": "Show them by branch"},
            ],
        },
    )
    text, kw = (
        message.reply_text.await_args.args[0],
        message.reply_text.await_args.kwargs,
    )
    assert "<b>4</b>" in text and "<b>Old cases</b>: 3 are older" in text
    buttons = [r[0] for r in kw["reply_markup"].inline_keyboard]
    assert [b.text for b in buttons] == ["Which are oldest?", "By branch"]
    assert asking.next_question(buttons[1].callback_data) == "Show them by branch"
    assert (
        asking.next_question("next:gone:0") is None
        and asking.next_question("next:x") is None
    )
    message.reply_photo.assert_not_awaited()


@pytest.fixture
def talk(monkeypatch):
    """The person's chat with the bot, up to where the question is answered."""
    from src.modules.telegram import agent_chat, asking, auth, handlers, shop_chat
    from src.shared import integration_access

    w = SimpleNamespace(data={"proj_id": "p", "org_id": "o", "conversation_id": "c"})
    w.answered = AsyncMock(return_value=False)
    w.shop = AsyncMock(return_value=False)
    w.answer = AsyncMock(return_value={"analysis": "4"})
    w.agent = AsyncMock()
    monkeypatch.setattr(
        handlers, "get_user_by_chat_id", AsyncMock(return_value=_user())
    )
    monkeypatch.setattr(
        handlers, "get_or_create_conversation", AsyncMock(return_value="c")
    )
    monkeypatch.setattr(handlers, "persist_messages", AsyncMock())
    monkeypatch.setattr(handlers, "save_telegram_context", AsyncMock())
    monkeypatch.setattr(auth, "get_user_org_id", AsyncMock(return_value="o"))
    monkeypatch.setattr(integration_access, "allowed", AsyncMock(return_value=True))
    monkeypatch.setattr(shop_chat, "handle_text", w.shop)
    w.keeps = SimpleNamespace(
        name="Dara Mart", data_source_id="books", organization_id="o", project_id=None
    )
    monkeypatch.setattr(
        shop_chat,
        "shop_for",
        AsyncMock(side_effect=lambda _u: (w.keeps, None, None) if w.keeps else None),
    )
    monkeypatch.setattr(agent_chat, "answered", w.answered)
    monkeypatch.setattr(agent_chat, "entitled", AsyncMock(return_value=True))
    monkeypatch.setattr(agent_chat, "ask", w.agent)
    monkeypatch.setattr(asking, "answer", w.answer)
    w.message = SimpleNamespace(chat_id=1, reply_text=AsyncMock())
    w.query = SimpleNamespace(
        data="", answer=AsyncMock(), edit_message_text=AsyncMock(), message=w.message
    )
    w.message.edit_text = AsyncMock()
    w.query.edit_message_reply_markup = AsyncMock()
    w.update = SimpleNamespace(
        effective_message=w.message, message=None, callback_query=w.query
    )
    w.context = SimpleNamespace(user_data=w.data, bot=None)
    w.said = lambda: [
        c.args[0] if c.args else c.kwargs["text"]
        for c in w.message.reply_text.await_args_list
    ]
    return w


@pytest.mark.asyncio
async def test_auto_answers_and_agent_works_only_when_chosen(talk):
    from src.modules.telegram import handlers

    await handlers._ask(talk.update, talk.context, "How many?")
    assert "4" in talk.said()
    talk.agent.assert_not_awaited()
    talk.query.data = "mode:agent"
    await handlers.button_callback(talk.update, talk.context)
    await handlers._ask(talk.update, talk.context, "Make a report")
    talk.agent.assert_awaited_once()
    # A button of the old menu still does something sensible.
    talk.query.data = "mode_predictive"
    await handlers.button_callback(talk.update, talk.context)
    assert talk.data["analysis_mode"] == "standard"


@pytest.mark.asyncio
async def test_a_waiting_task_is_answered_in_any_mode(talk):
    from src.modules.telegram import handlers

    talk.answered.return_value = True
    await handlers._ask(talk.update, talk.context, "the second one")
    talk.answer.assert_not_awaited()


@pytest.mark.asyncio
async def test_a_tapped_next_question_is_asked_not_recorded_in_the_shop(talk):
    from src.modules.telegram import asking, handlers

    talk.query.data = asking.next_rows(["Which are oldest?"])[0][0]["callback_data"]
    await handlers.button_callback(talk.update, talk.context)
    assert talk.answer.await_args.args[2] == "Which are oldest?"
    talk.shop.assert_not_awaited()


def _bar(call):
    markup = call.kwargs["reply_markup"]
    return [
        b.text for row in markup.keyboard for b in row
    ], markup.input_field_placeholder


async def _write(talk, text):
    from src.modules.telegram import handlers

    talk.message.text, talk.message.reply_to_message = text, None
    talk.update.message = talk.message
    await handlers.handle_message(talk.update, talk.context)


@pytest.fixture
def no_customer(monkeypatch):
    from src.modules.telegram import storefront_chat

    monkeypatch.setattr(storefront_chat, "session", AsyncMock(return_value=None))


@pytest.mark.asyncio
async def test_what_is_written_goes_only_to_the_place_the_person_is_in(
    talk, no_customer
):
    """A question about loans went to the shop, which said it couldn't answer from its books."""
    question = "How many borrowers have active loans with 3 or more lenders?"
    await _write(talk, question)
    talk.shop.assert_not_awaited()
    assert talk.answer.await_args.args[2] == question

    talk.shop.return_value = True
    await _write(talk, "🏪 My shop")
    labels, hint = _bar(talk.message.reply_text.await_args)
    assert "✅ My shop" in labels and "💼 Workspace" in labels and "shop" in hint
    talk.answer.reset_mock()
    await _write(talk, "sold 3 Coke")
    talk.shop.assert_awaited_once()
    talk.answer.assert_not_awaited()
    assert (
        talk.answered.await_count == 1
    )  # an Agent task doesn't take what was written in the shop

    await _write(talk, "💼 Workspace")
    labels, _ = _bar(talk.message.reply_text.await_args)
    assert "✅ Workspace" in labels


@pytest.mark.asyncio
async def test_a_shop_question_its_figures_cannot_answer_is_asked_about_the_shops_books(
    talk,
):
    from src.modules.telegram import handlers

    talk.data.update(place="shop", data_source_id="loans")
    await handlers._ask(talk.update, talk.context, "Which product grows fastest?")
    assert talk.answer.await_args.args[1]["data_source_id"] == "books"
    assert talk.data["data_source_id"] == "loans"  # the Workspace keeps its own


@pytest.mark.asyncio
async def test_a_sale_written_in_the_workspace_is_asked_about_not_lost(talk):
    from src.modules.telegram import handlers

    await handlers._ask(talk.update, talk.context, "sold 20 Coke 10000")
    talk.answer.assert_not_awaited()
    talk.shop.assert_not_awaited()
    row = talk.message.reply_text.await_args.kwargs["reply_markup"].inline_keyboard[0]
    talk.shop.return_value = True
    talk.query.data = row[0].callback_data
    await handlers.button_callback(talk.update, talk.context)
    assert talk.shop.await_args.args[3] == "sold 20 Coke 10000"
    assert talk.data["place"] == "work"
    await handlers.button_callback(
        talk.update, talk.context
    )  # tapped twice: recorded once
    talk.shop.assert_awaited_once()


def test_only_entries_look_like_a_sale():
    from src.modules.telegram.places import like_a_sale

    for text in (
        "sold 20 Coke 10000",
        "Dara paid 3000 by ABA",
        "Bought 5 rice",
        "លក់ កូកា ២០",
    ):
        assert like_a_sale(text), text
    for text in (
        "How many loans were paid in 2025?",
        "Total sold by region in 2025?",
        "sold units by region",
        "show loans paid in 2025",
        "Top 5 borrowers",
    ):
        assert not like_a_sale(text), text


@pytest.mark.asyncio
async def test_people_start_where_they_work(talk):
    from src.modules.telegram.places import place_of

    assert await place_of(_user(), {"proj_id": "p"}) == "work"
    assert await place_of(_user(), {}) == "shop"  # the shop is all they use here
    talk.keeps = None
    assert await place_of(_user(), {}) == "work"
    # Without a shop, "sold …" is an ordinary question.
    from src.modules.telegram import handlers

    await handlers._ask(talk.update, talk.context, "sold 20 Coke 10000")
    talk.answer.assert_awaited_once()


@pytest.mark.asyncio
async def test_choosing_data_is_all_it_takes_to_ask(talk):
    from src.modules.telegram import places

    talk.data.update(
        data_source_id="d", ds_name="8 files", proj_name="CBC", conv_title="Old"
    )
    await places.new_chat(talk.message, _user(), talk.data)
    assert "conversation_id" not in talk.data
    assert "CBC › 8 files" in talk.said()[-1]
    assert _bar(talk.message.reply_text.await_args)[1] == "Ask about 8 files"


@pytest.mark.asyncio
async def test_a_past_chat_shows_what_was_said(monkeypatch):
    from ee.modules.chats.conversations.service import ConversationService
    from src.modules.telegram.handlers import _get_conversation_display

    rows = [
        SimpleNamespace(created_at=2, query=None, answer="There are **4**."),
        SimpleNamespace(created_at=1, query="How many?", answer=None),
    ]
    monkeypatch.setattr(
        ConversationService,
        "get_conversation",
        AsyncMock(return_value=SimpleNamespace(messages=rows)),
    )
    said = await _get_conversation_display("c")
    assert said.index("How many?") < said.index("There are 4.")


@pytest.mark.asyncio
async def test_without_data_the_person_is_offered_a_way_on(talk):
    from src.modules.telegram import asking, handlers

    talk.answer.side_effect = asking.Refused("Pick a data source.", "needs_data_source")
    await handlers._ask(talk.update, talk.context, "Sales?")
    rows = talk.message.reply_text.await_args.kwargs["reply_markup"].inline_keyboard
    assert [b.callback_data for b in rows[0]] == ["nav_data", "mode:auto"]


@pytest.mark.asyncio
async def test_auto_hands_work_to_the_agent_as_on_the_web(talk):
    from src.modules.telegram import handlers

    talk.answer.return_value = {
        "analysis": "Agent is taking it on.",
        "execution_metadata": {"agent_handoff": {"goal": "Build a dashboard"}},
    }
    await handlers._ask(talk.update, talk.context, "Build a dashboard and share it")
    assert talk.agent.await_args.args[3] == "Build a dashboard"
    assert (
        talk.agent.await_args.kwargs["recorded"]
        and "Agent is taking it on." not in talk.said()
    )


@pytest.mark.asyncio
async def test_the_agent_plan_check_takes_an_organization(monkeypatch):
    """It was wrapped as a workflow step, so every Auto question for the Agent failed."""
    from ee.modules.ai.nodes.supervisor_node import _agent_entitled
    from src.modules.pricing import feature_gate

    monkeypatch.setattr(
        feature_gate, "org_has_plan_feature", AsyncMock(return_value=True)
    )
    assert await _agent_entitled("00000000-0000-4000-8000-000000000002") is True
    assert await _agent_entitled(None) is False


# ── Several data sources together ──────────────────────────────────────────────────────────


def test_one_or_several_sources_are_named_for_the_person():
    from src.modules.telegram.asking import choose_data

    ud = {}
    choose_data(ud, [("a", "Loans")])
    assert (ud["data_source_id"], ud["ds_ids"], ud["ds_name"]) == ("a", None, "Loans")
    choose_data(ud, [("a", "Loans"), ("b", "Rates")])
    assert (ud["data_source_id"], ud["ds_ids"], ud["ds_name"]) == (
        "a",
        ["a", "b"],
        "Loans, Rates",
    )
    choose_data(ud, [(x, x) for x in "abcde"])
    assert ud["ds_name"] == "a, b + 3 more"
    choose_data(ud, [])
    assert not (ud["data_source_id"] or ud["ds_ids"] or ud["ds_name"])


@pytest.mark.asyncio
async def test_ticking_several_sources(talk, monkeypatch):
    from contextlib import asynccontextmanager

    from src.modules.telegram import asking, handlers

    a, b = (
        "00000000-0000-4000-8000-00000000000a",
        "00000000-0000-4000-8000-00000000000b",
    )
    talk.data.update(proj_id="00000000-0000-4000-8000-00000000000c", place="work")
    asking.choose_data(talk.data, [(a, "Loans")])

    @asynccontextmanager
    async def rows():
        found = SimpleNamespace(all=lambda: [(b, "Rates"), (a, "Loans")])
        yield SimpleNamespace(execute=AsyncMock(return_value=found))

    shown, link = AsyncMock(), AsyncMock(
        side_effect=asking.Refused("Rates has no tables yet.")
    )
    monkeypatch.setattr(handlers, "async_session", rows)
    monkeypatch.setattr(handlers, "render_datasources", shown)
    monkeypatch.setattr(asking, "can_combine", AsyncMock(return_value=True))
    monkeypatch.setattr(asking, "together", link)

    async def tap(what):
        talk.query.data = f"dsm:{what}"
        await handlers.button_callback(talk.update, talk.context)

    await tap("start")
    assert talk.data["ds_pick"] == [a]  # starts from what is chosen now
    await tap(a)
    await tap("done")
    assert "at least one" in shown.await_args.kwargs["note"]
    await tap(b)
    await tap(a)
    await tap("done")
    assert (
        shown.await_args.kwargs["note"] == "Rates has no tables yet."
    )  # said in the list, ticks kept
    assert talk.data["ds_ids"] is None and talk.data["ds_pick"] == [b, a]
    link.side_effect = None
    await tap("done")
    assert talk.data["ds_ids"] == [b, a] and "ds_pick" not in talk.data
    assert "Rates, Loans" in talk.said()[-1]


@pytest.mark.asyncio
async def test_several_sources_need_the_plan(talk, monkeypatch):
    from src.modules.telegram import asking, handlers

    monkeypatch.setattr(asking, "can_combine", AsyncMock(return_value=False))
    talk.query.data = "dsm:start"
    await handlers.button_callback(talk.update, talk.context)
    assert "Pro plan" in talk.said()[-1] and "ds_pick" not in talk.data


@pytest.mark.asyncio
async def test_a_question_reads_every_chosen_source(talk, monkeypatch):
    from ee.modules.ai import api_streaming
    from src.modules.telegram import asking, handlers

    chosen = {"data_source_id": "a", "ds_ids": ["a", "b"]}
    # The Agent takes one source: the set they become.
    talk.data.update(chosen, analysis_mode="agent", place="work")
    monkeypatch.setattr(asking, "together", AsyncMock(return_value="linked"))
    await handlers._ask(talk.update, talk.context, "Compare them")
    assert talk.agent.await_args.kwargs["data_source_id"] == "linked"
    monkeypatch.undo()

    ask = AsyncMock(return_value={})
    monkeypatch.setattr(api_streaming, "analyze_unified", ask)
    await asking.answer(_user(), chosen, "Compare them", "c1")
    assert ask.await_args.kwargs["request"].selected_data_source_ids == ["a", "b"]
