from datetime import date, timedelta

import pytest

from src.modules.company import review as R
from src.modules.company.service import CompanyError

WEEK = date(2026, 12, 7)


def goal(id, **kw):
    return {"id": id, "title": id, "status": "on_track", "measured": None, "metric": None, "last_check_in": None, "due": None, **kw}


def test_a_week_is_its_monday_and_never_one_to_come():
    assert R.week_of("2026-12-11") == WEEK
    assert R.week_of(WEEK) == WEEK
    with pytest.raises(CompanyError):
        R.week_of(date.today() + timedelta(days=15))
    with pytest.raises(CompanyError):
        R.week_of("next week")


def test_change_shows_only_when_both_weeks_were_measured():
    rows = R.scorecard([goal("a", measured={"value": 12.0, "ok": True}, metric={"metric": "sales", "op": "gte", "target": 10}),
                        goal("b", measured={"value": 5.0}), goal("c", last_check_in={"note": "ok", "at": "2026-12-08T01:00:00"})],
                       {"a": 10.0, "c": 3}, WEEK)
    assert [r["change"] for r in rows] == [2.0, None, None]
    assert [r["checked"] for r in rows] == [False, False, True]


def test_the_most_pressing_comes_first():
    rows = R.scorecard([goal("risky", status="at_risk"), goal("fine"), goal("off", status="off_track"),
                        goal("low", measured={"value": 1, "ok": False})], {}, WEEK)
    work = [{"id": "x", "title": "x", "status": "blocked"}, {"id": "y", "title": "y", "status": "doing", "overdue": True},
            {"id": "z", "title": "z", "status": "done"}]
    assert [a["why"] for a in R.attention(rows, work, WEEK)] == ["off_track", "blocked", "overdue", "at_risk", "below_target"]


def test_follow_through_counts_only_work_someone_was_given():
    assert R.follow_through([{"assignment_id": "1", "status": "done"}, {"assignment_id": "2", "status": "doing"},
                             {"assignment_id": "3", "status": "declined"}, {"assignment_id": None, "status": None}]) == {"done": 1, "of": 2}
