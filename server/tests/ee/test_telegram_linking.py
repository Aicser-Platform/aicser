"""An unlinked Telegram links the account it has, or makes one with its own phone number: never a second account."""

import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select

from src.modules.telegram import linking


def _tg(**extra):
    return {"id": str(900000000 + uuid.uuid4().int % 99999999), "username": "ada_tg", "first_name": "Ada", **extra}


def test_a_ticket_reads_until_spent():
    ticket = linking.ticket_for(_tg())
    claims = linking.read_ticket(ticket)
    assert claims["tg"]["username"] == "ada_tg"
    linking.spend(claims)
    with pytest.raises(linking.LinkError):
        linking.read_ticket(ticket)
    with pytest.raises(linking.LinkError):
        linking.read_ticket("not-a-ticket")


def test_a_ticket_never_passes_as_a_session():
    import jwt

    from src.modules.authentication.service import decode_access_token

    with pytest.raises(jwt.PyJWTError):
        decode_access_token(linking.ticket_for(_tg()))


def test_the_phone_code_signs_in_once_and_only_for_its_telegram():
    tg = _tg()
    code = linking.start_phone_signup(linking.ticket_for(tg))["code"]
    assert linking.collect(code) is None  # still waiting for the bot
    assert not linking.finish_code(code, "someone-else", "u1")
    assert linking.finish_code(code, tg["id"], "u1")
    assert linking.collect(code) == "u1"
    with pytest.raises(linking.LinkError):
        linking.collect(code)


@pytest.mark.asyncio
async def test_login_offers_a_choice_instead_of_making_an_account(monkeypatch):
    from src.modules.telegram import router, signup

    tg = _tg()
    monkeypatch.setattr(signup, "verify_widget", lambda data: tg)
    out = await router.telegram_login(router.TelegramLogin(widget={"id": tg["id"]}), response=None)
    assert out["link_needed"] is True and out["telegram"] == {"username": "ada_tg", "first_name": "Ada"}
    assert linking.read_ticket(out["ticket"])["tg"]["id"] == tg["id"]


async def _user(**fields):
    from src.db.session import async_session
    from src.modules.user.models import User

    uid = uuid.uuid4()
    async with async_session() as db:
        db.add(User(id=uid, user_id=uid, email=f"{uid.hex[:8]}@example.invalid", username=uid.hex[:8], **fields))
        await db.commit()
    return str(uid)


async def _load(user_id):
    from src.db.session import async_session
    from src.modules.user.models import User

    async with async_session() as db:
        return (await db.execute(select(User).where(User.id == uuid.UUID(user_id)))).scalar_one_or_none()


async def _cleanup(*ids, tg_id=None):
    from src.db.session import async_session
    from src.modules.user.models import User

    async with async_session() as db:
        if ids:
            await db.execute(delete(User).where(User.id.in_([uuid.UUID(i) for i in ids])))
        if tg_id:
            await db.execute(delete(User).where(User.telegram_chat_id == tg_id))
        await db.commit()


@pytest.mark.asyncio
async def test_linking_joins_the_telegram_to_the_account_that_signed_in():
    tg = _tg()
    me = await _user()
    try:
        assert await linking.link(linking.ticket_for(tg), me) == "connected"
        assert (await _load(me)).telegram_chat_id == tg["id"]
        # The same Telegram can't then join a second account.
        other = await _user()
        try:
            with pytest.raises(linking.LinkError):
                await linking.link(linking.ticket_for(tg), other)
        finally:
            await _cleanup(other)
    finally:
        await _cleanup(me)


@pytest.mark.asyncio
async def test_an_account_with_another_telegram_is_not_silently_switched():
    me = await _user(telegram_chat_id="111111", telegram_status="connected")
    try:
        with pytest.raises(linking.LinkError):
            await linking.link(linking.ticket_for(_tg()), me)
    finally:
        await _cleanup(me)


@pytest.mark.asyncio
async def test_a_phone_account_is_made_once_and_a_known_phone_is_refused(monkeypatch):
    from src.core import deployment_mode

    monkeypatch.setattr(deployment_mode, "allows_multi_org", lambda: True)  # the cloud, where sign-ups are open
    tg = _tg()
    try:
        user, created = await linking.create_with_phone(tg, "+855 12 345 678")
        assert created and user.phone_number == "+85512345678" and user.telegram_chat_id == tg["id"]
        again, created_again = await linking.create_with_phone(tg, "85512345678")
        assert not created_again and str(again.id) == str(user.id)
        with pytest.raises(linking.LinkError):
            await linking.create_with_phone(_tg(), "855-12-345-678")  # someone else with that number
    finally:
        await _cleanup(tg_id=tg["id"])


@pytest.mark.asyncio
async def test_self_hosted_servers_never_make_accounts_from_telegram(monkeypatch):
    from src.core import deployment_mode

    monkeypatch.setattr(deployment_mode, "allows_multi_org", lambda: False)
    with pytest.raises(linking.LinkError):
        await linking.create_with_phone(_tg(), "+85599000111")


@pytest.mark.asyncio
async def test_the_shop_needs_an_account_first():
    from src.modules.apps import shop_terms
    from src.modules.telegram import signup

    with pytest.raises(PermissionError):
        await signup.start_shop(_tg(), agreed_version=shop_terms.VERSION)


@pytest.mark.asyncio
async def test_link_route_refuses_an_expired_ticket():
    from src.modules.telegram import router

    with pytest.raises(HTTPException) as err:
        await router.telegram_link(router.TelegramTicket(ticket="x" * 40), current_token={"sub": str(uuid.uuid4())})
    assert err.value.status_code == 400


@pytest.mark.asyncio
async def test_unlinking_refuses_when_telegram_is_the_only_way_in():
    from src.modules.telegram.auth import disconnect_user

    tg = _tg()
    me = await _user(provider="telegram", provider_user_id=tg["id"], telegram_chat_id=tg["id"],
                     telegram_status="connected")
    try:
        assert await disconnect_user(me) is False
        assert (await _load(me)).telegram_chat_id == tg["id"]
    finally:
        await _cleanup(me, tg_id=tg["id"])
    other = await _user(provider="ce", hashed_password="x", telegram_chat_id=tg["id"], telegram_status="connected")
    try:
        assert await disconnect_user(other) is True
        assert (await _load(other)).telegram_chat_id is None
    finally:
        await _cleanup(other)
