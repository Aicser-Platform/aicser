"""Organization evals: the grader works from the expected rows alone, whatever the business."""

from ee.modules.ai.evals.org_evals import correctness, grade, scorecard


def _answer(rows, text="", **meta):
    return {"query_result": rows, "executive_summary": text, "execution_metadata": meta}


def test_single_value_found_in_rows_or_text():
    assert correctness([{"total": 1250000.0}], [{"sum": 1250000}], "")["correct"]
    assert correctness([{"total": 1250000.0}], [], "The total is 1,250,000.")["correct"]
    assert correctness([{"total": 1250000.0}], [{"sum": 1251000}], "")["correct"]  # within 0.5%
    assert not correctness([{"total": 1250000.0}], [{"sum": 1400000}], "")["correct"]


def test_table_matches_labels_with_their_numbers():
    expected = [{"region": "North", "n": 10}, {"region": "South", "n": 20}, {"region": "East", "n": 5}]
    same = [{"Region": "north", "count": 10}, {"Region": "South", "count": 20}, {"Region": "East", "count": 5}]
    assert correctness(expected, same, "")["correct"]
    swapped = [{"r": "North", "c": 20}, {"r": "South", "c": 10}, {"r": "East", "c": 5}]
    c = correctness(expected, swapped, "")
    assert not c["correct"] and c["matched"] < 0.5


def test_empty_expectation():
    assert correctness([], [], "")["correct"]
    assert not correctness([], [{"n": 1}], "")["correct"]


def test_wrong_kept_apart_from_no_answer():
    g = grade([{"t": 100}], _answer([{"t": 90}], "Total 90"), seconds=2, usage={})
    assert g["outcome"] == "wrong"
    g = grade([{"t": 100}], {"error": "no data"}, seconds=2, usage={})
    assert g["outcome"] == "no_answer"
    g = grade(None, _answer([{"t": 100}]), seconds=1, usage={})
    assert g["outcome"] == "no_expected"


def test_grade_reads_checks_lineage_cost():
    a = _answer([{"t": 100}], "Total was 100.", answer_basis="Based on sales", cross_check={"result": "agree"},
                metric_provenance={"source": "semantic_layer"})
    g = grade([{"t": 100}], a, seconds=3.2, usage={"total_tokens": 1200, "cost_usd_total": 0.004})
    assert g["correct"] and g["lineage"] and g["semantic"] and g["cross_check"] == "agree"
    assert g["tokens"] == 1200 and g["cost_usd"] == 0.004 and g["grounded"] is True


def test_ungrounded_narration_flagged():
    g = grade([{"t": 100}], _answer([{"t": 100}], "Total was 100, up 37% on 4,812 last year."), seconds=1, usage={})
    assert g["grounded"] is False


def test_scorecard_by_source_and_regressions():
    results = [
        {"source": "approved_answer", "correct": True, "outcome": "correct", "seconds": 2, "tokens": 1000,
         "cost_usd": 0.01, "grounded": True, "lineage": True},
        {"source": "certified_metric", "correct": False, "outcome": "wrong", "seconds": 4, "tokens": 3000,
         "cost_usd": 0.03, "grounded": False, "lineage": True},
    ]
    r = scorecard(results)
    assert r["accuracy"] == 0.5 and r["wrong_rate"] == 0.5 and r["grounded_rate"] == 0.5
    assert r["by_source"]["approved_answer"]["accuracy"] == 1.0
    assert r["avg_cost_usd"] == 0.02 and r["total_cost_usd"] == 0.04
    r2 = scorecard(results, {"accuracy": 0.9, "avg_cost_usd": 0.01, "wrong_rate": 0.5})
    assert set(r2["regressions"]) == {"accuracy", "avg_cost_usd"}
    assert scorecard(results, {"accuracy": 0.52, "avg_cost_usd": 0.019})["regressions"] == {}


def test_run_job_is_registered_with_the_worker():
    import pytest

    pytest.importorskip("arq")
    from src.shared.jobs import tasks, worker

    assert "run_org_answer_eval" in worker._FUNCTIONS_BY_NAME
    assert tasks.run_org_answer_eval in worker._JOB_FUNCTIONS


def test_router_has_org_eval_routes():
    from ee.modules.ai.evals.router import router

    paths = {(r.path, tuple(sorted(r.methods))) for r in router.routes}
    for p in ("/org/cases", "/org/harvest", "/org/run", "/org/runs", "/org/cases/{case_id}"):
        assert any(path == p for path, _ in paths)
