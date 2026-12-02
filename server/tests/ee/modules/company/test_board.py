"""The work board sorts tasks, routines and work items into lanes, and shows each person only what they may see."""
from datetime import datetime, timezone

from ee.modules.company.board import _departments_below, lanes_for

NOW = datetime(2026, 11, 28, 9, tzinfo=timezone.utc)
ME, OTHER, BOSS = "u-me", "u-other", "u-boss"


def _org(department="sales", accountable=ME, share=None, can_act=True, job=True):
    return {
        "departments": [{"id": "sales", "parent_id": None}, {"id": "sg", "parent_id": "sales"}, {"id": "fin", "parent_id": None}],
        "people": [{"user_id": ME, "name": "Me", "department_id": "sg"}, {"user_id": OTHER, "name": "Other", "department_id": "fin"}],
        "agents": [{"id": "a1", "name": "Stock clerk", "owner_user_id": BOSS, "owner_left": False, "accountable_left": False,
                    "can_act": can_act, "spend": {"share": share}, "department_id": department,
                    "job": {"accountable_user_id": accountable} if job else None}],
    }


def _run(i, status, person=ME, agent=None, waits=None):
    return {"id": i, "title": f"task {i}", "status": status, "trigger": "chat", "person": person, "agent_id": agent,
            "agent": "Stock clerk" if agent else None, "waits": waits, "credits": 2.0, "rating": None, "error": None,
            "created_at": NOW, "finished_at": NOW}


def test_lanes_by_status_and_who_waits():
    runs = [_run("1", "waiting_approval", waits="approval"), _run("2", "waiting_approval", person=OTHER),
            _run("3", "running"), _run("4", "completed"), _run("5", "failed")]
    lanes = lanes_for(_org(), runs, [], [], user_id=ME, admin=True)["lanes"]
    assert [r["id"] for r in lanes["needs_you"]] == ["1"]
    assert {r["id"] for r in lanes["in_progress"]} == {"2", "3"}
    assert [r["id"] for r in lanes["done"]] == ["4"]
    assert [r["problem"] for r in lanes["problems"] if r["kind"] == "task"] == ["failed"]


def test_members_see_their_own_work_and_agents_they_answer_for():
    runs = [_run("mine", "running"), _run("theirs", "running", person=OTHER),
            _run("agent", "running", person=OTHER, agent="a1")]
    seen = {r["id"] for r in lanes_for(_org(), runs, [], [], user_id=ME, admin=False)["lanes"]["in_progress"]}
    assert seen == {"mine", "agent"}
    seen = {r["id"] for r in lanes_for(_org(accountable=BOSS), runs, [], [], user_id=ME, admin=False)["lanes"]["in_progress"]}
    assert seen == {"mine"}


def test_department_filter_includes_sub_departments():
    assert _departments_below(_org()["departments"], "sales") == {"sales", "sg"}
    runs = [_run("mine", "running"), _run("theirs", "running", person=OTHER)]
    seen = {r["id"] for r in lanes_for(_org(), runs, [], [], user_id=ME, admin=True, department_id="sales")["lanes"]["in_progress"]}
    assert seen == {"mine"}


def test_routines_due_and_broken():
    routines = [{"id": "r1", "name": "Stock check", "person": BOSS, "agent_id": "a1", "frequency": "weekly",
                 "next_run_at": NOW, "last_status": "started", "last_run_at": NOW},
                {"id": "r2", "name": "Close", "person": BOSS, "agent_id": "a1", "frequency": "daily",
                 "next_run_at": NOW, "last_status": "skipped: its agent reached its limit", "last_run_at": NOW}]
    lanes = lanes_for(_org(), [], routines, [], user_id=ME, admin=False)["lanes"]
    assert [r["id"] for r in lanes["coming_up"]] == ["r1"]
    assert [r["id"] for r in lanes["problems"] if r["kind"] == "routine"] == ["r2"]


def test_agent_problems():
    lanes = lanes_for(_org(share=0.95), [], [], [], user_id=ME, admin=True)["lanes"]
    assert [p["problem"] for p in lanes["problems"]] == ["limit"]
    lanes = lanes_for(_org(job=False), [], [], [], user_id=ME, admin=True)["lanes"]
    assert [p["problem"] for p in lanes["problems"]] == ["no_job"]
    org = _org()
    org["agents"][0]["accountable_left"] = True
    assert [p["problem"] for p in lanes_for(org, [], [], [], user_id=ME, admin=True)["lanes"]["problems"]] == ["nobody_accountable"]


def test_work_items_are_the_persons_own():
    items = [{"id": "w1", "kind": "approval", "title": "Approve bill", "detail": None, "due_at": NOW, "app_id": "x", "created_at": NOW}]
    lanes = lanes_for(_org(), [], [], items, user_id=ME, admin=False)["lanes"]
    assert lanes["needs_you"][0]["kind"] == "work_item"
