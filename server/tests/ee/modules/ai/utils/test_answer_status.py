"""One status per answer: Verified, Check this (with the reason) or Not enough data."""

from ee.modules.ai.utils.answer_status import answer_status


def test_no_query_no_status():
    assert answer_status({"narration": "Hello"}) is None


def test_verified_when_rows_and_nothing_flagged():
    assert answer_status({"sql_query": "SELECT 1", "query_result": [{"a": 1}]})["status"] == "verified"


def test_not_enough_data_on_no_rows_or_failure():
    assert answer_status({"sql_query": "SELECT 1", "query_result": []})["status"] == "not_enough_data"
    assert answer_status({"sql_query": "SELECT 1", "critical_failure": True})["status"] == "not_enough_data"


def test_check_names_the_first_reason():
    out = answer_status({
        "sql_query": "SELECT 1",
        "query_result": [{"a": 1}, {"a": 2}],
        "execution_metadata": {"result_caveats": ["region: 40% of rows have no value."]},
        "verification_results": [{"passed": False}],
    })
    assert out == {"status": "check", "reason": "region: 40% of rows have no value.", "more": 1}


def test_weak_grounding_is_a_check():
    out = answer_status({"sql_query": "x", "query_result": [{"a": 1}],
                         "global_evaluation": {"main": {"decision": "needs_regeneration"}}})
    assert out["status"] == "check"
