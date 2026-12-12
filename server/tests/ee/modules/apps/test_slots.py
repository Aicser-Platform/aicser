"""Time slots that can't be overbooked (spec.SlotSpec, slots.py): bookings, rooms, rentals, classes."""

import asyncio

import pytest

from src.modules.apps.spec import TEMPLATES, parse


def _entity(**slots):
    return {"name": "a", "entities": [{"name": "rooms", "fields": [{"name": "name"}, {"name": "seats", "type": "integer"}]},
                                      {"name": "stays", "fields": [
                                          {"name": "room", "type": "relation", "relation": "rooms"},
                                          {"name": "starts", "type": "datetime"}, {"name": "ends", "type": "datetime"},
                                          {"name": "note"}], "slots": slots}]}


def test_slots_name_real_fields_of_the_right_type():
    assert parse(_entity(start="starts", end="ends", resource="room", capacity_from="seats")).entity("stays").slots
    for bad in ({"start": "nope"}, {"start": "note"}, {"start": "starts", "resource": "note"}):
        with pytest.raises(ValueError):
            parse(_entity(**bad))


def test_the_bookings_template_cannot_be_overbooked():
    s = parse(dict(TEMPLATES["bookings"])).entity("bookings").slots
    assert (s.resource, s.capacity_from, s.minutes_from) == ("service", "capacity", "minutes")
    assert "Cancelled" in s.free_when and s.exclusive == ["staff_email"]


# ── With a database ──────────────────────────────────────────────────────────────────────────

from tests.ee.modules.apps.test_platform import USER, _app, env  # noqa: E402,F401 - the platform tests' database fixture


@pytest.mark.asyncio
async def test_a_full_time_is_refused_and_a_freed_one_is_not(env):
    S, org, _ = env
    app = await _app(S, org, "bookings")
    one = await S.write_record(app, "services", {"name": "Massage", "minutes": 60, "capacity": 1}, USER)
    two = await S.write_record(app, "services", {"name": "Yoga class", "minutes": 90, "capacity": 2}, USER)

    first = await S.write_record(app, "bookings", {"title": "Dara", "service": one["id"], "starts_at": "2027-01-10T09:00:00+07:00"}, USER)
    assert first["ends_at"] is not None  # filled from the service's 60 minutes
    with pytest.raises(Exception, match="already booked"):
        await S.write_record(app, "bookings", {"title": "Vanna", "service": one["id"], "starts_at": "2027-01-10T09:30:00+07:00"}, USER)
    # Right after is fine; so is the same time on another service.
    await S.write_record(app, "bookings", {"title": "Vanna", "service": one["id"], "starts_at": "2027-01-10T10:00:00+07:00"}, USER)

    # A class takes two at once, not three.
    for who in ("A", "B"):
        await S.write_record(app, "bookings", {"title": who, "service": two["id"], "starts_at": "2027-01-10T09:00:00+07:00"}, USER)
    with pytest.raises(Exception, match="full"):
        await S.write_record(app, "bookings", {"title": "C", "service": two["id"], "starts_at": "2027-01-10T09:00:00+07:00"}, USER)

    # Cancelling frees the time; moving a booking onto a taken one is refused like a new one.
    await S.write_record(app, "bookings", {"status": "Cancelled"}, USER, record_id=first["id"])
    moved = await S.write_record(app, "bookings", {"title": "Sok", "service": one["id"], "starts_at": "2027-01-10T09:00:00+07:00"}, USER)
    with pytest.raises(Exception, match="already booked"):
        await S.write_record(app, "bookings", {"starts_at": "2027-01-10T10:15:00+07:00"}, USER, record_id=moved["id"])

    # A staff member can't be in two places.
    await S.write_record(app, "bookings", {"title": "X", "service": two["id"], "starts_at": "2027-01-11T09:00:00+07:00",
                                           "staff_email": "lina@example.com"}, USER)
    with pytest.raises(Exception, match="lina@example.com"):
        await S.write_record(app, "bookings", {"title": "Y", "service": one["id"], "starts_at": "2027-01-11T09:30:00+07:00",
                                               "staff_email": "lina@example.com"}, USER)


@pytest.mark.asyncio
async def test_two_people_booking_the_last_place_at_once_cannot_both_get_it(env):
    S, org, _ = env
    app = await _app(S, org, "bookings")
    svc = await S.write_record(app, "services", {"name": "Haircut", "minutes": 30, "capacity": 1}, USER)
    tries = [S.write_record(app, "bookings", {"title": f"P{i}", "service": svc["id"], "starts_at": "2027-02-01T15:00:00+07:00"}, USER)
             for i in range(4)]
    results = await asyncio.gather(*tries, return_exceptions=True)
    assert sum(not isinstance(r, Exception) for r in results) == 1


@pytest.mark.asyncio
async def test_a_time_without_a_zone_means_the_businesss_time(env, monkeypatch):
    from datetime import datetime, timezone
    from zoneinfo import ZoneInfo

    from src.modules.apps import records

    S, org, _ = env

    async def phnom_penh(_org):
        return ZoneInfo("Asia/Phnom_Penh")

    monkeypatch.setattr(records, "org_zone", phnom_penh)
    app = await _app(S, org, "bookings")
    svc = await S.write_record(app, "services", {"name": "Facial", "minutes": 45}, USER)
    said = await S.write_record(app, "bookings", {"title": "From chat", "service": svc["id"], "starts_at": "2027-03-01T09:00:00"}, USER)
    given = await S.write_record(app, "bookings", {"title": "From the page", "service": svc["id"],
                                                   "starts_at": "2027-03-01T03:00:00Z"}, USER)

    def utc(v):
        return (v if isinstance(v, datetime) else datetime.fromisoformat(str(v).replace("Z", "+00:00"))).astimezone(timezone.utc)

    assert utc(said["starts_at"]).hour == 2   # 9:00 in Phnom Penh, not 9:00 UTC
    assert utc(given["starts_at"]).hour == 3  # a time with its zone is kept
