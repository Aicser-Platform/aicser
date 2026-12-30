"""Telegram groups: when the bot answers, which assistants may answer where, and what it says when it can't."""

import uuid
from types import SimpleNamespace

import pytest

from src.modules.telegram import groups as G

BOT_ID = 4242


def _msg(text="", reply_from=None):
    replies = []

    async def reply_text(body, **kw):
        replies.append(body)

    reply = SimpleNamespace(from_user=SimpleNamespace(id=reply_from)) if reply_from else None
    return SimpleNamespace(text=text, caption=None, reply_to_message=reply, migrate_to_chat_id=None,
                           reply_text=reply_text, replies=replies)


def test_the_bot_answers_when_named_or_replied_to_and_drops_its_name():
    assert G.addressed(_msg("@AicserBot what were sales?"), "AicserBot", BOT_ID) == "what were sales?"
    assert G.addressed(_msg("what were sales @aicserbot"), "AicserBot", BOT_ID) == "what were sales"
    assert G.addressed(_msg("and last month?", reply_from=BOT_ID), "AicserBot", BOT_ID) == "and last month?"
    assert G.addressed(_msg("people talking among themselves"), "AicserBot", BOT_ID) is None
    assert G.addressed(_msg("hi @AicserBotFan"), "AicserBot", BOT_ID) is None


def test_only_internal_groups_take_organization_and_project_assistants():
    assert G.audiences_for(SimpleNamespace(internal=False)) == ("public",)
    assert set(G.audiences_for(SimpleNamespace(internal=True))) == {"public", "organization", "project"}


def test_the_group_rule_sends_personal_things_to_a_direct_message():
    line = G.group_instructions("https://t.me/AicserBot")
    assert "everyone in it reads your reply" in line and "https://t.me/AicserBot" in line


class _Db:
    def __init__(self, assistant):
        self.assistant = assistant

    async def get(self, _model, _id):
        return self.assistant


def _assistant(audience, org, project=None, published=True):
    return SimpleNamespace(is_deleted=False, organization_id=org, project_id=project, published_audience=audience,
                           published_config={"name": "Help"} if published else None)


@pytest.mark.asyncio
async def test_assistant_rules_for_a_group():
    org, project = uuid.uuid4(), uuid.uuid4()
    outside = SimpleNamespace(organization_id=org, project_id=None)
    aid = str(uuid.uuid4())
    await G._check_assistant(_Db(_assistant("public", org)), outside, aid, internal=False)
    with pytest.raises(G.GroupError, match="internal"):
        await G._check_assistant(_Db(_assistant("organization", org)), outside, aid, internal=False)
    await G._check_assistant(_Db(_assistant("organization", org)), outside, aid, internal=True)
    with pytest.raises(G.GroupError, match="one project"):
        await G._check_assistant(_Db(_assistant("project", org, project)), outside, aid, internal=True)
    await G._check_assistant(_Db(_assistant("project", org, project)), SimpleNamespace(organization_id=org, project_id=project),
                             aid, internal=True)
    with pytest.raises(G.GroupError, match="Publish"):
        await G._check_assistant(_Db(_assistant("public", org, published=False)), outside, aid, internal=False)
    with pytest.raises(G.GroupError, match="not found"):
        await G._check_assistant(_Db(_assistant("public", uuid.uuid4())), outside, aid, internal=False)


def _update(message, chat_id=-100123):
    return SimpleNamespace(effective_message=message, effective_chat=SimpleNamespace(id=chat_id, type="supergroup"))


def _context():
    async def send_chat_action(**kw):
        pass

    return SimpleNamespace(bot=SimpleNamespace(username="AicserBot", id=BOT_ID, send_chat_action=send_chat_action))


@pytest.mark.asyncio
async def test_an_unconnected_group_hears_how_to_connect_once(monkeypatch):
    async def find(_chat):
        return None

    monkeypatch.setattr(G, "find", find)
    monkeypatch.setattr(G, "_dm_button", lambda: None)
    monkeypatch.setattr(G, "_NOT_CONNECTED_SAID", {})
    first, second = _msg("@AicserBot hi"), _msg("@AicserBot hello?")
    await G.on_group_message(_update(first), _context())
    await G.on_group_message(_update(second), _context())
    assert len(first.replies) == 1 and "isn't connected" in first.replies[0]
    assert second.replies == []


@pytest.mark.asyncio
async def test_without_an_assistant_it_points_to_a_direct_message_and_never_answers_as_someone(monkeypatch):
    row = SimpleNamespace(status="on", answer="mentions", recap=False, assistant_id=None)

    async def find(_chat):
        return row

    async def never(*a, **k):
        raise AssertionError("must not answer")

    monkeypatch.setattr(G, "find", find)
    monkeypatch.setattr(G, "ask", never)
    monkeypatch.setattr(G, "_dm_button", lambda: None)
    m = _msg("@AicserBot my sales this month?")
    await G.on_group_message(_update(m), _context())
    assert "message me directly" in m.replies[0]


@pytest.mark.asyncio
async def test_a_group_turned_off_stays_quiet_and_unnamed_messages_are_left_alone(monkeypatch):
    rows = {"off": SimpleNamespace(status="off", answer="mentions", recap=False, assistant_id=uuid.uuid4()),
            "on": SimpleNamespace(status="on", answer="mentions", recap=False, assistant_id=uuid.uuid4())}
    which = {"k": "off"}

    async def find(_chat):
        return rows[which["k"]]

    async def never(*a, **k):
        raise AssertionError("must not answer")

    monkeypatch.setattr(G, "find", find)
    monkeypatch.setattr(G, "ask", never)
    m = _msg("@AicserBot hi")
    await G.on_group_message(_update(m), _context())
    which["k"] = "on"
    plain = _msg("lunch?")
    await G.on_group_message(_update(plain), _context())
    assert m.replies == [] and plain.replies == []


@pytest.mark.asyncio
async def test_a_connected_group_gets_the_assistants_answer(monkeypatch):
    row = SimpleNamespace(status="on", answer="all", recap=False, assistant_id=uuid.uuid4(), id=uuid.uuid4())

    async def find(_chat):
        return row

    async def ask(r, question):
        assert r is row and question == "opening hours?"
        return {"text": "9 to 5.", "chart": None}

    monkeypatch.setattr(G, "find", find)
    monkeypatch.setattr(G, "ask", ask)
    m = _msg("opening hours?")
    await G.on_group_message(_update(m), _context())
    assert m.replies == ["9 to 5."]
