"""Members' own calendars: busy times only while the member lets them count (and never Aicser's own events), a sign-in
that stopped working never blocks bookings, a personal booking link books only while it's on, and bookings given to a
member go into their calendar, move with the booking and leave when it's cancelled or removed."""

import uuid
from datetime import datetime, timezone

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(not is_ee_enabled(), reason="Calendars are enterprise-only")

ORG = str(uuid.uuid4())
USER = str(uuid.uuid4())
APP = str(uuid.uuid4())


class _Cache:
    def __init__(self):
        self.d = {}

    def get(self, k, default=None):
        return self.d.get(k, default)

    def set(self, k, v, ttl=None):
        self.d[k] = v
        return True

    def clear_pattern(self, pattern):
        prefix = pattern.rstrip("*")
        for k in [k for k in self.d if k.startswith(prefix)]:
            del self.d[k]
        return 1


@pytest.fixture
async def db(monkeypatch):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    try:
        async with engine.connect() as c:
            await c.execute(text("SELECT 1 FROM cal_links LIMIT 1"))
    except Exception:  # noqa: BLE001
        await engine.dispose()
        pytest.skip("needs the test database")
    maker = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(session, "async_session", maker)
    monkeypatch.setattr("src.core.cache.cache", _Cache())
    yield maker
    async with engine.begin() as c:
        await c.execute(text("DELETE FROM cal_links WHERE organization_id::text = :o"), {"o": ORG})
    await engine.dispose()


async def _link(maker, **settings):
    from sqlalchemy import text

    async with maker() as s:
        await s.execute(text(
            "INSERT INTO cal_links (organization_id, user_id, person_email, kind, address, oauth_connection_id, status, settings) "
            "VALUES (CAST(:o AS uuid), CAST(:u AS uuid), 'lina@example.com', 'google', 'lina.cal@gmail.com', 'c1', 'on', CAST(:s AS jsonb))"),
            {"o": ORG, "u": USER, "s": __import__("json").dumps(settings)})
        await s.commit()
    from src.modules.calendars import service as C

    return await C.mine(ORG, USER)


def _at(h):
    return datetime(2027, 3, 9, h, 0, tzinfo=timezone.utc)


@pytest.mark.asyncio
async def test_busy_times_count_only_while_on_and_never_our_own_events(db, monkeypatch):
    from sqlalchemy import text

    from src.modules.calendars import service as C

    row = await _link(db)
    calls = []

    async def fetch(r, a, b, zone):
        calls.append(r["id"])
        return [("ours", _at(3), _at(4)), ("dentist", _at(7), _at(8))]

    monkeypatch.setattr(C, "_fetch_busy", fetch)
    async with db() as s:
        await s.execute(text("INSERT INTO cal_events (organization_id, link_id, app_id, entity, record_id, event_id) "
                             "VALUES (CAST(:o AS uuid), CAST(:l AS uuid), CAST(:a AS uuid), 'bookings', 'r1', 'ours')"),
                        {"o": ORG, "l": row["id"], "a": APP})
        await s.commit()

    # By the sign-in email or the calendar's own address; only what overlaps.
    assert await C.busy(ORG, "Lina@example.com", _at(0), _at(12)) == [(_at(7), _at(8))]
    assert await C.busy(ORG, "lina.cal@gmail.com", _at(7), _at(9)) == [(_at(7), _at(8))]
    assert await C.busy(ORG, "lina@example.com", _at(9), _at(10)) == []
    assert await C.busy(ORG, "someone@example.com", _at(0), _at(12)) == []
    assert len(calls) == 1  # asked once, then kept for five minutes

    await C.change(ORG, USER, {"busy": False})
    assert await C.busy(ORG, "lina@example.com", _at(0), _at(12)) == []


@pytest.mark.asyncio
async def test_a_sign_in_that_stopped_working_counts_as_free(db, monkeypatch):
    from src.modules.calendars import service as C

    await _link(db)

    async def fetch(r, a, b, zone):
        raise C.SignInExpired()

    monkeypatch.setattr(C, "_fetch_busy", fetch)
    assert await C.busy(ORG, "lina@example.com", _at(0), _at(12)) == []
    assert (await C.mine(ORG, USER))["status"] == "broken"
    assert C.out(await C.mine(ORG, USER))["status"] == "broken"


@pytest.mark.asyncio
async def test_a_booking_link_books_only_while_it_is_on(db):
    from src.modules.calendars import service as C

    await _link(db)
    tok = C.link_token(ORG, USER)
    assert await C.person_for(ORG, tok) is None  # off until the member turns it on
    await C.change(ORG, USER, {"booking_link": True})
    assert (await C.person_for(ORG, tok))["email"] == "lina@example.com"
    assert await C.person_for(str(uuid.uuid4()), tok) is None  # another organization's form
    assert await C.person_for(ORG, tok[:-1] + ("0" if tok[-1] != "0" else "1")) is None
    assert await C.person_for(ORG, "nonsense") is None


@pytest.mark.asyncio
async def test_signing_in_again_lets_the_earlier_calendar_go(db, monkeypatch):
    from sqlalchemy import text

    from src.modules.calendars import service as C

    await _link(db)
    revoked = []

    async def revoke(o, conn):
        if conn:
            revoked.append(conn)

    async def whoami(r):
        assert r["oauth_connection_id"] == "c2" and r["kind"] == "microsoft"
        return "Lina@Contoso.com"

    monkeypatch.setattr(C, "_revoke", revoke)
    monkeypatch.setattr(C, "_whoami", whoami)
    async with db() as s:
        await s.execute(text("UPDATE cal_links SET pending_kind = 'microsoft', pending_connection_id = 'c2' WHERE organization_id::text = :o"),
                        {"o": ORG})
        await s.commit()
    assert await C.owns("c2") and not await C.owns("c1")
    got = await C.finish("c2")
    assert (got["kind"], got["address"], got["connected"]) == ("microsoft", "lina@contoso.com", True)
    assert revoked == ["c1"]
    assert (await C.disconnect(ORG, USER))["connected"] is False
    assert revoked == ["c1", "c2"]


@pytest.mark.asyncio
async def test_bookings_go_into_the_members_calendar_and_leave_with_the_booking(db, monkeypatch):
    from sqlalchemy import text

    from src.modules.apps.spec import TEMPLATES, parse
    from src.modules.calendars import push as P

    await _link(db, add_bookings=True)
    e = parse(dict(TEMPLATES["bookings"])).entity("bookings")
    calls = []

    async def entity(app_id, name):
        return e

    async def call(link, method, path, body=None):
        calls.append((method, path, (body or {}).get("summary"), ((body or {}).get("start") or {}).get("dateTime")))
        return {"id": "ev1"} if method in ("POST", "PATCH") else None

    monkeypatch.setattr(P, "_entity", entity)
    monkeypatch.setattr(P, "_call", call)

    def ev(type_, **values):
        return {"type": type_, "organization_id": ORG, "payload": {"app_id": APP, "entity": "bookings", "record_id": "r9",
                                                                  "values": values}}

    async def placed():
        async with db() as s:
            return (await s.execute(text("SELECT event_id FROM cal_events WHERE record_id = 'r9' AND app_id::text = :a"),
                                    {"a": APP})).scalar()

    base = {"title": "Haircut", "staff_email": "lina@example.com", "status": "Confirmed"}
    await P.on_booking(ev("app.record.created", **base, starts_at="2027-03-09T03:00:00+00:00", ends_at="2027-03-09T04:00:00+00:00"))
    assert calls[-1] == ("POST", "", "Haircut", "2027-03-09T03:00:00Z") and await placed() == "ev1"

    await P.on_booking(ev("app.record.updated", **base, starts_at="2027-03-09T05:00:00+00:00", ends_at="2027-03-09T06:00:00+00:00"))
    assert calls[-1] == ("PATCH", "/ev1", "Haircut", "2027-03-09T05:00:00Z")

    await P.on_booking(ev("app.record.updated", **{**base, "status": "Cancelled"}, starts_at="2027-03-09T05:00:00+00:00"))
    assert calls[-1][:2] == ("DELETE", "/ev1") and await placed() is None

    # Someone else's booking, or nobody's, never reaches this calendar.
    n = len(calls)
    await P.on_booking(ev("app.record.updated", **{**base, "staff_email": "sok@example.com"}, starts_at="2027-03-09T05:00:00+00:00"))
    assert len(calls) == n

    await P.on_booking(ev("app.record.updated", **base, starts_at="2027-03-09T05:00:00+00:00"))
    assert calls[-1][0] == "POST"
    await P.on_booking({"type": "app.record.deleted", "organization_id": ORG,
                        "payload": {"app_id": APP, "entity": "bookings", "record_id": "r9"}})
    assert calls[-1][:2] == ("DELETE", "/ev1") and await placed() is None
