"""The agent's self-check before an answer is shown (answer_check.py): failed steps are owned up to, and the answer
is in the language the person wrote in."""

import json

from src.modules.agent.answer_check import failed_steps, language_problem, main_script


def _call(i, name):
    return {"role": "assistant", "tool_calls": [{"id": f"c{i}", "function": {"name": name, "arguments": "{}"}}]}


def _result(i, content):
    return {"role": "tool", "tool_call_id": f"c{i}", "content": json.dumps(content)}


def test_a_step_that_failed_and_never_worked_is_named():
    messages = [{"role": "user", "content": "Email the invoice and update the sheet"},
                _call(1, "send_email"), _result(1, {"error": "Mailbox not connected"}),
                _call(2, "write_sheet"), _result(2, {"error": "timeout"}),
                _call(3, "write_sheet"), _result(3, {"ok": True})]
    assert failed_steps(messages) == ["send_email"]  # the sheet worked on the second try


def test_only_this_turn_counts():
    old = [{"role": "user", "content": "first"}, _call(1, "send_email"), _result(1, {"error": "x"})]
    assert failed_steps(old + [{"role": "assistant", "content": "done"}, {"role": "user", "content": "thanks, now this"}]) == []
    note = {"role": "user", "content": "[Note from Aicser] tool is now available"}
    assert failed_steps(old + [note]) == ["send_email"]  # Aicser's own notes don't start a new turn


def test_the_answer_follows_the_persons_writing_system():
    khmer_q = "សូមបង្ហាញការលក់សរុបប្រចាំខែនេះ"
    assert main_script(khmer_q) == "khmer"
    assert language_problem(khmer_q, "Total sales this month were 12,400 dollars across all branches.") == "khmer"
    assert language_problem(khmer_q, "ការលក់សរុបខែនេះគឺ ១២,៤០០ ដុល្លារ សម្រាប់សាខាទាំងអស់។") is None
    assert language_problem("ok", "Total sales this month were 12,400.") is None  # too short to tell
    assert language_problem("Show me sales by month for the north region", "Sales by month: January 400, February 520.") is None


def test_aicsers_own_refusals_are_not_failures_to_own_up_to():
    messages = [{"role": "user", "content": "Send the email"}, _call(1, "send_email"),
                _result(1, {"refused": True, "error": "The person declined this action."})]
    assert failed_steps(messages) == []
