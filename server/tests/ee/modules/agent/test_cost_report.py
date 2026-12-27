"""Cost per task: grouped by what the organization made (assistants, skills) or how the task started; one result's
real cost counts the failures along the way."""

from src.modules.agent import cost_report as R


def _run(status, credits, **kw):
    return {"status": status, "credits": credits, "trigger": kw.get("trigger", "chat"), "agent": kw.get("agent"),
            "skill": kw.get("skill"), "tokens_in": kw.get("tin", 1000), "tokens_cached": kw.get("cached", 0),
            "turns": kw.get("turns", 4), "strong_turns": kw.get("strong", 0), "rating": kw.get("rating")}


def test_work_is_grouped_by_what_the_organization_made():
    rows = [_run("completed", 2, agent="Finance"), _run("completed", 4, skill="Weekly report"), _run("completed", 1)]
    kinds = {(g["kind"], g["name"]) for g in R.summarize(rows)}
    assert kinds == {("assistant", "Finance"), ("skill", "Weekly report"), ("trigger", "chat")}


def test_one_result_costs_its_failures_too():
    rows = [_run("completed", 2, agent="A", rating="up", cached=500, strong=1),
            _run("failed", 3, agent="A", rating="down"), _run("completed", 1, agent="A"), _run("cancelled", 2, agent="A")]
    g = R.summarize(rows)[0]
    assert g["tasks"] == 4 and g["finished_share"] == 0.5 and g["credits_total"] == 8
    assert g["credits_per_finished"] == 4 and g["credits_lost"] == 5  # 8 credits for 2 results
    assert g["helpful_share"] == 0.5 and g["cache_share"] == round(500 / 4000, 3) and g["strong_share"] == round(1 / 16, 3)
    assert g["credits_median"] == 2.0 and g["credits_p90"] == 3.0


def test_nothing_finished_has_no_cost_per_result_and_most_costly_comes_first():
    groups = R.summarize([_run("failed", 1, agent="A"), _run("completed", 9, agent="B")])
    assert [g["name"] for g in groups] == ["B", "A"] and groups[1]["credits_per_finished"] is None
