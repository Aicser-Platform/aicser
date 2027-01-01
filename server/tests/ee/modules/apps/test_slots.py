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
async def test_a_full_time_is_refused_and_a_freed_one_is_not(env, monkeypatch):
    S, org, _ = env
    _always_open(monkeypatch)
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
async def test_two_people_booking_the_last_place_at_once_cannot_both_get_it(env, monkeypatch):
    S, org, _ = env
    _always_open(monkeypatch)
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
    _always_open(monkeypatch)
    app = await _app(S, org, "bookings")
    svc = await S.write_record(app, "services", {"name": "Facial", "minutes": 45}, USER)
    said = await S.write_record(app, "bookings", {"title": "From chat", "service": svc["id"], "starts_at": "2027-03-01T09:00:00"}, USER)
    given = await S.write_record(app, "bookings", {"title": "From the page", "service": svc["id"],
                                                   "starts_at": "2027-03-01T03:00:00Z"}, USER)

    def utc(v):
        return (v if isinstance(v, datetime) else datetime.fromisoformat(str(v).replace("Z", "+00:00"))).astimezone(timezone.utc)

    assert utc(said["starts_at"]).hour == 2   # 9:00 in Phnom Penh, not 9:00 UTC
    assert utc(given["starts_at"]).hour == 3  # a time with its zone is kept


# ── Opening hours, buffer, notice and open times ─────────────────────────────────────────────

def _hours(monkeypatch, **kw):
    from src.modules.organizations import hours as H

    cal = {"week": {**H.DEFAULT_WEEK}, "closed": [], "holidays": True, "set": True, "timezone": "Asia/Phnom_Penh",
           "holiday_country": "KH", **kw}

    async def get(_org):
        return cal

    monkeypatch.setattr(H, "get", get)
    return cal


def test_a_public_form_may_offer_services_but_not_other_tables():
    from src.modules.apps import forms

    spec = parse(dict(TEMPLATES["bookings"]))
    e = spec.entity("bookings")
    cfg = {"fields": ["title", "service", "starts_at", "contact_email"], "link": {"access": "public", "slug": "x"}}
    assert forms.check_config(e, dict(cfg), spec)  # services are listed publicly
    with pytest.raises(Exception, match="linked records"):
        forms.check_config(e, {**cfg, "fields": [*cfg["fields"], "client"]}, spec)  # clients never are


@pytest.mark.asyncio
async def test_hours_buffer_and_notice_are_kept(env, monkeypatch):
    from datetime import datetime, timedelta, timezone

    from src.modules.apps import records

    S, org, _ = env
    _hours(monkeypatch)
    raw = dict(TEMPLATES["bookings"])
    raw["entities"] = [dict(x) for x in raw["entities"]]
    bookings = next(x for x in raw["entities"] if x["name"] == "bookings")
    bookings["slots"] = {**bookings["slots"], "buffer_minutes": 15}
    app = await S.load((await S.create_app(organization_id=org, project_id=None, user_id=USER, spec=raw))["id"], org)
    svc = await S.write_record(app, "services", {"name": "Massage", "minutes": 60}, USER)

    with pytest.raises(Exception, match="outside opening hours"):
        await S.write_record(app, "bookings", {"title": "Late", "service": svc["id"], "starts_at": "2027-03-09T16:30:00+07:00"}, USER)
    with pytest.raises(Exception, match="closed"):  # International New Year
        await S.write_record(app, "bookings", {"title": "Holiday", "service": svc["id"], "starts_at": "2027-01-01T10:00:00+07:00"}, USER)
    await S.write_record(app, "bookings", {"title": "A", "service": svc["id"], "starts_at": "2027-03-09T09:00:00+07:00"}, USER)
    with pytest.raises(Exception, match="already booked"):  # inside the 15-minute buffer after A
        await S.write_record(app, "bookings", {"title": "B", "service": svc["id"], "starts_at": "2027-03-09T10:00:00+07:00"}, USER)
    await S.write_record(app, "bookings", {"title": "B", "service": svc["id"], "starts_at": "2027-03-09T10:15:00+07:00"}, USER)

    soon = (datetime.now(timezone.utc) + timedelta(minutes=30)).isoformat()
    with pytest.raises(Exception, match="too soon"):  # public forms keep the two hours' notice
        await records.write_record(app, "bookings", {"title": "Now", "service": svc["id"], "starts_at": soon}, USER, via="form:x")


@pytest.mark.asyncio
async def test_open_times_are_only_times_that_will_be_accepted(env, monkeypatch):
    from datetime import date, datetime, timezone

    from src.modules.apps import slots

    S, org, _ = env
    _hours(monkeypatch)
    app = await _app(S, org, "bookings")
    svc = await S.write_record(app, "services", {"name": "Haircut", "minutes": 60, "capacity": 1}, USER)
    await S.write_record(app, "bookings", {"title": "Taken", "service": svc["id"], "starts_at": "2027-03-09T10:00:00+07:00"}, USER)
    e = parse(app.spec).entity("bookings")
    now = datetime(2027, 3, 1, tzinfo=timezone.utc)

    day = await slots.open_times(app, e, date(2027, 3, 9), svc["id"], now=now)
    labels = [t["label"] for t in day["times"]]
    assert labels[0] == "09:00" and labels[-1] == "16:00"  # an hour long, so the last start is 16:00
    assert "10:00" not in labels and "09:30" not in labels and "10:30" not in labels  # overlap the 10:00 booking
    assert (await slots.open_times(app, e, date(2027, 3, 7), svc["id"], now=now))["closed"]  # Sunday
    assert (await slots.open_times(app, e, date(2027, 1, 1), svc["id"], now=datetime(2026, 12, 20, tzinfo=timezone.utc)))["closed"] == "International New Year Day"
    # Every offered time is accepted.
    first = day["times"][0]["start"]
    await S.write_record(app, "bookings", {"title": "From the form", "service": svc["id"], "starts_at": first}, USER)


def _always_open(monkeypatch):
    from src.modules.organizations import hours as H

    _hours(monkeypatch, week={d: [["00:00", "24:00"]] for d in H.DAYS}, holiday_country=None)


@pytest.mark.asyncio
async def test_a_personal_link_offers_only_times_the_member_is_free(env, monkeypatch):
    """A member's own bookings and their calendar's busy times are left out; a public booking onto a busy time is refused,
    while staff can still book it themselves."""
    from datetime import date, datetime, timezone

    from src.modules.apps import slots
    from src.modules.calendars import service as C

    S, org, _ = env
    _hours(monkeypatch)
    busy_at = (datetime(2027, 3, 9, 7, 0, tzinfo=timezone.utc), datetime(2027, 3, 9, 8, 0, tzinfo=timezone.utc))  # 14:00-15:00 +07

    async def busy(o, person, start, end, zone=timezone.utc):
        return [busy_at] if person == "lina@example.com" and busy_at[0] < end and busy_at[1] > start else []

    monkeypatch.setattr(C, "busy", busy)
    app = await _app(S, org, "bookings")
    svc = await S.write_record(app, "services", {"name": "Haircut", "minutes": 60, "capacity": 3}, USER)
    await S.write_record(app, "bookings", {"title": "Hers", "service": svc["id"], "starts_at": "2027-03-09T10:00:00+07:00",
                                           "staff_email": "lina@example.com"}, USER)
    e = parse(app.spec).entity("bookings")
    now = datetime(2027, 3, 1, tzinfo=timezone.utc)

    anyone = [t["label"] for t in (await slots.open_times(app, e, date(2027, 3, 9), svc["id"], now=now))["times"]]
    hers = [t["label"] for t in (await slots.open_times(app, e, date(2027, 3, 9), svc["id"], now=now, person="Lina@example.com"))["times"]]
    assert "10:00" in anyone and "14:00" in anyone
    assert "10:00" not in hers and "14:00" not in hers and "13:30" not in hers and "11:00" in hers

    with pytest.raises(Exception, match="isn't free"):
        await S.write_record(app, "bookings", {"title": "Web", "service": svc["id"], "starts_at": "2027-03-09T14:00:00+07:00",
                                               "staff_email": "lina@example.com"}, USER, via="form:x")
    await S.write_record(app, "bookings", {"title": "Desk", "service": svc["id"], "starts_at": "2027-03-09T14:00:00+07:00",
                                           "staff_email": "lina@example.com"}, USER)
