"""Repeating bookings (series.py): one rule, one checked booking per time, the business's clock across daylight saving,
none or the free ones when some are taken, and "this and later"."""

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest

from src.modules.apps import series
from src.modules.apps.records import AppError


def test_weekly_on_chosen_days_from_the_first_time():
    first = datetime(2027, 1, 5, 10, 0)  # a Tuesday
    times = series.expand(first, {"freq": "weekly", "weekdays": [1, 3], "count": 5})
    assert [t.strftime("%a %d") for t in times] == ["Tue 05", "Thu 07", "Tue 12", "Thu 14", "Tue 19"]
    assert all(t.hour == 10 for t in times)
    every_other = series.expand(first, {"freq": "weekly", "interval": 2, "until": "2027-02-02"})
    assert [t.day for t in every_other] == [5, 19, 2]


def test_daily_monthly_and_their_limits():
    assert len(series.expand(datetime(2027, 1, 1, 9), {"freq": "daily", "count": 500})) == series.MAX_TIMES
    months = series.expand(datetime(2027, 1, 31, 9), {"freq": "monthly", "count": 4})
    assert [t.month for t in months] == [1, 3, 5, 7]  # no 31 February, April or June: those months are skipped
    for bad in ({"freq": "hourly", "count": 2}, {"freq": "daily"}, {"freq": "daily", "until": "2026-01-01"},
                {"freq": "daily", "count": 0}, {"freq": "weekly", "interval": 60, "count": 2}):
        with pytest.raises(AppError):
            series.expand(datetime(2027, 1, 1, 9), bad)


# ── With a database ──────────────────────────────────────────────────────────────────────────

from tests.ee.modules.apps.test_platform import USER, _app, env  # noqa: E402,F401
from tests.ee.modules.apps.test_slots import _always_open  # noqa: E402

LONDON = ZoneInfo("Europe/London")


@pytest.fixture
def clock(monkeypatch):
    async def zone(_org):
        return LONDON

    monkeypatch.setattr(series, "org_zone", zone)
    from src.modules.apps import automations

    monkeypatch.setattr(automations, "kick", lambda *_a, **_k: None)


@pytest.mark.asyncio
async def test_a_weekly_class_keeps_its_hour_across_the_clock_change_and_shares_one_series(env, monkeypatch, clock):
    S, org, _ = env
    _always_open(monkeypatch)
    app = await _app(S, org, "bookings")
    svc = await S.write_record(app, "services", {"name": "Pilates", "minutes": 60, "capacity": 1}, USER)
    out = await series.book(app, "bookings", {"title": "Dara", "service": svc["id"], "starts_at": "2027-03-23T10:00:00"},
                            {"freq": "weekly", "count": 3}, USER)
    assert out["series"] and not out["skipped"] and len(out["booked"]) == 3
    local = [datetime.fromisoformat(b["starts_at"]).astimezone(LONDON) for b in out["booked"]]
    assert [t.hour for t in local] == [10, 10, 10]  # 28 March 2027: the clocks went forward in between
    assert len({b["series"] for b in out["booked"]}) == 1


@pytest.mark.asyncio
async def test_a_taken_time_books_none_or_only_the_free_ones(env, monkeypatch, clock):
    S, org, _ = env
    _always_open(monkeypatch)
    app = await _app(S, org, "bookings")
    svc = await S.write_record(app, "services", {"name": "Massage", "minutes": 60, "capacity": 1}, USER)
    await S.write_record(app, "bookings", {"title": "Vanna", "service": svc["id"], "starts_at": "2027-01-19T10:00:00+00:00"}, USER)
    rule = {"freq": "weekly", "count": 3}
    values = {"title": "Dara", "service": svc["id"], "starts_at": "2027-01-12T10:00:00"}

    with pytest.raises(AppError, match="Nothing was booked"):
        await series.book(app, "bookings", values, rule, USER)
    assert len((await S.list_records(app, "bookings"))["records"]) == 1  # the first, written before the clash: gone

    out = await series.book(app, "bookings", values, rule, USER, if_taken="skip")
    assert len(out["booked"]) == 2 and len(out["skipped"]) == 1 and "2027-01-19" in out["skipped"][0]["start"]


@pytest.mark.asyncio
async def test_cancelling_this_and_later_leaves_the_earlier_ones(env, monkeypatch, clock):
    S, org, _ = env
    _always_open(monkeypatch)
    app = await _app(S, org, "bookings")
    svc = await S.write_record(app, "services", {"name": "Lesson", "minutes": 45, "capacity": 1}, USER)
    out = await series.book(app, "bookings", {"title": "Sok", "service": svc["id"], "starts_at": "2027-01-04T16:00:00"},
                            {"freq": "weekly", "count": 4}, USER)
    third = out["booked"][2]
    done = await series.change_rest(app, "bookings", out["series"], third["id"], {"status": "Cancelled"}, USER)
    assert len(done["changed"]) == 2
    status = {r["id"]: r["status"] for r in (await S.list_records(app, "bookings"))["records"]}
    assert [status[b["id"]] for b in out["booked"]] == ["Requested", "Requested", "Cancelled", "Cancelled"]
    with pytest.raises(AppError, match="one booking at a time"):
        await series.change_rest(app, "bookings", out["series"], third["id"], {"starts_at": "2027-02-01T10:00:00"}, USER)
