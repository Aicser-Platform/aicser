"""A question in any language reaches the analysis it asks for; English keeps its own patterns."""

from __future__ import annotations

import pytest

from ee.modules.ai.utils import mode_circuit as MC
from ee.modules.ai.utils import query_intent_principles as Q
from ee.modules.ai.utils import question_meaning as M
from ee.modules.ai.utils import routing_utils as R

BY_BRANCH = "ចំណូលលក់សរុបតាមសាខា"
WHY = "ហេតុអ្វីបានជាការលក់ធ្លាក់ចុះ ហើយយើងគួរធ្វើអ្វី"


class LLM:
    def __init__(self, asks=None, boom=False):
        self.asks, self.boom, self.calls = asks, boom, 0

    async def generate_completion_with_tools(self, **kw):
        self.calls += 1
        if self.boom:
            raise RuntimeError("down")
        return {"tool_calls": [{"name": "read_question", "arguments": {"asks_for": self.asks}}]}


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    monkeypatch.setattr(M, "_read", {})
    monkeypatch.setattr("ee.modules.ai.services.model_tiering.resolve_model_for_node", lambda *a, **k: "m")


@pytest.mark.asyncio
async def test_a_khmer_breakdown_is_not_told_to_return_one_number():
    assert Q.descriptive_sql_instruction(BY_BRANCH) == Q._DESCRIPTIVE_SCALAR_SQL  # unread: the patterns see nothing
    llm = LLM(["by_group"])
    await M.read_question(BY_BRANCH, llm)
    assert Q.descriptive_sql_instruction(BY_BRANCH) == Q._DESCRIPTIVE_BREAKDOWN_SQL
    assert not R.query_asks_for_trend(BY_BRANCH)
    await M.read_question(BY_BRANCH, llm)
    assert llm.calls == 1


@pytest.mark.asyncio
async def test_drivers_and_actions_in_khmer_run_both_engines():
    await M.read_question(WHY, LLM(["reasons", "actions"]))
    assert R.infer_analysis_mode_from_query(WHY) == "decision_intelligence"
    assert MC._query_wants_why(WHY) and MC._query_wants_actions(WHY) and not MC._query_wants_forecast(WHY)


@pytest.mark.asyncio
async def test_one_figure_asks_for_nothing_more():
    assert await M.read_question("មានអតិថិជនប៉ុន្មាន", LLM(["single_figure"])) == frozenset()
    assert await M.read_question("អតិថិជនសរុប", LLM("single_figure")) == frozenset()


@pytest.mark.asyncio
@pytest.mark.parametrize("llm", [None, LLM(boom=True), LLM(""), LLM(None)])
async def test_no_usable_answer_leaves_the_patterns_in_charge(llm):
    assert await M.read_question(BY_BRANCH, llm) is None
    assert M.meaning_of(BY_BRANCH) is None


def test_english_is_unchanged():
    assert Q.descriptive_sql_instruction("total sales by branch") == Q._DESCRIPTIVE_BREAKDOWN_SQL
    assert R.infer_analysis_mode_from_query("Why did sales drop last quarter?") == "diagnostic"
    assert R.query_asks_for_trend("monthly revenue")


def test_a_named_deliverable_keeps_its_own_mode():
    q = "Build a dashboard for sales"
    M.remember(q, ["actions"])
    assert R.infer_analysis_mode_from_query(q) == "dashboard"
