"""A shared top value is a tie, said as one: never a single winner."""
from ee.modules.ai.utils.answer_status import answer_status
from ee.modules.ai.utils.leader_tie import asks_for_a_leader, leader_tie
from ee.modules.ai.utils.narrative_contracts import format_verified_stats_for_prompt

BRANCHES = [{"branch": f"Branch {i}", "loans": 24} for i in range(1, 6)]


def test_five_branches_at_24_tie():
    tie = leader_tie(BRANCHES)
    assert tie == {"column": "loans", "label": "branch", "value": 24,
                   "groups": ["Branch 1", "Branch 2", "Branch 3", "Branch 4", "Branch 5"], "count": 5, "of": 5}


def test_a_clear_leader_is_no_tie():
    assert leader_tie([{"b": "A", "n": 30}, {"b": "B", "n": 24}, {"b": "C", "n": 24}]) is None
    assert leader_tie([{"b": "A", "n": 30}]) is None
    assert leader_tie([{"a": "x", "b": "y", "n": 1}, {"a": "z", "b": "w", "n": 1}]) is None  # two labels: not a ranking


def test_the_facts_say_tie():
    block = format_verified_stats_for_prompt("descriptive", {"leader_tie": leader_tie(BRANCHES)})
    assert "All 5 groups share the top value 24" in block and "never name one" in block


def test_a_leader_question_on_a_tie_asks_to_check():
    state = {"query": "Which branch has the most loans?", "sql_query": "SELECT 1", "query_result": BRANCHES}
    status = answer_status(state, {})
    assert status["status"] == "check" and status["reason"] == "All 5 groups tie at 24, so no single one leads."
    state["query"] = "Loans by branch"
    assert answer_status(state, {})["status"] == "verified"


def test_leader_words():
    assert asks_for_a_leader("Which region sold the most?") and not asks_for_a_leader("Revenue by region")
