"""Questions answered in steps: each step is checked, fixed once when it fails or needs a second look, and the
answer leads with the first step that returned rows."""

from unittest.mock import AsyncMock, patch

import pytest

from ee.modules.ai.nodes import multi_step_execution_node as M
from ee.modules.ai.nodes.multi_step_sql_node import multi_step_sql_node


class Engine:
    def __init__(self, answers):
        self.answers = answers
        self.ran = []

    async def execute_query(self, query, **_):
        self.ran.append(query)
        return self.answers[query]


class Data:
    async def get_data_source_by_id(self, _):
        return {"id": "ds1", "type": "postgresql"}


def _state(sqls):
    return {"data_source_id": "ds1", "user_id": "u1", "data_source_schema": {"tables": []},
            "multi_step_sqls": [{"id": f"q{i + 1}", "question": f"part {i + 1}", "sql": s} for i, s in enumerate(sqls)]}


@pytest.mark.asyncio
async def test_a_failed_step_is_fixed_once_and_the_first_step_with_rows_leads():
    engine = Engine({
        "SELECT n FROM t WHERE s = 1": {"success": False, "error": "STATUS never holds 'open'; use 'O'"},
        "SELECT n FROM t WHERE s = 2": {"success": True, "data": [{"n": 315}]},
        "SELECT p, n FROM t GROUP BY p": {"success": True, "data": [{"p": "PP", "n": 3}]},
    })
    with patch.object(M, "_fix_step", new=AsyncMock(return_value="SELECT n FROM t WHERE s = 2")) as fix:
        out = await M.multi_step_execution_node(_state(["SELECT n FROM t WHERE s = 1", "SELECT p, n FROM t GROUP BY p"]), engine, Data(), object())
    assert fix.await_count == 1
    assert out["multi_step_results"][0]["repaired"] is True and out["multi_step_results"][0]["sql"] == "SELECT n FROM t WHERE s = 2"
    assert out["query_result"] == [{"n": 315}] and out["current_stage"] == "multi_step_done"


@pytest.mark.asyncio
async def test_a_step_with_doubts_keeps_the_rewrite_only_when_it_has_fewer():
    engine = Engine({
        "SELECT SUM(s) FROM t JOIN u ON u.k = t.k": {"success": True, "data": [{"s": 9}], "checks": ["joined rows are counted more than once"]},
        "SELECT SUM(s) FROM t": {"success": True, "data": [{"s": 3}], "checks": []},
    })
    with patch.object(M, "_fix_step", new=AsyncMock(return_value="SELECT SUM(s) FROM t")):
        out = await M.multi_step_execution_node(_state(["SELECT SUM(s) FROM t JOIN u ON u.k = t.k"]), engine, Data(), object())
    assert out["query_result"] == [{"s": 3}]
    assert "checks" not in out["multi_step_results"][0]


@pytest.mark.asyncio
async def test_an_empty_first_step_does_not_sink_the_answer():
    engine = Engine({"SELECT n FROM t WHERE 1 = 0": {"success": True, "data": []},
                     "SELECT n FROM t": {"success": True, "data": [{"n": 1}]}})
    out = await M.multi_step_execution_node(_state(["SELECT n FROM t WHERE 1 = 0", "SELECT n FROM t"]), engine, Data())
    assert out["query_result"] == [{"n": 1}] and out["current_stage"] == "multi_step_done"


@pytest.mark.asyncio
async def test_a_step_without_sql_is_left_out_not_run_as_a_placeholder():
    state = {"multi_step_plan": {"sub_questions": [{"id": "q1", "question": "how many?"}]},
             "data_source_schema": {"tables": [{"name": "t", "columns": [{"name": "a", "type": "int"}]}]}}
    with patch("ee.modules.ai.nodes.multi_step_sql_node.node_llm",
               new=AsyncMock(return_value={"success": True, "content": "I cannot answer that."})):
        out = await multi_step_sql_node(state, object())
    assert out["multi_step_sqls"] == [] and out["current_stage"] == "multi_step_failed"
