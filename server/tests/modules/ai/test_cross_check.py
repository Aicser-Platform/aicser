"""Hard questions get an independent second query; a disagreement routes one rewrite with both."""

from unittest.mock import AsyncMock, patch

import pytest

from ee.modules.ai.utils import cross_check as X

JOIN = "SELECT SUM(a.amt) AS total FROM a JOIN b ON b.id = a.id"


@pytest.mark.parametrize("main,other,want", [
    ([{"total": 100.0}], [{"s": 100.2}], "agree"),
    ([{"total": 100.0}], [{"s": 300.0}], "differ"),
    ([{"p": "x", "n": 10}, {"p": "y", "n": 5}], [{"p": "x", "c": 10}, {"p": "y", "c": 5}], "agree"),
    ([{"p": "x", "n": 10}, {"p": "y", "n": 5}], [{"p": "x", "c": 30}, {"p": "y", "c": 15}], "differ"),
    ([{"p": "x"}], [{"p": "y"}], "unclear"),
])
def test_compare(main, other, want):
    assert X.compare(main, other) == want


@pytest.mark.parametrize("state,want", [
    ({"sql_query": JOIN, "query_result": [{"total": 1}]}, True),
    ({"sql_query": "SELECT SUM(amt) FROM a", "query_result": [{"total": 1}]}, False),  # one table: not hard
    ({"sql_query": JOIN, "query_result": [{"total": 1}], "semantic_compiled": True}, False),
    ({"sql_query": JOIN, "query_result": [{"name": "x"}]}, False),  # nothing to compare
    ({"sql_query": "SELECT a.x FROM a JOIN b ON b.id = a.id", "query_result": [{"x": 1}]}, False),  # no total
])
def test_only_hard_numeric_questions(state, want):
    assert X.worth_checking(state) is want


@pytest.mark.asyncio
async def test_a_disagreement_becomes_one_rewrite_and_agreement_is_recorded():
    from ee.modules.ai.nodes.post_query_brain import post_query_brain_node

    def state():
        return {"query": "total amount?", "sql_query": JOIN, "query_result": [{"total": 100.0}],
                "query_result_row_count": 1, "current_stage": "results_ready_for_evaluation",
                "execution_metadata": {}, "data_source_id": "d"}

    with patch.object(X, "_write_independent_sql", new=AsyncMock(return_value="SELECT SUM(amt) FROM a")), \
            patch.object(X, "_run", new=AsyncMock(return_value=[{"s": 300.0}])):
        out = await post_query_brain_node(state(), litellm_service=object())
    assert out["current_stage"] == "post_query_correction_needed"
    assert out["correction_context"]["issue"] == "cross_check"
    assert "SELECT SUM(amt) FROM a" in out["correction_context"]["instruction"]
    assert out["execution_metadata"]["cross_check"] == {"result": "differ"}

    with patch.object(X, "_write_independent_sql", new=AsyncMock(return_value="SELECT SUM(amt) FROM a")), \
            patch.object(X, "_run", new=AsyncMock(return_value=[{"s": 100.1}])):
        out = await post_query_brain_node(state(), litellm_service=object())
    assert out["current_stage"] != "post_query_correction_needed"
    assert out["execution_metadata"]["cross_check"] == {"result": "agree"}
