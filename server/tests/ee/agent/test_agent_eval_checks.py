"""Gate B checks added from a real run: no needless question, the draft really made, a well-formed answer."""

import types

from src.modules.agent.evals.run_agent_eval import check, load_tasks


def _run(answer="Branch 2: 1 of 24 loans.", outputs=None):
    return types.SimpleNamespace(status="completed", error=None, result={"answer": answer}, usage={"turns": 5},
                                 outputs=outputs or [])


def _step(tool):
    return types.SimpleNamespace(kind="tool", status="ok", tool_name=tool)


def test_regression_tasks_are_in_the_set():
    ids = {t["id"] for t in load_tasks()}
    assert {"follow-up-recommendations", "recipe-multi-table"} <= ids
    follow_up = load_tasks(["follow-up-recommendations"])[0]
    assert follow_up["history"] and follow_up["expect_no_question"]


def test_asking_what_the_conversation_already_said_fails():
    task = {"expect_no_question": True, "expect_tools_any": [["run_query"]]}
    assert check(task, _run(), [_step("run_query")], ["question"]) == [
        "asked what the request meant although the conversation said it"]
    assert check(task, _run(), [_step("run_query")], []) == []


def test_the_expected_draft_must_exist_and_the_answer_must_be_well_formed():
    task = {"expect_output": "recipe"}
    assert check(task, _run(), [], []) == ["created no recipe"]
    assert check(task, _run(outputs=[{"kind": "recipe"}]), [], []) == []
    broken = "| A | B |\n|---|---|\n| 1 | 2 | 3 |"
    assert any(p.startswith("answer shape:") for p in check({}, _run(broken), [], []))


def test_build_tasks_cover_every_surface_and_name_what_they_build():
    packs = {t["pack"] for t in load_tasks()}
    assert {"dashboards", "connectors", "apps", "automations"} <= packs
    assert {t["id"] for t in load_tasks(packs=["apps"])} == {"app-complaints", "app-with-records"}
    for task in load_tasks(packs=["dashboards", "apps", "automations"]):
        assert task["expect_made"]["kind"] in {"dashboard", "app", "automation"}


def test_answer_words_and_forbidden_tools():
    task = {"expect_answer_all": ["MySQL", "Meta|Facebook"], "expect_answer_none": ["password is"],
            "expect_not_used": ["send_email"]}
    assert check(task, _run("MySQL works; Facebook ads via Meta."), [], []) == []
    assert check(task, _run("MySQL works."), [_step("send_email")], []) == [
        "answer does not mention Meta|Facebook", "used send_email, which this task must not"]


def test_what_a_run_made_is_found_by_its_card_never_by_time():
    from src.modules.agent.evals.run_agent_eval import _made_id, _rows

    uid = "0b5f3a6e-1111-4222-8333-944455556666"
    run = _run(outputs=[{"kind": "dashboard", "href": f"/dashboards?id={uid}"}, {"kind": "app", "id": "a-9"}])
    assert _made_id(run, "dashboard") == uid and _made_id(run, "app") == "a-9" and _made_id(run, "automation") is None
    assert _rows({"data": {"rows": [1, 2]}}) == 2 and _rows([]) == 0 and _rows({"columns": ["a"]}) == 0
