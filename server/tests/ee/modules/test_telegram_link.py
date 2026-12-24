"""Linking Telegram from the website: people whose users.user_id isn't their users.id (signed up with email),
one Telegram chat for one Aicser account, and names with Markdown characters in them."""

import uuid
from types import SimpleNamespace

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(not is_ee_enabled(), reason="Telegram is enterprise-only (AISER_EDITION=enterprise)")


@pytest.fixture
async def db(monkeypatch):
    """A private SQLite copy of users / roles / user_roles, used by the Telegram auth and screens modules."""
    pytest.importorskip("aiosqlite")
    from sqlalchemy import JSON, Column, Enum, MetaData, Table, Uuid
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

    from src.modules.authentication.rbac.models import Role, UserRole
    from src.modules.telegram import auth, router, screens
    from src.modules.user.models import User

    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    schema = MetaData()
    models = (User, Role, UserRole)
    named = {fk.target_fullname.split(".")[0] for m in models for fk in m.__table__.foreign_keys}
    for name in named - {m.__tablename__ for m in models}:
        Table(name, schema, Column("id", Uuid, primary_key=True))
    for model in models:
        for column in model.__table__.to_metadata(schema).columns:
            column.server_default = None
            if isinstance(column.type, JSON):
                column.type = JSON()
            if isinstance(column.type, Enum):
                column.type.create_constraint = False
    async with engine.begin() as conn:
        await conn.run_sync(schema.create_all)
    make = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    monkeypatch.setattr(auth, "async_session", make)
    monkeypatch.setattr(screens, "async_session", make)
    tokens = {}

    async def consume(token):
        return tokens.pop(token, None)

    monkeypatch.setattr(router, "consume_link_token", consume)
    yield SimpleNamespace(make=make, tokens=tokens)
    await engine.dispose()


async def _add_user(db, **fields):
    from src.modules.user.models import User

    async with db.make() as s:
        user = User(**fields)
        s.add(user)
        await s.commit()
        return user


async def _get(db, uid):
    from src.modules.user.models import User

    async with db.make() as s:
        return await s.get(User, uid)


@pytest.mark.asyncio
async def test_a_person_whose_user_id_is_their_supabase_uid_can_link(db):
    from src.modules.telegram import auth

    aicser_id, supabase_uid = uuid.uuid4(), uuid.uuid4()
    await _add_user(db, id=aicser_id, user_id=supabase_uid, username="sokha", email="sokha@example.com")
    db.tokens["tok"] = str(aicser_id)  # what /telegram/link-token stores: the token's id (users.id)

    assert await auth.verify_user_and_token("tok", "777", "Sok_SV", bot=None) == "connected"
    user = await _get(db, aicser_id)
    assert (user.telegram_chat_id, user.telegram_username, user.telegram_status) == ("777", "Sok_SV", "connected")

    async with db.make() as s:  # either id finds them; anything else finds no one
        assert (await auth.find_user(s, supabase_uid)).id == aicser_id
        assert (await auth.find_user(s, str(aicser_id))).id == aicser_id
        assert await auth.find_user(s, "not-a-uuid") is None
    db.tokens["gone"] = str(uuid.uuid4())
    assert await auth.verify_user_and_token("gone", "888", "x", bot=None) == "invalid"
    assert await auth.verify_user_and_token("never-issued", "888", "x", bot=None) == "invalid"


@pytest.mark.asyncio
async def test_find_user_prefers_users_id_when_another_row_has_it_as_user_id(db):
    from src.modules.telegram import auth

    aicser_id = uuid.uuid4()
    await _add_user(db, id=aicser_id, user_id=uuid.uuid4(), username="real")
    await _add_user(db, id=uuid.uuid4(), user_id=aicser_id, username="shadow")
    async with db.make() as s:
        assert (await auth.find_user(s, aicser_id)).username == "real"


@pytest.mark.asyncio
async def test_a_telegram_chat_linked_to_another_account_is_not_taken_over(db):
    from src.modules.telegram import auth

    other, me = uuid.uuid4(), uuid.uuid4()
    await _add_user(db, id=other, user_id=other, username="Sok_SV", telegram_chat_id="777",
                    telegram_status="connected")
    await _add_user(db, id=me, user_id=uuid.uuid4(), username="makara")
    db.tokens["tok"] = str(me)

    assert await auth.verify_user_and_token("tok", "777", "Sok_SV", bot=None) == "taken"
    assert (await _get(db, me)).telegram_chat_id is None
    assert (await _get(db, other)).telegram_chat_id == "777"
    assert await auth.taken_by("777") == "Sok_SV"


@pytest.mark.asyncio
async def test_relinking_the_same_chat_to_the_same_account_still_asks_an_admin(db):
    from src.modules.telegram import auth

    me = uuid.uuid4()
    await _add_user(db, id=me, user_id=uuid.uuid4(), telegram_chat_id="777", telegram_status="disconnected")
    db.tokens["tok"] = str(me)
    assert await auth.verify_user_and_token("tok", "777", "u", bot=None) == "pending"
    assert (await _get(db, me)).telegram_status == "pending"


@pytest.mark.asyncio
async def test_start_says_who_the_chat_is_linked_to(monkeypatch):
    from src.modules.telegram import handlers

    async def verify(*a):
        return "taken"

    async def taken(chat_id):
        return "Sok_SV"

    monkeypatch.setattr(handlers, "verify_user_and_token", verify)
    monkeypatch.setattr(handlers, "taken_by", taken)
    monkeypatch.setattr(handlers.storefront, "leave", lambda ctx: None)
    sent = []

    async def reply_text(text, **kw):
        sent.append((text, kw))

    update = SimpleNamespace(message=SimpleNamespace(chat_id=777, from_user=SimpleNamespace(username="Sok_SV"),
                                                     reply_text=reply_text))
    await handlers.start_command(update, SimpleNamespace(args=["tok"], bot=None, user_data={}))
    text, kw = sent[0]
    assert "already connected to another Aicser account" in text and "Sok\\_SV" in text
    assert kw["parse_mode"] == "Markdown"


def test_names_are_escaped_for_markdown():
    from src.modules.telegram.auth import md

    assert md("@Sok_SV") == "@Sok\\_SV"
    assert md("a*b[c`d") == "a\\*b\\[c\\`d"


@pytest.mark.asyncio
async def test_account_screen_and_admin_notice_escape_usernames(db, monkeypatch):
    from src.modules.telegram import auth, screens

    me = uuid.uuid4()
    await _add_user(db, id=me, user_id=uuid.uuid4(), telegram_chat_id="777", telegram_status="connected",
                    telegram_username="Sok_SV")
    sent = []

    async def reply_text(**kw):
        sent.append(kw)

    await screens.render_account(SimpleNamespace(reply_text=reply_text), SimpleNamespace(user_data={}),
                                 await _get(db, me))
    assert "@Sok\\_SV" in sent[0]["text"] and sent[0]["parse_mode"] == "Markdown"

    async def admins(org_id):
        return [SimpleNamespace(telegram_chat_id="1")]

    monkeypatch.setattr(auth, "get_org_admins", admins)
    notices = []

    async def send_message(**kw):
        notices.append(kw)

    await auth.notify_admins_pending(str(me), "Sok_SV", "org", SimpleNamespace(send_message=send_message))
    assert "@Sok\\_SV" in notices[0]["text"]
