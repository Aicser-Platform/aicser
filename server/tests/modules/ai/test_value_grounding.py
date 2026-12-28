"""Ask reads each column's stored values, and sends the SQL back once when the result can't be trusted as is."""

import pytest

from ee.modules.ai.nodes.post_query_brain import post_query_brain_node
from ee.modules.ai.utils.schema_for_llm import format_schema_for_llm

SCHEMA = {
    "tables": [{"name": "T03_AGRMT", "columns": [{"name": "AGR_ID", "type": "varchar"}, {"name": "STATUS", "type": "char(1)"},
                                                  {"name": "ORIG_AMT", "type": "decimal"}]}],
    "understanding": {"values": {"T03_AGRMT.STATUS": {"values": ["A", "C", "W"], "complete": True,
                                                      "meanings": {"A": "Active", "C": "Closed", "W": "Written off"}}}},
}


@pytest.fixture(autouse=True)
def _decision_layer_off(monkeypatch):
    monkeypatch.setenv("DECISION_LAYER_BACKEND", "off")


@pytest.mark.parametrize("compact", [False, True])
def test_the_prompt_lists_codes_and_meanings_by_the_column(compact):
    text = format_schema_for_llm(SCHEMA, compact=compact)
    assert "values A = Active, C = Closed, W = Written off" in text
    assert "ORIG_AMT" in text and "ORIG_AMT(decimal; values" not in text


def _state(checks):
    return {"query": "How many written-off loans have open disputes?", "query_result": [{"n": 0}],
            "sql_query": "SELECT COUNT(*) AS n FROM t WHERE remark LIKE '%written off%'", "query_intent": {},
            "analytics_type": "descriptive", "execution_metadata": {}, "current_stage": "results_ready_for_evaluation",
            "query_checks": checks}


@pytest.mark.asyncio
async def test_a_result_check_sends_the_sql_back_once_with_its_notes():
    note = "Every number came back 0 with these filters: remark LIKE '%written off%'."
    out = await post_query_brain_node(_state([note]))
    ctx = out["correction_context"]
    assert out["current_stage"] == "post_query_correction_needed" and ctx["issue"] == "result_check"
    assert note in ctx["instruction"] and ctx["previous_sql"].startswith("SELECT COUNT(*)")
    assert out["query_checks"] == []
    # The rewrite came back with the same notes: no second round, the answer goes on.
    again = await post_query_brain_node({**out, "current_stage": "results_ready_for_evaluation", "query_checks": [note],
                                         "correction_context": None})
    assert (again.get("correction_context") or {}).get("issue") != "result_check"


@pytest.mark.asyncio
async def test_no_notes_no_detour():
    out = await post_query_brain_node(_state([]))
    assert (out.get("correction_context") or {}).get("issue") != "result_check"
