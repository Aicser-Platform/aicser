"""A member's own mailbox: any member connects it, only they read it (admins see that it exists and may disconnect
it), its owner sets up only what is theirs, and its conversations stay off record pages and others' My work."""

import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(not is_ee_enabled(), reason="Messaging is enterprise-only")

ORG = str(uuid.uuid4())
ADMIN = str(uuid.uuid4())
LINA = str(uuid.uuid4())
SOK = str(uuid.uuid4())


@pytest.fixture
async def db(monkeypatch):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    try:
        async with engine.connect() as c:
            await c.execute(text("SELECT subject FROM msg_threads LIMIT 1"))
    except Exception:  # noqa: BLE001
        await engine.dispose()
        pytest.skip("needs the test database")
    maker = async_sessionmaker(engine, expire_on_commit=False)
    from src.modules.messaging import router, store

    for mod in (session, store):
        monkeypatch.setattr(mod, "async_session", maker)
    callers = {u: SimpleNamespace(user_id=u, organization_id=ORG, admin=u == ADMIN) for u in (ADMIN, LINA, SOK)}

    async def caller(token, org):
        return callers[token]

    async def admin(c):
        return c.admin

    async def quiet(*a, **k):
        return None

    monkeypatch.setattr(router, "_caller", caller)
    monkeypatch.setattr(router, "_admin", admin)
    monkeypatch.setattr(router, "_audit", quiet)
    yield maker
    async with engine.begin() as c:
        await c.execute(text("DELETE FROM msg_accounts WHERE organization_id::text = :o"), {"o": ORG})
        await c.execute(text("DELETE FROM msg_contacts WHERE organization_id::text = :o"), {"o": ORG})
    await engine.dispose()


async def _boxes():
    from src.modules.messaging import store as S

    team = await S.create_account(ORG, ADMIN, provider="email", name="Sales", external_id=f"sales-{uuid.uuid4().hex[:6]}@dara.com",
                                  address="sales@dara.com", credentials={"kind": "smtp"}, settings={"people": [SOK]})
    own = await S.create_account(ORG, LINA, provider="email", name="Lina", external_id=f"lina-{uuid.uuid4().hex[:6]}@dara.com",
                                 address="lina@dara.com", credentials={"kind": "smtp"}, settings={"personal": True, "people": [LINA]})
    return team, own


@pytest.mark.asyncio
async def test_only_its_owner_reads_a_personal_mailbox(db):
    from src.modules.messaging import router as R

    team, own = await _boxes()
    c = {u: await R._caller(u, None) for u in (ADMIN, LINA, SOK)}
    assert set(await R._scope(c[ADMIN])) == {team["id"]}
    assert set(await R._scope(c[LINA])) == {own["id"]}
    assert set(await R._scope(c[SOK])) == {team["id"]}

    seen = await R.list_accounts(token=ADMIN, org=None)
    assert seen["can_edit"] is True
    row = next(a for a in seen["accounts"] if a["id"] == own["id"])
    assert row["personal"] and not row["mine"] and row["can_manage"]  # admins see it exists, and may disconnect it
    mine = await R.list_accounts(token=LINA, org=None)
    assert [a["id"] for a in mine["accounts"]] == [own["id"]] and mine["can_edit"] is False
    assert mine["accounts"][0]["can_manage"] is True

    assert await R._may_manage(c[LINA], own) and await R._may_manage(c[ADMIN], own)
    assert not await R._may_manage(c[SOK], own) and not await R._may_manage(c[LINA], team)


@pytest.mark.asyncio
async def test_the_owner_sets_up_only_what_is_theirs(db):
    from src.modules.messaging import router as R
    from src.modules.messaging import store as S

    team, own = await _boxes()
    await R.change_account(own["id"], R.AccountChange(signature="Lina, Dara Shop"), token=LINA, org=None)
    assert (await S.get_account(own["id"]))["settings"]["signature"] == "Lina, Dara Shop"
    for body in (R.AccountChange(people=[SOK]), R.AccountChange(daily_limit=5000), R.AccountChange(handler={"kind": "inbox"})):
        with pytest.raises(HTTPException) as e:
            await R.change_account(own["id"], body, token=LINA, org=None)
        assert e.value.status_code == 403
    with pytest.raises(HTTPException):
        await R.change_account(team["id"], R.AccountChange(signature="x"), token=LINA, org=None)
    with pytest.raises(HTTPException):
        await R.disconnect_account(own["id"], token=SOK, org=None)


@pytest.mark.asyncio
async def test_personal_conversations_stay_off_records_and_others_work(db, monkeypatch):
    from src.modules.apps import customer_page, work
    from src.modules.messaging import store as S

    monkeypatch.setattr(customer_page, "async_session", db, raising=False)
    import src.db.session as session

    monkeypatch.setattr(session, "async_session", db)
    team, own = await _boxes()
    for box in (team, own):
        c = await S.contact_for(box, "dara@customer.com", name="Dara")
        t = await S.thread_for(box, c)
        await S.set_thread(t["id"], status="waiting")

    shown = await customer_page._conversations(ORG, "", [], email="dara@customer.com")
    assert [r["account"] for r in shown] == ["Sales"]

    lina = await work._conversations_for(LINA, ORG)
    sok = await work._conversations_for(SOK, ORG)
    admin = await work._conversations_for(ADMIN, ORG)
    assert [r["account"] for r in lina] == ["Lina"]
    assert [r["account"] for r in sok] == ["Sales"]
    assert [r["account"] for r in admin] == ["Sales"]  # the admin connected Sales; Lina's own mailbox isn't theirs
