"""The loop from goal to return: what matters first, what work earned, routines that say nothing new, experiments,
review suggestions, and plans that keep to their limits."""

from datetime import date, datetime, timedelta, timezone

import pytest

from src.modules.company import planning as P
from src.modules.company import returns as RT
from src.modules.company import review as R
from src.modules.company import value as V
from src.modules.company.service import CompanyError
from src.modules.notifications.attention import decide, opened, record

TODAY = date(2026, 12, 31)


def test_work_for_a_goal_off_track_and_past_due_comes_first_with_its_reasons():
    hot, why = V.score({"status": "open", "due": "2026-12-20"}, {"status": "off_track", "priority_key": "p1"}, TODAY)
    calm, _ = V.score({"status": "open", "due": "2027-03-01"}, {"status": "on_track"}, TODAY)
    costly, _ = V.score({"status": "open", "due": "2026-12-20", "budget": 3000}, {"status": "off_track", "priority_key": "p1"}, TODAY)
    assert hot > costly > calm
    assert why == ["goal_off_track", "past_due"] and V.WHY["past_due"] == "Past due"
    ranked = V.rank([{"column": "done", "status": "done"}, {"column": "todo", "status": "open", "objective_id": "g"}],
                    {"g": {"status": "at_risk"}}, TODAY)
    assert "value" not in ranked[0] and ranked[1]["why"] == ["goal_at_risk"]


def test_return_on_work_adds_up_measured_progress_per_100_credits():
    exp = {"baseline": 10, "target": 20}
    rows = [{"id": "1", "objective_id": "g", "status": "done", "credits": 50, "expected": exp, "measured": {"value": 15}},
            {"id": "2", "objective_id": "g", "status": "done", "credits": 50, "expected": exp, "measured": None},
            {"id": "3", "objective_id": "h", "status": "doing", "credits": 10}]
    goals = {g["id"]: g for g in RT.rollup(rows, "objective_id", {"g": "Grow", "h": "Hire"})}
    assert goals["g"]["progress"] == 0.5 and goals["g"]["per_100_credits"] == 0.5 and goals["g"]["to_measure"] == 1
    assert goals["h"]["progress"] is None and goals["h"]["credits"] == 10
    assert RT.progress({"baseline": 10, "target": 20}, {"value": 60}) == 1.5  # capped
    assert RT.progress({"baseline": 10, "target": 5}, {"value": 7}) == 0.6  # lower is better works the same way


def test_a_routine_that_says_the_same_or_always_fails_is_called_out_and_a_young_one_is_not():
    assert RT.routine_verdict(6, 0, 1) == "same"
    assert RT.routine_verdict(5, 5, 0) == "fails"
    assert RT.routine_verdict(6, 0, 4) is None
    assert RT.routine_verdict(2, 2, 0) is None


def test_experiments_show_their_ways_side_by_side():
    x = {"id": "x1", "name": "Calls or emails"}
    rows = [{"id": "b", "title": "Email", "status": "done", "expected": {"metric": "m2", "baseline": 0, "target": 10, "experiment": {**x, "arm": "B"}},
             "measured": {"value": 2, "change": 2}},
            {"id": "a", "title": "Call", "status": "done", "expected": {"metric": "m1", "baseline": 0, "target": 10, "experiment": {**x, "arm": "A"}},
             "measured": {"value": 5, "change": 5}}]
    [one] = RT.experiments(rows)
    assert one["name"] == "Calls or emails" and [a["arm"] for a in one["arms"]] == ["A", "B"]
    assert [a["progress"] for a in one["arms"]] == [0.5, 0.2]


def test_the_review_suggests_decisions_once_with_who_carries_them_out():
    needs = [{"kind": "goal", "why": "off_track", "id": "g", "title": "Win back 40 customers"},
             {"kind": "assignment", "why": "blocked", "id": "a", "title": "Call the top 10"}]
    ideas = R.suggest(needs, {"g": {"owner_user_id": "u1"}}, {"a": {"accountable_user_id": "u2", "objective_id": "g"}},
                      [{"text": "ដោះស្រាយ “Call the top 10”"}], [{"text": "Hire a closer", "assignment_id": "w", "status": "doing"}])
    assert [i["text"] for i in ideas] == ["Agree the next step for “Win back 40 customers”", "Follow up on “Hire a closer”"]
    assert ideas[0]["assignee_user_id"] == "u1" and ideas[0]["title"] == "Win back 40 customers"  # worded by each app


@pytest.mark.asyncio
async def test_plans_and_experiments_keep_to_their_limits_before_anything_is_made():
    with pytest.raises(CompanyError, match="at most 8"):
        await P.plan_goal("o", "u", "g", [{"title": f"s{i}", "assignee_user_id": "u"} for i in range(9)], proposed=True)
    arm = {"title": "Try", "assignee_user_id": "u", "expected": {"data_source_id": "d", "metric": "sales", "op": "gte", "target": 1}}
    with pytest.raises(CompanyError, match="its own measure"):
        await P.start_experiment("o", "u", "Calls or emails", [arm, arm], proposed=True)
    with pytest.raises(CompanyError, match="two or three"):
        await P.start_experiment("o", "u", "One way", [arm], proposed=True)


def test_unread_messages_slow_down_and_opening_one_brings_the_pace_back():
    now = datetime(2026, 12, 31, 3, tzinfo=timezone.utc)
    state: dict = {}
    for n in range(3):
        state = record(state, f"routine:s{n}", "x", now=now)
    later = now + timedelta(days=1)
    assert decide(state, "routine:s9", "y", now=later) == (False, "not_read")
    assert decide(state, "routine:s9", "y", now=now + timedelta(days=3))[0]
    assert decide(state, "routine_failed:s9", "failing", value="high", now=later)[0]
    assert decide(opened(state, "routine"), "routine:s9", "y", now=later)[0]
