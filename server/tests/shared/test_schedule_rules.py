"""Schedule rules (src/shared/schedule_math.py) and run limits (src/core/run_limits.py)."""
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from src.core import run_limits as L
from src.shared import schedule_math as M

THU = datetime(2026, 12, 10, 3, 0, tzinfo=timezone.utc)  # a Thursday, 10:00 in Phnom Penh


def test_every_15_minutes_in_office_hours_on_weekdays():
    rule = M.clean_rule({"every": "minutes", "interval": 15, "between": ["08:00", "18:00"], "days": [0, 1, 2, 3, 4],
                         "tz": "Asia/Phnom_Penh"})
    runs = M.upcoming(rule, 3, THU)
    assert [r.strftime("%H:%M") for r in runs] == ["03:15", "03:30", "03:45"]
    # 41 slots a day (08:00 … 18:00) on about 22 weekdays.
    assert 41 * 20 <= M.runs_in(rule, 30, THU) <= 41 * 23
    assert M.shortest_gap_minutes(rule) == 15


def test_weekend_and_out_of_hours_wait_for_monday_morning():
    rule = M.clean_rule({"every": "minutes", "interval": 30, "between": ["09:00", "17:00"], "days": [0, 1, 2, 3, 4],
                         "tz": "UTC"})
    friday_evening = datetime(2026, 12, 11, 18, 0, tzinfo=timezone.utc)
    assert M.next_from_rule(rule, friday_evening) == datetime(2026, 12, 14, 9, 0, tzinfo=timezone.utc)


def test_several_times_on_chosen_days():
    rule = M.clean_rule({"every": "day", "times": ["17:30", "08:00"], "days": [0, 2, 4], "tz": "UTC"})
    assert rule["times"] == ["08:00", "17:30"]
    runs = M.upcoming(rule, 4, THU)
    assert [(r.weekday(), r.strftime("%H:%M")) for r in runs] == [(4, "08:00"), (4, "17:30"), (0, "08:00"), (0, "17:30")]


def test_last_day_of_month_and_the_15th():
    rule = M.clean_rule({"every": "month", "month_days": [-1, 15], "times": ["06:00"], "tz": "UTC"})
    days = [r.date().isoformat() for r in M.upcoming(rule, 5, THU)]
    assert days == ["2026-12-15", "2026-12-31", "2027-01-15", "2027-01-31", "2027-02-15"]
    feb = M.upcoming(rule, 1, datetime(2027, 2, 16, tzinfo=timezone.utc))[0]
    assert feb.date().isoformat() == "2027-02-28"


def test_day_31_skips_short_months_rather_than_moving():
    rule = M.clean_rule({"every": "month", "month_days": [31], "times": ["06:00"], "tz": "UTC"})
    assert [r.month for r in M.upcoming(rule, 3, THU)] == [12, 1, 3]


def test_cron_keeps_local_time_through_daylight_saving():
    rule = M.clean_rule({"every": "cron", "cron": "0 6 * * 1-5", "tz": "Europe/Paris"})
    runs = M.upcoming(rule, 200, THU)
    assert all(r.astimezone(M.ZoneInfo("Europe/Paris")).hour == 6 for r in runs)


def test_hours_rule_and_once():
    hours = M.clean_rule({"every": "hours", "interval": 2, "minute": 30, "tz": "UTC"})
    assert [r.strftime("%H:%M") for r in M.upcoming(hours, 2, THU)] == ["04:30", "06:30"]
    once = M.clean_rule({"every": "once", "at": "2026-12-24T09:00", "tz": "UTC"})
    assert M.upcoming(once, 3, THU) == [datetime(2026, 12, 24, 9, 0, tzinfo=timezone.utc)]
    assert M.next_from_rule(once, datetime(2027, 1, 1, tzinfo=timezone.utc)) is None


@pytest.mark.parametrize("bad", [
    {"every": "weekly"}, {"every": "minutes", "interval": 0}, {"every": "minutes", "interval": 5, "between": ["18:00", "08:00"]},
    {"every": "day", "times": ["25:00"]}, {"every": "day", "days": []}, {"every": "month", "month_days": [0]},
    {"every": "cron", "cron": "not cron"}, {"every": "day", "tz": "Mars/Base"},
])
def test_bad_rules_say_what_to_fix(bad):
    with pytest.raises(M.RuleError):
        M.clean_rule(bad)


def test_old_frequencies_read_as_rules_and_back():
    for freq in ("hourly", "daily", "weekdays", "weekly", "monthly"):
        rule = M.rule_from_frequency(freq, hour=7, minute=15, weekday=2, month_day=5, tz="UTC")
        assert M.frequency_of(M.clean_rule(rule)) == freq
        legacy = M.next_run(freq, hour=7, minute=15, weekday=2, month_day=5, tz="UTC", after=THU)
        assert M.next_run(freq, rule=rule, after=THU) == legacy


def test_a_stored_rule_wins_over_the_old_fields():
    row = SimpleNamespace(rule={"every": "minutes", "interval": 5, "tz": "UTC"}, frequency="daily", hour=7, minute=0,
                          weekday=0, month_day=1, timezone="UTC")
    assert L.rule_or_legacy(row)["every"] == "minutes"
    row.rule = None
    assert L.rule_or_legacy(row) == {"every": "day", "times": ["07:00"], "tz": "UTC"}


def test_plan_limits_name_the_plan_that_allows_more():
    assert L.next_plan_for("min_interval_minutes", 15) == "team"
    assert L.next_plan_for("min_interval_minutes", 60) == "pro"
    assert L.next_plan_for("active_schedules", 500) == "enterprise"
    assert L._rank("sandbox_guest") == "team" and L._rank("mystery") == "free"


def test_budget_defaults_to_notify_with_the_plan_cap():
    assert L.budget_of({}) == {"at_cap": "notify", "cap_minutes": None}
    assert L.budget_of({"run_budget": {"at_cap": "pause", "cap_minutes": "900"}}) == {"at_cap": "pause", "cap_minutes": 900}
    assert L.budget_of({"run_budget": {"at_cap": "explode", "cap_minutes": -3}}) == {"at_cap": "notify", "cap_minutes": None}


class _NoDb:
    def begin_nested(self):
        raise RuntimeError("no database here")


@pytest.mark.asyncio
async def test_unmetered_install_allows_every_minute_but_respects_its_own_floor(monkeypatch):
    monkeypatch.setattr(L, "_metered", lambda: False)
    every_minute = {"every": "minutes", "interval": 1, "tz": "UTC"}
    est = await L.check_schedule(_NoDb(), None, every_minute, kind="notebook")
    assert est["runs_per_month"] >= 43000
    monkeypatch.setenv("AISER_RUN_MIN_INTERVAL_MINUTES", "10")
    with pytest.raises(L.RunLimitError) as err:
        await L.check_schedule(_NoDb(), None, every_minute, kind="notebook")
    assert "every 10 minutes" in err.value.message


@pytest.mark.asyncio
async def test_metered_free_plan_refuses_hourly_and_names_pro(monkeypatch):
    monkeypatch.setattr(L, "_metered", lambda: True)

    async def plan(_db, _org):
        return "free"

    monkeypatch.setattr(L, "_plan", plan)
    with pytest.raises(L.RunLimitError) as err:
        await L.check_schedule(_NoDb(), "org-1", {"every": "hours", "interval": 1, "minute": 0, "tz": "UTC"}, kind="agent")
    assert "once a day" in err.value.message and "Pro" in err.value.message
    # A schedule that is off is never refused for how often it would run.
    await L.check_schedule(_NoDb(), "org-1", {"every": "day", "times": ["08:00"], "tz": "UTC"}, kind="agent", enabled=False)


@pytest.mark.asyncio
async def test_people_starting_a_run_are_never_paused():
    assert await L.can_start(_NoDb(), "org-1", kind="notebook", trigger="manual") == (True, "")


def test_hosted_organizations_always_have_a_stop():
    paid = {"metered": True, "included_minutes": 300, "billable": True, "at_cap": "notify", "cap_minutes": None}
    assert L.stop_at(paid) == 900
    assert L.stop_at({**paid, "cap_minutes": 2000}) == 2000  # an admin chose to spend more
    assert L.stop_at({**paid, "at_cap": "pause"}) == 300
    assert L.stop_at({**paid, "at_cap": "pause", "cap_minutes": 100}) == 100
    # Free can't be billed, so no setting takes it past what's included.
    free = {**paid, "billable": False, "included_minutes": 60}
    assert L.stop_at(free) == 60 and L.stop_at({**free, "cap_minutes": 9999, "at_cap": "pause"}) == 60


def test_self_hosted_stops_only_where_its_admin_says():
    own = {"metered": False, "included_minutes": L.UNLIMITED, "at_cap": "notify", "cap_minutes": 500}
    assert L.stop_at(own) is None
    assert L.stop_at({**own, "at_cap": "pause"}) == 500


def test_due_waits_for_the_first_time_after_the_rule_was_set():
    from src.shared.schedule_math import is_due, stamped

    set_at = datetime(2026, 12, 10, 9, 0, tzinfo=timezone.utc)
    rule = stamped({"every": "day", "times": ["08:00", "17:00"], "tz": "UTC"}, set_at)
    last_week = datetime(2026, 12, 3, tzinfo=timezone.utc)
    assert not is_due(rule, last_week, datetime(2026, 12, 10, 9, 5, tzinfo=timezone.utc))
    assert is_due(rule, last_week.isoformat(), datetime(2026, 12, 10, 17, 1, tzinfo=timezone.utc))
    assert not is_due(rule, datetime(2026, 12, 10, 17, 1, tzinfo=timezone.utc), datetime(2026, 12, 10, 18, 0, tzinfo=timezone.utc))
    assert is_due({"every": "day", "times": ["05:30"], "tz": "UTC"})


def test_scheduled_models_are_listed_among_automations():
    from src.modules.workspace.automations import _models

    rows = _models({"id": "m", "name": "Churn", "ops": {"retrain": "weekly", "score": {"schedule": "daily", "dataset_id": "d"}}})
    assert len(rows) == 2
    assert _models({"id": "m", "name": "x", "ops": {"retrain": "off"}}) == []


@pytest.mark.parametrize("minute", ["abc", "1.5", [1], {"x": 1}])
def test_hours_minute_that_isnt_a_number_is_a_rule_error(minute):
    with pytest.raises(M.RuleError, match="minute is 0 to 59."):
        M.clean_rule({"every": "hours", "interval": 1, "minute": minute, "tz": "UTC"})


def test_run_budget_100_warning_still_sent_after_80():
    assert L._already_warned("2026-12:80", "2026-12:100") is False
    assert L._already_warned("2026-12:100", "2026-12:80") is True
    assert L._already_warned("2026-12:80", "2026-12:80") is True
    assert L._already_warned("2026-11:100", "2026-12:80") is False
    for legacy in (None, "", "2026-12", "garbage", "2026-12:x"):
        assert L._already_warned(legacy, "2026-12:80") is False
