"""Assignments: what an assistant is told, how results are judged per department, and measured change."""

from src.modules.company import assignments as W
from src.modules.organizations import company_context as CC


def _row(**kw):
    base = {"id": "w1", "department_id": "d1", "status": "done", "assignee_agent_id": "a1", "credits": 10.0, "history": [],
            "expected": None, "measured": None, "title": "Win back lapsed customers"}
    return {**base, **kw}


def test_what_an_assistant_is_told_includes_what_finished_means_and_a_redo_note():
    item = {"title": "Win back lapsed customers", "brief": "Draft the email.", "done_when": "A draft for 3 segments",
            "result": {"answer": "Draft v1"}}
    first = W.instructions(item)
    assert "It is finished when: A draft for 3 segments" in first and "wasn't accepted" not in first
    again = W.instructions(item, "Shorter subject lines")
    assert "Shorter subject lines" in again and "Draft v1" in again


def test_results_per_department():
    rows = [
        _row(),
        _row(id="w2", credits=30.0, history=[{"what": "redo"}]),
        _row(id="w3", status="declined", credits=20.0),
        _row(id="w4", status="doing", credits=5.0),
        _row(id="w5", assignee_agent_id=None, assignee_user_id="u1", credits=0.0),
        _row(id="w6", department_id="d-unknown"),
    ]
    [d] = W.by_department(rows, {"d1": 70.0}, {"d1": "Marketing"})
    assert (d["assigned"], d["accepted"], d["in_progress"]) == (5, 3, 1)
    assert d["redo_rate"] == round(1 / 3, 3)
    # Failed and declined work cost something too: every assistant credit over the results accepted from assistants.
    assert d["credits_per_accepted"] == round(65 / 2, 1) and d["credits"] == 70.0


def test_measured_change_is_a_change_not_a_claim():
    m = W.measure({"baseline": 120.0}, {"value": 150.0, "ok": True})
    assert m["change"] == 30.0 and m["met"] is True
    assert W.measure({"baseline": None}, {"value": 150.0, "ok": None})["change"] is None


def test_direction_fields_are_kept_and_never_public():
    out = CC.clean({"strategy": " Grow  repeat customers ", "constraints": [{"title": "No discounts over 20%", "why": "margin"}, {"title": ""}],
                    "risks": [{"title": "Supplier delay", "level": "high", "response": "Second supplier"}],
                    "budgets": [{"department_id": "0f8fad5b-d9cb-469f-a165-70867728950e", "credits": "500"}]})
    assert out["strategy"] == "Grow repeat customers"
    assert out["constraints"] == [{"title": "No discounts over 20%", "why": "margin"}]
    assert out["risks"][0]["level"] == "high" and out["budgets"][0]["credits"] == 500.0
    assert {"strategy", "constraints", "risks"} <= set(CC.NEVER_PUBLIC)
    profile = {"name": "Shop", "context": {**out, "sharing": CC.DEFAULT_SHARING}, "company": {}}
    internal, public = CC.render(profile), CC.render(profile, "public")
    assert "No discounts over 20%" in internal and "Strategy: Grow repeat customers" in internal
    assert "discounts" not in public and "Strategy" not in public


def test_a_risk_level_is_checked():
    import pytest

    with pytest.raises(CC.ContextError):
        CC.clean({"risks": [{"title": "x", "level": "huge"}]})
