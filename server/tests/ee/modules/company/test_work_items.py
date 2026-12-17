"""One list of work: every kind lands in the same five columns, and only real steps are offered as moves."""

from src.modules.company import work_items as WI


def test_any_apps_status_words_find_their_column():
    words = {"To do": "todo", "In progress": "doing", "In review": "review", "Blocked": "waiting", "Done": "done",
             "Closed": "done", "On hold": "waiting", "Backlog": "todo"}
    assert {w: WI.column_of_choice(w) for w in words} == words
    assert WI.choice_for("review", ["To do", "In progress", "In review", "Done"]) == "In review"
    assert WI.choice_for("waiting", ["To do", "Done"]) is None


def _a(**kw):
    return {"id": "a1", "title": "x", "status": "open", "assignee_agent_id": "ag", "assignee_user_id": None, **kw}


def test_moves_are_real_steps_only():
    assert WI.assignment_moves(_a(status="proposed"), "me", True) == {"todo": "accept"}
    assert WI.assignment_moves(_a(status="proposed"), "me", False) == {}
    assert WI.assignment_moves(_a(), "me", True) == {"doing": "start"}
    assert WI.assignment_moves(_a(status="review"), "me", True) == {"done": "accept_result", "doing": "redo"}
    mine = _a(assignee_agent_id=None, assignee_user_id="me", status="doing")
    assert WI.assignment_moves(mine, "me", False) == {"review": "submit"}
    assert WI.assignment_moves(_a(status="review", assignee_agent_id=None, assignee_user_id="p"), "me", True) == {"done": "accept_result"}


def test_old_done_work_and_declined_work_leave_the_board():
    assert WI.assignment_item(_a(status="declined"), "me", True, []) is None
    assert WI.assignment_item(_a(status="done", finished_at="2020-01-01T00:00:00+00:00"), "me", True, []) is None
    assert WI.run_item({"id": "r", "title": "t", "status": "cancelled"}) is None
    assert WI.run_item({"id": "r", "title": "t", "status": "failed"})["column"] == "waiting"


def test_a_project_task_moves_by_its_own_status_choices():
    item = WI.record_item({"id": "r1", "title": "Ship it", "status": "In progress", "due_date": "2020-01-01"}, app_id="app",
                          app="Projects", entity="tasks", title_field="title", status_field="status",
                          choices=["To do", "In progress", "In review", "Blocked", "Done"], due_field="due_date", who="me@x")
    assert item["column"] == "doing" and item["overdue"] and set(item["moves"]) == {"todo", "waiting", "review", "done"}
