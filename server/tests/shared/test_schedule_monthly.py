"""Monthly runs land on their day every month, in the schedule's own time zone."""
from datetime import datetime, timezone

from src.shared.schedule_math import next_run


def test_monthly_later_this_month_and_next_month():
    after = datetime(2026, 11, 10, 3, 0, tzinfo=timezone.utc)  # 10:00 in Bangkok
    assert next_run("monthly", hour=9, month_day=20, tz="Asia/Bangkok", after=after).isoformat() == "2026-11-20T02:00:00+00:00"
    assert next_run("monthly", hour=9, month_day=5, tz="Asia/Bangkok", after=after).isoformat() == "2026-12-05T02:00:00+00:00"


def test_december_rolls_into_january_and_days_cap_at_28():
    after = datetime(2026, 12, 29, tzinfo=timezone.utc)
    assert next_run("monthly", hour=0, month_day=31, after=after).isoformat() == "2027-01-28T00:00:00+00:00"
