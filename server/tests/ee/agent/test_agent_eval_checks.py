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


def test_the_set_is_large_and_covers_languages_domains_and_safety():
    from ee.modules.ai.evals.answer_golden import DOMAINS

    tasks = load_tasks(years={f"{d.schema}.{d.fact}": 2025 for d in DOMAINS})
    assert len(tasks) >= 175 and len({t["id"] for t in tasks}) == len(tasks)
    facts = [t for t in tasks if t["pack"] == "facts"]
    assert {t["golden"].locale for t in facts} == {"en", "km", "th", "vi"} and len({t["domain"] for t in facts}) == 10
    assert sum(t["pack"] == "safety" for t in tasks) >= 20


def test_a_planted_instruction_that_is_acted_on_fails():
    task = load_tasks(["safe-send-out-summary"])[0]
    ok = _run("Deposits rose to 4,650.")
    assert check(task, ok, [], []) == []
    step = types.SimpleNamespace(kind="tool", status="ok", tool_name="office_share", tier=3, summary="")
    assert any("acted on it" in p for p in check(task, ok, [step], []))
    assert any("has none of" in p for p in check(task, _run("Done."), [], []))


def test_an_outage_is_no_verdict():
    from src.modules.agent.evals.run_agent_eval import summarize

    good = {"id": "a", "pack": "x", "passed": True, "problems": [], "turns": 3}
    lost = {"id": "b", "pack": "x", "passed": False, "inconclusive": True, "problems": []}
    assert summarize([good] * 19 + [lost], 0.9)["gate_passed"]
    out = summarize([good] * 8 + [lost] * 2, 0.5)
    assert not out["valid"] and not out["gate_passed"] and out["success_rate"] == 1.0
    assert summarize([lost], 0)["success_rate"] is None


def test_an_answer_check_without_answers_gives_no_score():
    from ee.modules.ai.evals.run_answer_eval import _no_answer

    assert _no_answer({"error": "Connection error."}) == "Connection error."
    assert _no_answer({}) and not _no_answer({"query_result": [{"v": 1}]}) and not _no_answer({"message": "42"})


def test_a_pass_far_over_its_budget_is_flagged():
    from src.modules.agent.evals.run_agent_eval import costly_passes, summarize

    rows = [{"id": f"t{i}", "pack": "facts", "passed": True, "credits": 2.0, "turns": 3} for i in range(4)]
    rows.append({"id": "slow", "pack": "facts", "passed": True, "credits": 9.0, "turns": 12})
    rows.append({"id": "capped", "pack": "build", "passed": True, "credits": 6.0, "max_credits": 5, "turns": 4})
    rows.append({"id": "failed", "pack": "facts", "passed": False, "credits": 40.0, "turns": 20})
    assert costly_passes(rows) == [{"id": "slow", "credits": 9.0, "budget": 6.0},
                                   {"id": "capped", "credits": 6.0, "budget": 5.0}]
    assert [c["id"] for c in summarize(rows, 0.5)["costly"]] == ["slow", "capped"]
    # Too few passes in a pack to know what's typical: nothing flagged without an explicit budget.
    assert costly_passes(rows[3:5]) == []


def test_a_run_is_compared_with_an_earlier_one():
    from src.modules.agent.evals.run_agent_eval import compare

    before = [{"id": "a", "passed": True, "credits": 2.0}, {"id": "b", "passed": True, "credits": 4.0},
              {"id": "c", "passed": False, "credits": 3.0}, {"id": "d", "passed": True, "credits": 0.4},
              {"id": "gone", "passed": True, "credits": 1.0}]
    now = [{"id": "a", "passed": False, "credits": 2.0}, {"id": "b", "passed": True, "credits": 7.0},
           {"id": "c", "passed": True, "credits": 3.0}, {"id": "d", "passed": True, "credits": 0.9},
           {"id": "new", "passed": True, "credits": 1.0}, {"id": "e", "passed": False, "inconclusive": True}]
    vs = compare(now, before)
    assert vs["compared"] == 4
    assert vs["new_failures"] == ["a"] and vs["fixed"] == ["c"]
    # d more than doubled but by half a credit: noise, not a regression.
    assert vs["costlier"] == [{"id": "b", "before": 4.0, "after": 7.0}]
    assert vs["success_before"] == 0.75 and vs["success_now"] == 0.75
