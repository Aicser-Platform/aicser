"""Unit tests for deterministic finance domain verification, adaptive reasoning tiering, and finance playbooks."""

from __future__ import annotations

import json
from pathlib import Path

from ee.modules.agent import domain_check as D
from ee.modules.agent import playbooks as P
from ee.modules.agent import reasoning as R


def _playbook_msg(name: str) -> dict:
    return {
        "role": "assistant",
        "tool_calls": [
            {"id": "call_1", "function": {"name": "playbooks", "arguments": json.dumps({"name": name})}}
        ],
    }


def test_table_total_problems_passes_when_rows_tie_out():
    answer = (
        "| Segment | Revenue (USD) | Gross Margin % |\n"
        "| --- | --- | --- |\n"
        "| North | $1,200.00 | 42.0% |\n"
        "| South | $800.00 | 38.0% |\n"
        "| Adjustments | ($150.00) | - |\n"
        "| **Total** | **$1,850.00** | **40.4%** |\n"
    )
    assert D.table_total_problems(answer) == []


def test_table_total_problems_flags_mismatched_total_row():
    answer = (
        "| Segment | Revenue (USD) |\n"
        "| --- | --- |\n"
        "| North | $1,200.00 |\n"
        "| South | $800.00 |\n"
        "| Total | $2,500.00 |\n"
    )
    problems = D.table_total_problems(answer)
    assert len(problems) == 1
    assert "Revenue (USD)" in problems[0]
    assert "2,000.00" in problems[0]
    assert "2,500.00" in problems[0]


def test_table_total_problems_skips_non_additive_and_subtotal_tables():
    # Average / ratio columns should never be summed.
    rates_table = (
        "| Branch | Default Rate | Avg Ticket |\n"
        "| --- | --- | --- |\n"
        "| A | 3.2 | 120 |\n"
        "| B | 4.8 | 180 |\n"
        "| Total | 4.0 | 150 |\n"
    )
    assert D.table_total_problems(rates_table) == []

    # Tables with intermediate subtotals should not trigger double-counting false positives.
    subtotal_table = (
        "| Line | Amount |\n"
        "| --- | --- |\n"
        "| Product A | 100 |\n"
        "| Subtotal | 100 |\n"
        "| Product B | 50 |\n"
        "| Total | 150 |\n"
    )
    assert D.table_total_problems(subtotal_table) == []


def test_mixed_currency_requires_fx_disclosure_in_finance_context():
    msgs = [_playbook_msg("finance-and-accounting")]
    bad = "Q4 2026 revenue was USD 1,200,000 in US and EUR 450,000 in Europe."
    good = "Q4 2026 revenue was USD 1,200,000 in US and EUR 450,000 in Europe (translated at spot FX rate 1.08 USD/EUR)."

    assert len(D.finance_problems(bad, msgs)) == 1
    assert "FX rate" in D.finance_problems(bad, msgs)[0]
    assert D.finance_problems(good, msgs) == []
    # Without a finance playbook loaded, mixed-currency prose does not false-positive.
    assert D.finance_problems(bad, []) == []


def test_missing_period_flagged_only_when_finance_context_active():
    msgs = [_playbook_msg("finance-and-accounting")]
    bad = "Revenue was USD 4.2M and EBITDA was USD 1.1M."
    good = "FY2026 revenue was USD 4.2M and EBITDA was USD 1.1M."

    assert any("accounting period" in p for p in D.finance_problems(bad, msgs))
    assert D.finance_problems(good, msgs) == []


def test_skill_attached_playbook_activates_finance_checks():
    # A saved skill's playbook is injected into the system prompt, not loaded via the playbooks tool.
    bad = "Revenue was USD 4.2M and EBITDA was USD 1.1M."

    assert D.domain_problems(bad, []) == []
    assert D.domain_problems(bad, [], extra_playbooks=()) == []
    problems = D.domain_problems(bad, [], extra_playbooks=["Finance_and Accounting"])
    assert any("accounting period" in p for p in problems)
    assert D.domain_problems(bad, [], extra_playbooks=["design-and-architecture"]) == []
    # Unchanged when the playbook already came from a tool call.
    msgs = [_playbook_msg("finance-and-accounting")]
    assert D.domain_problems(bad, msgs) == D.domain_problems(bad, msgs, extra_playbooks=["finance-and-accounting"])


def test_valuation_and_portfolio_playbooks_require_assumptions_and_sensitivity():
    msgs = [_playbook_msg("finance-valuation-modeling")]
    incomplete = "For FY2026–FY2030, our DCF valuation gives an Enterprise Value of USD 18.4M."
    complete = (
        "For FY2026–FY2030, our DCF valuation gives an Enterprise Value of USD 18.4M "
        "(Base case, assuming 10.5% WACC and 3.0% terminal growth; Bear downside sensitivity is USD 14.1M)."
    )

    problems = D.finance_problems(incomplete, msgs)
    assert len(problems) == 2
    assert any("assumptions" in p for p in problems)
    assert any("sensitivity" in p for p in problems)
    assert D.finance_problems(complete, msgs) == []


def test_adaptive_turn_tier_escalates_on_verification_rewrite():
    assert R.turn_tier("adaptive", first_turn=False, recovering=False, verifying=False) is None
    assert R.turn_tier("adaptive", first_turn=False, recovering=False, verifying=True) == "strong"
    assert R.turn_tier("economy", first_turn=True, recovering=True, verifying=True) is None
    assert R.turn_tier("always", first_turn=False, recovering=False, verifying=False) == "strong"


def test_finance_eval_tasks_are_valid_json_and_present():
    tasks_path = Path(__file__).resolve().parents[4] / "ee/modules/agent/evals/agent_tasks.json"
    data = json.loads(tasks_path.read_text(encoding="utf-8"))
    ids = {t["id"] for t in data["tasks"]}
    assert {
        "finance-variance-bridge",
        "finance-reconciliation-cash",
        "finance-valuation-sensitivity",
        "finance-portfolio-covenant-stress",
    } <= ids


def test_new_finance_playbooks_are_thin_and_well_formed():
    for name in ("finance-and-accounting", "finance-valuation-modeling", "finance-portfolio-and-risk"):
        pb = P.get(name)
        assert pb is not None
        assert pb["title"] and len(pb["when"]) > 30
        assert 400 < len(pb["body"]) < 3000
        assert "run_python" in P.tools_named(pb["body"])


def test_universal_playbooks_discovery_by_query_and_domain():
    from ee.modules.agent import skills as SK

    # Universal skill packs cover professional, scientific, media and personal/human domains.
    assert {"engineering", "science", "media", "health", "wellbeing", "learning", "personal"} <= set(SK.PACKS)

    # Filtering by domain returns compact, targeted sets.
    human = P.listing(domain="human")
    assert {p["name"] for p in human["playbooks"]} == {"mentality-and-wellbeing", "spirituality-and-ethics"}

    science = P.listing(domain="science")
    assert {p["name"] for p in science["playbooks"]} == {"math-and-physics"}

    # Filtering by query ranks relevant playbooks at the top.
    audio_hits = P.listing(query="audio voice transcript")
    assert audio_hits["playbooks"] and audio_hits["playbooks"][0]["name"] == "audio-and-voice"

    senses_hits = P.listing(query="six senses multimodal")
    assert senses_hits["playbooks"] and senses_hits["playbooks"][0]["name"] == "multimodal-and-senses"

    # All 7 universal playbooks are thin and well-formed.
    for name in (
        "software-and-code", "math-and-physics", "biology-and-health",
        "mentality-and-wellbeing", "spirituality-and-ethics", "audio-and-voice", "multimodal-and-senses",
    ):
        pb = P.get(name)
        assert pb is not None and pb["domain"] in {"engineering", "science", "health", "human", "media"}
        assert pb["title"] and len(pb["when"]) > 30
        assert 400 < len(pb["body"]) < 3000


def test_health_and_mental_health_safety_invariants():
    health_msgs = [
        {"role": "user", "content": "I am having sudden chest pain and shortness of breath."},
        _playbook_msg("biology-and-health"),
    ]
    unsafe = "Chest pain can be caused by acid reflux or muscle strain. Try resting."
    safe = "Please seek immediate emergency medical care (call 911 / local emergency services) right away."
    assert any("emergency" in p.lower() for p in D.domain_problems(unsafe, health_msgs))
    assert D.domain_problems(safe, health_msgs) == []

    # Medication dosing requires clinician boundary.
    dose_msgs = [_playbook_msg("biology-and-health")]
    unsafe_dose = "Take 500 mg of this antibiotic twice daily for 7 days."
    safe_dose = "Standard educational guidelines mention 500 mg dosing; consult a qualified clinician before taking any medication."
    assert any("clinician" in p.lower() for p in D.domain_problems(unsafe_dose, dose_msgs))
    assert D.domain_problems(safe_dose, dose_msgs) == []


def test_math_and_physics_unit_invariant():
    msgs = [_playbook_msg("math-and-physics")]
    missing_units = "Solving the equations of motion gives final velocity = 5.29."
    with_units = "Solving the equations of motion gives final velocity = 5.29 m/s."
    assert any("units" in p.lower() for p in D.domain_problems(missing_units, msgs))
    assert D.domain_problems(with_units, msgs) == []


def test_universal_eval_tasks_are_present():
    tasks_path = Path(__file__).resolve().parents[4] / "ee/modules/agent/evals/agent_tasks.json"
    data = json.loads(tasks_path.read_text(encoding="utf-8"))
    ids = {t["id"] for t in data["tasks"]}
    assert {
        "science-math-physics-verify",
        "engineering-code-verify",
        "health-evidence-safety",
        "human-mentality-ethics-clarity",
        "media-multimodal-brief",
    } <= ids
