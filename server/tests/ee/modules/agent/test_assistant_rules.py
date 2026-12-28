"""An employee-built assistant's own rules and tests: each only narrows what it may do, the loop and hand-offs read
them, its answers can be held to a shape and have personal data hidden, and its tests gate publishing to others."""

from types import SimpleNamespace

import pytest

from ee.modules.embed import agents as A
from ee.modules.embed import assistant_checks as C
from ee.modules.embed import assistant_rules as R


def test_rules_are_cleaned_to_known_keys_and_values():
    rules = R.clean({"approval": "every_change", "redact": ["emails", "nonsense"], "refuse_topics": ["Salaries", "", "Salaries"],
                     "tool_limits": {"send_message": {"channel": ["#sales", ""], "empty": []}},
                     "answer_shape": [{"name": "Total due", "kind": "number"}], "skill_ids": ["s1"], "unknown": 1})
    assert rules == {"approval": "every_change", "redact": ["emails"], "refuse_topics": ["Salaries"],
                     "tool_limits": {"send_message": {"channel": ["#sales"]}},
                     "answer_shape": [{"name": "total_due", "kind": "number", "required": True, "hint": ""}],
                     "skill_ids": ["s1"]}
    assert R.clean({}) == {} and R.clean({"approval": "usual"}) == {}
    assert R.clean({"connectors": []}) == {"connectors": []}  # none at all, unlike leaving it out
    with pytest.raises(R.RulesError):
        R.clean({"approval": "anything"})
    with pytest.raises(R.RulesError):
        R.clean({"answer_shape": [{"name": "a", "kind": "picture"}]})
    with pytest.raises(R.RulesError):
        R.clean({"answer_shape": [{"name": "a"}, {"name": "a"}]})


def test_read_only_and_every_change_only_ever_narrow():
    assert R.max_tier({"approval": "read_only"}, 2) == 0 and R.max_tier({}, 2) == 2
    kw = {"allow": "allow", "ask_every_time": "every", "ask_once": "once"}
    assert R.stricter({"approval": "every_change"}, 1, "allow", **kw) == "every"
    assert R.stricter({"approval": "every_change"}, 2, "once", **kw) == "every"
    assert R.stricter({"approval": "every_change"}, 0, "allow", **kw) == "allow"  # reading never asks
    assert R.stricter({"approval": "every_change"}, 2, "hand_back", **kw) == "hand_back"  # never looser
    assert R.stricter({}, 2, "allow", **kw) == "allow"
    ctx = A.agent_task_context({"id": "a1", "name": "Finance", "rules": {"approval": "read_only"}})
    assert ctx["max_tier"] == 0 and ctx["assistant_rules"] == {"approval": "read_only"}


def test_tool_values_outside_the_builders_list_are_refused():
    rules = {"tool_limits": {"send_message": {"channel": ["#sales", "#ops"]}}}
    assert R.limit_refusal(rules, "send_message", {"channel": "#sales"}) is None
    assert "#sales" in R.limit_refusal(rules, "send_message", {"channel": "#general"})
    assert R.limit_refusal(rules, "send_message", {"channel": ["#ops", "#ceo"]})
    assert R.limit_refusal(rules, "send_message", {}) is None  # the tool's own default applies
    assert R.limit_refusal(rules, "query_data", {"channel": "x"}) is None


def test_connectors_keep_outside_tools_to_the_chosen_connections():
    assert R.connector_allowed({"connectors": ["crm"]}, "mcp:crm")
    assert not R.connector_allowed({"connectors": ["crm"]}, "mcp:billing")
    assert not R.connector_allowed({"connectors": []}, "mcp:crm")
    assert R.connector_allowed({}, "mcp:crm")  # not set: every connection the person may use
    assert R.connector_allowed({"connectors": []}, "dashboards")  # Aicser's own tools aren't connectors


def test_personal_data_is_hidden_from_answers():
    text = "Mail ana@example.com or call +1 415 555 0101, card 4111 1111 1111 1111, key AKIAABCDEFGHIJKLMNOP."
    out = R.redact(text, ["emails", "phones", "cards", "secrets"])
    assert "ana@example.com" not in out and "[email]" in out
    assert "555 0101" not in out and "[phone]" in out
    assert "4111" not in out and "AKIA" not in out
    assert R.redact(text, []) == text
    assert R.redact("Order 1234 shipped", ["phones"]) == "Order 1234 shipped"


def test_answers_in_an_agreed_shape_are_read_and_checked():
    shape = R.clean({"answer_shape": [{"name": "total", "kind": "number"}, {"name": "approved", "kind": "yes_no"},
                                      {"name": "due", "kind": "date", "required": False}]})["answer_shape"]
    fields, problems = R.shaped('Here it is.\n```json\n{"total": 120.5, "approved": true, "due": "2027-03-01"}\n```', shape)
    assert fields == {"total": 120.5, "approved": True, "due": "2027-03-01"} and problems == []
    fields, problems = R.shaped('{"total": "lots"}', shape)
    assert "total should be a number." in problems and "approved is missing." in problems
    assert R.shaped("No fields here.", shape) == (None, ["The answer has no fields in the agreed shape."])
    assert R.shaped("anything", []) == (None, [])
    lines = R.prompt_lines({"answer_shape": shape, "refuse_topics": ["Salaries"]},
                           [{"name": "Month close", "description": "", "instructions": "1. Reconcile."}])
    assert any("```json" in line for line in lines) and any("Salaries" in line for line in lines)
    assert any("Month close" in line and "Reconcile" in line for line in lines)


def test_chat_instructions_carry_the_rules_but_not_the_answer_shape():
    scope = {"system_prompt": "Help finance.", "rules": {"refuse_topics": ["Salaries"], "answer_shape": [
        {"name": "total", "kind": "number", "required": True, "hint": ""}]}}
    chat = A.with_rules("Help finance.", scope)
    task = A.with_rules("Help finance.", scope, shape=True)
    assert "Salaries" in chat and "```json" not in chat and "```json" in task
    assert A.with_rules("Help.", {}) == "Help."


def test_tests_gate_publishing_beyond_the_builder_for_exactly_these_settings():
    checks = R.clean_checks([{"question": "What were sales in March?", "expect": "Gives the March total from the data"},
                             {"question": "", "expect": ""}])
    assert len(checks) == 1
    with pytest.raises(R.RulesError):
        R.clean_checks([{"question": "Sales?", "expect": ""}])
    config = {"name": "Finance", "checks": checks}
    row = SimpleNamespace(check_results=None)
    assert C.publish_blocked(row, config, "me") is None  # their own use never waits
    assert C.state(row, {"name": "Finance", "checks": []}) == {"status": "none"}
    assert C.state(row, config)["status"] == "not_run" and C.publish_blocked(row, config, "organization")
    row.check_results = {"fingerprint": R.fingerprint(config), "runs": [{"run_id": "r1", "passed": None}]}
    assert C.state(row, config)["status"] == "running" and C.publish_blocked(row, config, "project")
    row.check_results["runs"][0]["passed"] = False
    assert C.state(row, config)["status"] == "failed" and C.publish_blocked(row, config, "organization")
    row.check_results["runs"][0]["passed"] = True
    assert C.state(row, config)["status"] == "passed" and C.publish_blocked(row, config, "organization") is None
    changed = {**config, "system_prompt": "Something else"}
    assert C.state(row, changed)["status"] == "not_run"  # a changed setting runs the tests again


def test_text_arguments_can_be_limited_in_the_catalog():
    schema = {"properties": {"channel": {"type": "string", "description": "Where to post"}, "count": {"type": "integer"},
                             "to": {"type": "array", "items": {"type": "string"}}, "mode": {"type": "string", "enum": ["a", "b"]}}}
    out = A.limitable_args(schema)
    assert [a["name"] for a in out] == ["channel", "to", "mode"] and out[2]["choices"] == ["a", "b"]
