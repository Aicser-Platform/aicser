"""Ways to sign in, and bringing a second account into the one a person keeps: never the last way in, never by a
stale session, and everything that moves lands once."""

import time
import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select, text

from src.modules.authentication import account_links as L


async def _user(**fields):
    from src.db.session import async_session
    from src.modules.user.models import User

    uid = uuid.uuid4()
    fields.setdefault("email", f"{uid.hex[:8]}@example.invalid")
    async with async_session() as db:
        db.add(User(id=uid, user_id=uid, username=uid.hex[:8], **fields))
        await db.commit()
    return str(uid)


async def _load(db, user_id):
    from src.modules.user.models import User

    return (await db.execute(select(User).where(User.id == uuid.UUID(user_id)))).scalar_one_or_none()


async def _cleanup(*ids):
    from src.db.session import async_session
    from src.modules.user.models import User

    keys = [uuid.UUID(i) for i in ids]
    async with async_session() as db:
        for table in ("dashboard_collections", "catalog_follows", "user_passkeys"):
            await db.execute(text(f"DELETE FROM {table} WHERE user_id = ANY(:u)"), {"u": keys})
        await db.execute(delete(User).where(User.id.in_(keys)))
        await db.commit()


async def _passkey(db, user_id):
    await db.execute(text("INSERT INTO user_passkeys (user_id, credential_id, public_key) VALUES (:u, :c, :k)"),
                     {"u": uuid.UUID(user_id), "c": uuid.uuid4().hex, "k": b"k"})


def test_a_merge_ticket_never_passes_as_a_session():
    import jwt

    from src.modules.authentication.service import decode_access_token

    ticket = L.start(str(uuid.uuid4()))
    assert L.read(ticket)["keep"]
    with pytest.raises(jwt.PyJWTError):
        decode_access_token(ticket)
    with pytest.raises(L.MergeError):
        L.read("not-a-ticket")


@pytest.mark.asyncio
async def test_the_last_way_in_stays():
    from src.db.session import async_session

    tg = str(800000000 + uuid.uuid4().int % 99999999)
    me = await _user(provider="telegram", provider_user_id=tg, telegram_chat_id=tg, telegram_status="connected")
    try:
        async with async_session() as db:
            user = await _load(db, me)
            info = await L.ways_in(db, user)
            assert [w["kind"] for w in info["ways"]] == ["telegram"] and info["count"] == 1
            assert info["ways"][0]["removable"] is False
            with pytest.raises(L.LastWayIn):
                await L.unlink_telegram(db, user)
            await _passkey(db, me)
            await db.commit()
            info = await L.ways_in(db, user)
            assert info["count"] == 2 and info["ways"][0]["removable"] and info["passkey_removable"]
            await L.unlink_telegram(db, user)
            assert (await _load(db, me)).telegram_chat_id is None
            with pytest.raises(L.LastWayIn):
                await L.ensure_not_last(db, user, "passkey")
    finally:
        await _cleanup(me)


@pytest.mark.asyncio
async def test_bringing_in_an_account_moves_its_things_and_its_sign_in_leads_here():
    from src.db.session import async_session

    tg = str(800000000 + uuid.uuid4().int % 99999999)
    keep = await _user(provider="ce", hashed_password="x")
    other = await _user(provider="supabase", provider_user_id=str(uuid.uuid4()), telegram_chat_id=tg,
                        telegram_username="ada", telegram_status="connected", phone_number="+85512345678")
    org = uuid.uuid4()
    try:
        async with async_session() as db:
            for owner, name in ((keep, "Sales"), (other, "Sales"), (other, "Ops")):
                await db.execute(text("INSERT INTO dashboard_collections (user_id, name) VALUES (:u, :n)"),
                                 {"u": uuid.UUID(owner), "n": name})
            for owner in (keep, other):
                await db.execute(text("INSERT INTO catalog_follows (organization_id, asset_kind, asset_ref, user_id) "
                                      "VALUES (:o, 'table', 'orders', :u)"), {"o": org, "u": uuid.UUID(owner)})
            await _passkey(db, other)
            await db.commit()

        ticket = L.start(keep)
        async with async_session() as db:
            seen = await L.preview(db, ticket, other)
        assert seen["items"] >= 4 and seen["passkeys"] == 1 and seen["telegram"] == "moved"

        async with async_session() as db:
            with pytest.raises(L.MergeError):
                await L.merge(db, ticket, keep)  # the kept account can't bring in itself
        async with async_session() as db:
            out = await L.merge(db, ticket, other)
        assert out["moved"] >= 2 and out["renamed"] == 1 and out["dropped"] == 1

        async with async_session() as db:
            names = sorted((await db.execute(text("SELECT name FROM dashboard_collections WHERE user_id = :u"),
                                             {"u": uuid.UUID(keep)})).scalars().all())
            assert names == ["Ops", "Sales", "Sales (2)"]
            assert (await db.execute(text("SELECT count(*) FROM catalog_follows WHERE user_id = ANY(:u)"),
                                     {"u": [uuid.UUID(keep), uuid.UUID(other)]})).scalar() == 1
            assert await L._passkeys(db, keep) == 1
            kept, gone = await _load(db, keep), await _load(db, other)
            assert kept.telegram_chat_id == tg and kept.phone_number == "+85512345678"
            assert gone.status == "merged" and gone.is_active is False and gone.telegram_chat_id is None
            assert (await L.follow_merged(db, gone)).id == kept.id
            info = await L.ways_in(db, kept)
            assert [w["kind"] for w in info["ways"]] == ["password", "linked", "telegram"] and info["count"] == 4

        async with async_session() as db:
            with pytest.raises(L.MergeError):
                await L.merge(db, ticket, other)  # once

        # Unlinking gives that sign-in its own account again; what moved stays.
        async with async_session() as db:
            assert await L.unlink_account(db, await _load(db, keep), other)
            back = await _load(db, other)
            assert back.status == "active" and back.is_active and (await L.follow_merged(db, back)).id == back.id
    finally:
        await _cleanup(keep, other)


@pytest.mark.asyncio
async def test_confirming_needs_a_fresh_sign_in():
    from src.modules.authentication import router

    with pytest.raises(HTTPException) as exc:
        router._fresh_or_refuse({"iat": int(time.time()) - router.MERGE_FRESH_S - 5})
    assert exc.value.status_code == 403
    router._fresh_or_refuse({"iat": int(time.time()) - 30})


@pytest.mark.asyncio
async def test_a_password_sign_in_of_a_merged_account_opens_the_kept_one(monkeypatch):
    from src.db.session import async_session
    from src.modules.authentication import router
    from src.modules.authentication.schemas import LoginRequest
    from src.shared import login_guard

    keep = await _user(provider="ce", hashed_password="x")
    other = await _user(provider="ce", hashed_password="y",
                        status="merged", is_active=False, settings={"merged_into": keep})
    try:
        async with async_session() as db:
            gone = await _load(db, other)

        async def _auth(db, email, password):
            return gone

        async def _zero(*a, **k):
            return 0

        monkeypatch.setattr(router, "_authenticate", _auth)
        monkeypatch.setattr(login_guard, "locked_for", _zero)
        monkeypatch.setattr(login_guard, "recent", _zero)

        async def _nothing(*a, **k):
            return None

        monkeypatch.setattr(login_guard, "clear", _nothing)

        class _Req:
            headers: dict = {}
            client = None

        from starlette.responses import Response

        async with async_session() as db:
            out = await router.login(LoginRequest(email="someone@example.com", password="pw-123456"), _Req(), Response(), db)
        assert str(out.id) == keep
    finally:
        await _cleanup(keep, other)
