"""Tests for rules-based narration grounding (T1/T2/T0 + soft correct)."""

from ee.modules.ai.utils.narration_grounding import (
    aggregate_verification_tier,
    check_text_grounded,
    expand_derived_numbers,
    extract_numbers_from_data,
    extract_numbers_from_text,
    ground_insight_fields,
    ground_text_blob,
    soft_correct_text,
    verification_tier,
)
from ee.modules.ai.nodes.mode_query_planner_node import _apply_query_budgets


def test_check_grounded_exact_and_near():
    valid = extract_numbers_from_data([{"revenue": 1000.0, "prior": 920.0}], [])
    ok, ungrounded, _, total = check_text_grounded("Revenue is 1000", valid)
    assert ok and total >= 1 and not ungrounded


def test_compact_km_forms_match_facts():
    valid = extract_numbers_from_data([{"revenue": 5000.0}], ["Total revenue is 5.00K"])
    # Prose after ground_prose_pack often cites 5.00K
    tokens = extract_numbers_from_text("Revenue landed at 5.00K this period.")
    assert any(abs(float(t.replace(",", "")) - 5000) < 1 for t in tokens if t.replace(",", "").replace(".", "", 1).isdigit() or "e" in t.lower())
    ok, _, _, _ = check_text_grounded("Revenue landed at 5.00K this period.", valid)
    assert ok


def test_soft_correct_rounding_within_band():
    valid = {"9.0", "9", "9.00", "100"}
    text, corrections, remaining = soft_correct_text(
        "Growth was about 9.3 this quarter",
        valid,
        rel_tol=0.05,
    )
    assert corrections
    assert "9" in text or "9.0" in text


def test_soft_correct_does_not_invent_far_mismatch():
    valid = {"9.0", "9"}
    text, corrections, remaining = soft_correct_text("Revenue grew 12%", valid, rel_tol=0.05)
    assert "12" in text
    assert remaining


def test_insight_audit_labels_an_unconfirmed_number_without_changing_it():
    """Finalizer never rewrites a number (generation already ran ground_prose_pack); it only labels it."""
    valid = {"100", "100.0"}
    out = ground_insight_fields(
        {"title": "Spike", "what": "Metric jumped to 250 overnight", "confidence": 0.9},
        valid,
    )
    assert out["what"] == "Metric jumped to 250 (estimate) overnight"
    assert out["verification_tier"] == "T0"
    assert out["data_grounded"] is False


def test_verification_tiers():
    assert verification_tier(has_numeric_claims=False, is_grounded=True) == "T2"
    assert verification_tier(has_numeric_claims=True, is_grounded=True, corrections_applied=0) == "T1"
    assert verification_tier(has_numeric_claims=True, is_grounded=True, corrections_applied=1) == "T2"
    assert verification_tier(has_numeric_claims=True, is_grounded=False) == "T0"
    assert aggregate_verification_tier(["T1", "T2", "T0"]) == "T0"


def test_ground_text_blob_t1_when_match():
    valid = {"42", "42.0"}
    blob = ground_text_blob("We saw 42 units sold.", valid)
    assert blob["data_grounded"] is True
    assert blob["verification_tier"] == "T1"


def test_expand_derived_is_linear_not_quadratic():
    nums = {str(float(i)) for i in range(50)}
    derived = expand_derived_numbers(nums, max_values=24)
    # Should be small; old O(n²) path produced thousands of strings
    assert len(derived) < 200


def test_apply_query_budgets_trims_optional_first():
    plan = {
        "queries": [
            {"id": "r1", "required": True},
            {"id": "r2", "required": True},
            {"id": "o1", "required": False},
            {"id": "o2", "required": False},
            {"id": "o3", "required": False},
        ],
        "budgets": {"max_queries": 3},
        "notes": [],
    }
    out = _apply_query_budgets(plan, {"execution_metadata": {}})
    assert len(out["queries"]) == 3
    ids = [q["id"] for q in out["queries"]]
    assert "r1" in ids and "r2" in ids
    assert sum(1 for i in ids if i.startswith("o")) == 1


def test_complement_share_and_policy_durations_not_flagged_and_unit_kept():
    valid = {"5.8", "5.80"}
    blob = ground_text_blob(
        "Performing share is 94.2% vs 5.8% NPL. Use 30 days, 30–90 days, and 90+ days buckets; target 11% rate.",
        valid,
        soft_correct=False,
    )
    assert "94.2 (estimate)" not in blob["text"]
    assert "30 (estimate)" not in blob["text"]
    assert "90 (estimate)" not in blob["text"]
    assert "11% (estimate)" in blob["text"]
    assert "11 (estimate)%" not in blob["text"]


def test_numbers_from_every_query_of_the_answer_count_as_real():
    from decimal import Decimal

    from ee.modules.ai.utils.narration_grounding import extract_numbers_from_analytics_and_chart

    state = {"analysis_datasets": {"base": {"data": [{"n": 4200}]},
                                   "step_1": {"data": [{"province": "Phnom Penh", "amount": Decimal("8712345.50")}]}}}
    nums = extract_numbers_from_analytics_and_chart(state)
    assert "4200" in nums and any(n.startswith("8712345") for n in nums)


def test_a_wrong_largest_or_smallest_claim_is_corrected():
    from ee.modules.ai.utils.narration_grounding import check_rank_claims

    rows = [{"province": "Phnom Penh", "amount": 8.7e6}, {"province": "Siem Reap", "amount": 2.1e6},
            {"province": "Kandal", "amount": 0.4e6}]
    text, fixes = check_rank_claims("Siem Reap has the highest amount, and Phnom Penh has the lowest.", rows)
    assert text == "Phnom Penh has the highest amount, and Kandal has the lowest."
    assert [f["fixed"] for f in fixes] == ["Phnom Penh", "Kandal"]
    assert check_rank_claims("Phnom Penh has the highest amount.", rows)[1] == []
    assert check_rank_claims("Battambang has the highest amount.", rows)[1] == []  # not a row: left alone
    two = [{"p": "A", "loans": 10, "amount": 1.0}, {"p": "B", "loans": 5, "amount": 9.0}]
    assert check_rank_claims("B has the highest value.", two)[1] == []  # B is highest on one measure
