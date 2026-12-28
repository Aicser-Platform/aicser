"""Ask which meaning when the question is open in this data and the writer is unsure; otherwise offer the others."""

import asyncio

from ee.modules.ai.utils import readings as rd

R = [{"question": "Which branch has the most loans by number of loans?", "why": "loans has one row per loan"},
     {"question": "Which branch has the largest total loan amount?", "why": "loans.amount holds each loan's value"}]


def _state(**kw):
    s = {"can_ask": True, "execution_metadata": {}, "query": "Which branch has the most loans?"}
    s.update(kw)
    return s


def test_clean_keeps_three_distinct_readings():
    raw = R + [R[0], "Which branch has the most open loans?", {"question": "x"}, 5, {"question": "Fourth one here?"}]
    out = rd.clean(raw)
    assert [r["question"] for r in out] == [R[0]["question"], R[1]["question"], "Which branch has the most open loans?"]
    assert rd.clean(None) == [] and rd.clean("text") == []


def test_asks_only_when_unsure_and_someone_can_answer(monkeypatch):
    monkeypatch.delenv("AISER_ASK_WHEN_UNSURE", raising=False)
    monkeypatch.delenv("AISER_ASK_BELOW_CONFIDENCE", raising=False)
    assert rd.should_ask(_state(), R, 0.5)
    assert not rd.should_ask(_state(), R, 0.9)  # fairly sure: answer, offer the other
    assert not rd.should_ask(_state(), R[:1], 0.3)  # one meaning
    assert not rd.should_ask(_state(), R, None)  # no confidence given: don't stop the answer
    assert not rd.should_ask(_state(can_ask=False), R, 0.3)  # scheduled / API / eval run
    assert not rd.should_ask(_state(reading_asked=True), R, 0.3)  # once a turn
    assert not rd.should_ask(_state(clarification_response="Which branch …"), R, 0.3)  # already answered
    assert not rd.should_ask(_state(agent_context={"ask_when_unsure": "never"}), R, 0.3)
    monkeypatch.setenv("AISER_ASK_BELOW_CONFIDENCE", "0.4")
    assert not rd.should_ask(_state(), R, 0.5)
    monkeypatch.setenv("AISER_ASK_WHEN_UNSURE", "off")
    assert not rd.should_ask(_state(), R, 0.1)


def test_ask_sets_a_card_with_context_and_recommendation():
    s = _state()
    rd.ask(s, R, "Loans can be counted or summed by amount; I recommend counting, since you asked how many.")
    assert rd.wants_answer(s) and s["reading_asked"]
    p = rd.payload(s)
    assert p["clarification_type"] == "options" and p["recommended"] == 0
    assert p["options"] == [R[0]["question"], R[1]["question"]]
    assert p["context"][1]["why"] == R[1]["why"] and "recommend" in p["question"]
    s2 = _state()
    rd.ask(s2, R, "")
    assert "I recommend the first: loans has one row per loan" in rd.payload(s2)["question"]


def test_other_readings_lead_the_follow_ups():
    s = _state(execution_metadata={"readings": R})
    out = rd.follow_ups(s, ["Show loans by month", R[1]["question"]])
    assert out == [R[1]["question"], "Show loans by month"]


def test_route_after_sql_goes_to_the_question():
    from ee.modules.ai.services.langgraph_orchestrator import LangGraphMultiAgentOrchestrator

    s = _state()
    rd.ask(s, R, "")
    cond = LangGraphMultiAgentOrchestrator._after_nl2sql_condition
    assert cond(object.__new__(LangGraphMultiAgentOrchestrator), s) == "clarify"
    assert cond(object.__new__(LangGraphMultiAgentOrchestrator), _state()) == "validate"


def test_clarification_node_sends_the_reading_card():
    from ee.modules.ai.nodes.clarification_node import _build_clarification_payload

    s = _state(trace_id="t1")
    rd.ask(s, R, "Counted or summed? I recommend counting.")
    p = asyncio.run(_build_clarification_payload(s))
    assert p["question"] == "Counted or summed? I recommend counting." and p["options"][0] == R[0]["question"]
    assert p["trace_id"] == "t1"
