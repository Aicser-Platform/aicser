"""A ranking cut at its LIMIT is read whole once: ties, the next row and the real total become facts."""

import asyncio

import pytest

from ee.modules.ai.utils import rank_context as rc
from ee.modules.ai.utils.narration_grounding import check_rank_claims

SQL = ('SELECT t1.name AS branch_name, COUNT(t2.loan_id) AS total_loans FROM "banking"."branches" AS t1 '
       'INNER JOIN "banking"."loans" AS t2 ON t1.branch_id = t2.branch_id GROUP BY t1.name '
       'ORDER BY total_loans DESC NULLS FIRST LIMIT 1')


def _branches(*counts):
    return [{"branch_name": f"Branch {i + 1}", "total_loans": c} for i, c in enumerate(counts)]


def test_cut_ranking_finds_the_order_column():
    cut = rc.cut_ranking(SQL, [{"branch_name": "Branch 3", "total_loans": 24}], "postgres")
    assert cut and cut.key == "total_loans" and cut.limit == 1 and cut.desc
    # by position and by expression, in other dialects
    assert rc.cut_ranking("SELECT TOP 2 a, COUNT(x) AS n FROM t GROUP BY a ORDER BY 2 DESC",
                          [{"a": "x", "n": 3}, {"a": "y", "n": 2}], "tsql").key == "n"
    assert rc.cut_ranking("SELECT a, SUM(v) AS s FROM t GROUP BY a ORDER BY SUM(v) DESC FETCH FIRST 1 ROWS ONLY",
                          [{"a": "x", "s": 9}], "oracle").key == "s"


def test_not_a_cut_ranking():
    rows = [{"branch_name": "Branch 3", "total_loans": 24}]
    assert rc.cut_ranking(SQL.replace("LIMIT 1", "LIMIT 5"), rows, "postgres") is None  # fewer rows: everything
    assert rc.cut_ranking(SQL.replace(" LIMIT 1", ""), rows, "postgres") is None
    assert rc.cut_ranking("SELECT name FROM t ORDER BY name LIMIT 1", [{"name": "a"}], "postgres") is None
    assert rc.cut_ranking(SQL + " OFFSET 2", rows, "postgres") is None


def test_every_row_equal_is_a_tie_with_no_leader():
    cut = rc.cut_ranking(SQL, [{"branch_name": "Branch 3", "total_loans": 24}], "postgres")
    ctx = rc.summarize(cut, [{"branch_name": "Branch 3", "total_loans": 24}], _branches(24, 24, 24, 24, 24),
                       additive=True)
    assert ctx["all_equal"] and ctx["tie_at_cut"] and ctx["tie_end"] == 5 and ctx["rows"] == 5
    facts = rc.facts(ctx)
    assert len(facts) == 1 and "tie" in facts[0] and "5" in facts[0] and "24" in facts[0]


def test_tie_for_first_next_row_and_real_share():
    cut = rc.cut_ranking(SQL, [{"branch_name": "Branch 1", "total_loans": 30}], "postgres")
    ctx = rc.summarize(cut, [{"branch_name": "Branch 1", "total_loans": 30}], _branches(30, 30, 20, 10, 10),
                       additive=True)
    assert ctx["tie_at_cut"] and ctx["tie_end"] == 2 and ctx["tied_first"] == 2 and not ctx["all_equal"]
    assert ctx["next"] == {"label": "Branch 3", "value": 20.0}
    assert ctx["total"] == 100 and ctx["shown_share_pct"] == 60.0
    text = " ".join(rc.facts(ctx))
    assert "tie for first" in text and "Branch 3" in text and "100" in text and "60.0%" in text


def test_clear_leader_gets_context_not_100_percent():
    cut = rc.cut_ranking(SQL, [{"branch_name": "Branch 1", "total_loans": 40}], "postgres")
    ctx = rc.summarize(cut, [{"branch_name": "Branch 1", "total_loans": 40}], _branches(40, 30, 20, 10),
                       additive=True)
    assert not ctx["tie_at_cut"] and ctx["shown_share_pct"] == 40.0 and ctx["rows"] == 4
    ctx = rc.summarize(cut, [{"branch_name": "Branch 1", "total_loans": 40}], _branches(40, 30), additive=False)
    assert "total" not in ctx  # an average or rate is never totalled


def test_widened_sql_keeps_dialect_and_ordering():
    cut = rc.cut_ranking(SQL, [{"branch_name": "Branch 3", "total_loans": 24}], "postgres")
    assert rc._with_limit(cut, 201).endswith("LIMIT 201")
    assert "LIMIT" not in rc._with_limit(cut, None) and "ORDER BY total_loans DESC" in rc._with_limit(cut, None)
    agg = rc._aggregate_sql(cut)
    assert "COUNT(*)" in agg and "SUM(" in agg and "ORDER BY" not in agg and "LIMIT" not in agg


def test_add_rank_context_shows_every_tied_row(monkeypatch):
    calls = []

    async def fake_run(state, sql, max_rows):
        calls.append(sql)
        return _branches(24, 24, 24, 24, 24)

    monkeypatch.setattr(rc, "_run", fake_run)
    state = {"sql_query": SQL, "query_result": [{"branch_name": "Branch 3", "total_loans": 24}],
             "data_source_type": "postgres", "data_source_db_type": "postgresql", "execution_metadata": {}}
    ctx = asyncio.run(rc.add_rank_context(state))
    assert ctx["widened"] and len(state["query_result"]) == 5
    assert "LIMIT" not in state["sql_query"]
    assert rc.context_facts(state) and "tie" in rc.context_facts(state)[0]
    asyncio.run(rc.add_rank_context(state))  # same query again: not read twice
    assert len(calls) == 1


def test_facts_drop_slice_totals_and_add_context():
    from ee.modules.ai.nodes.insight_synthesizer_node import _compute_data_facts

    rows = [{"branch_name": "Branch 3", "total_loans": 24}]
    facts = _compute_data_facts(rows, sql=SQL, context=["The full ranking has 5 branch_name values."])
    text = " | ".join(facts)
    assert "Total=" not in text and "100.0%" not in text and "full ranking has 5" in text


def test_tied_leader_claim_is_corrected():
    text, fixes = check_rank_claims("Branch 3 has the most loans this year.", _branches(24, 24, 24))
    assert text.startswith("Branch 3 is tied for the most") and fixes[0]["fixed"] == "tied"
    text, fixes = check_rank_claims("Branch 1 has the most loans.", _branches(30, 20, 10))
    assert not fixes


@pytest.mark.parametrize("flag", ["off", "0"])
def test_can_be_switched_off(monkeypatch, flag):
    monkeypatch.setenv("AISER_RANK_CONTEXT", flag)
    assert asyncio.run(rc.add_rank_context({"sql_query": SQL, "query_result": [{"a": 1}]})) is None


def _runner(monkeypatch, *answers):
    calls = []

    async def fake_run(state, sql, max_rows):
        calls.append(sql)
        return answers[len(calls) - 1]

    monkeypatch.setattr(rc, "_run", fake_run)
    return calls


def test_a_cut_trend_is_read_whole(monkeypatch):
    sql = "SELECT month, SUM(amount) AS total FROM sales GROUP BY month ORDER BY month LIMIT 12"
    shown = [{"month": f"2026-{m:02d}", "total": 100 + m} for m in range(1, 13)]
    full = [{"month": f"m{i}", "total": i} for i in range(30)]
    _runner(monkeypatch, full)
    state = {"sql_query": sql, "query_result": shown, "execution_metadata": {}}
    ctx = asyncio.run(rc.add_rank_context(state))
    assert ctx["kind"] == "whole" and ctx["completed"] and len(state["query_result"]) == 30
    assert "LIMIT" not in state["sql_query"] and rc.gap_instruction(ctx) is None


def test_a_distribution_too_long_keeps_its_rows_with_whole_figures(monkeypatch):
    sql = "SELECT customer, SUM(amount) AS spend FROM sales GROUP BY customer ORDER BY spend DESC LIMIT 2"
    shown = [{"customer": "A", "spend": 50}, {"customer": "B", "spend": 30}]
    big = [{"customer": str(i), "spend": 1} for i in range(rc.WHOLE_MAX + 1)]
    calls = _runner(monkeypatch, big, [{"n": 9000, "total": 400, "avg": 0.04, "lo": 0, "hi": 50}])
    state = {"sql_query": sql, "query_result": shown, "execution_metadata": {}}
    ctx = asyncio.run(rc.add_rank_context(state))
    assert ctx["too_large"] and ctx["rows"] == 9000 and ctx["shown_share_pct"] == 20.0
    assert state["query_result"] == shown and state["sql_query"] == sql
    assert "COUNT(*)" in calls[1]
    text = " ".join(rc.context_facts(state))
    assert "9000 rows" in text and "first 2" in text and "20.0%" in text
    assert "buckets" in rc.gap_instruction(ctx)


def test_a_named_count_keeps_its_cut_and_is_explained(monkeypatch):
    sql = "SELECT region, SUM(amount) AS total FROM sales GROUP BY region ORDER BY total DESC LIMIT 3"
    shown = [{"region": "N", "total": 90}, {"region": "S", "total": 80}, {"region": "E", "total": 70}]
    _runner(monkeypatch, shown + [{"region": "W", "total": 60}])
    state = {"sql_query": sql, "query_result": shown, "execution_metadata": {"asked_top_n": 3}}
    ctx = asyncio.run(rc.add_rank_context(state))
    assert ctx.get("kind") != "whole" and state["sql_query"] == sql and len(state["query_result"]) == 3
    assert ctx["next"]["label"] == "W" and ctx["shown_share_pct"] == 80.0


def test_a_plain_row_list_keeps_its_length(monkeypatch):
    calls = _runner(monkeypatch)
    state = {"sql_query": "SELECT * FROM orders ORDER BY created_at DESC LIMIT 2",
             "query_result": [{"id": "a", "created_at": "x"}, {"id": "b", "created_at": "y"}], "execution_metadata": {}}
    assert asyncio.run(rc.add_rank_context(state)) is None and not calls


def test_no_business_words_in_the_module():
    import inspect

    src = inspect.getsource(rc).lower()
    for word in ("branch", "loan", "bank", "customer", "revenue", "sales"):
        assert word not in src
