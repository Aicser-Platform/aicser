"""Point-in-time joins: training features may only use what was known on each row's own date."""

import duckdb
import pytest

from src.modules.prep.engine.steps import CompileContext, parse_step


@pytest.fixture
def db():
    con = duckdb.connect()
    con.execute("CREATE TABLE src AS SELECT * FROM (VALUES "
                "(1, DATE '2026-01-10', 100), (1, DATE '2026-03-05', 120), (2, DATE '2026-02-01', 80), "
                "(3, DATE '2026-02-01', 50)) t(customer_id, order_date, amount)")
    # Customer 1 became Gold on 1 March; customer 2 only becomes Silver after its order.
    con.execute("CREATE TABLE tiers AS SELECT * FROM (VALUES "
                "(1, DATE '2026-01-01', 'Bronze'), (1, DATE '2026-03-01', 'Gold'), (2, DATE '2026-02-15', 'Silver')) "
                "t(cust, valid_from, tier)")
    return con


def _run(con, step):
    sql = parse_step(step).to_cte("src", CompileContext(index=1))
    return sorted(con.execute(sql).fetchall())


def test_each_row_gets_the_value_known_on_its_own_date(db):
    rows = _run(db, {"join": {"asset": "tiers", "how": "left", "on": {"customer_id": "cust"},
                              "as_of": {"order_date": "valid_from"}}})
    by_order = {(r[0], str(r[1])): r[3] for r in rows}
    assert by_order[(1, "2026-01-10")] == "Bronze"  # before Gold: not the later value
    assert by_order[(1, "2026-03-05")] == "Gold"
    assert by_order[(2, "2026-02-01")] is None      # Silver came after this order: never leaks back
    assert by_order[(3, "2026-02-01")] is None      # no tier at all, row kept (left)
    assert len(rows[0]) == 4  # the other side's key and date column are not repeated


def test_inner_keeps_only_rows_with_a_value_known_then(db):
    rows = _run(db, {"join": {"asset": "tiers", "how": "inner", "on": {"customer_id": "cust"},
                              "as_of": {"order_date": "valid_from"}}})
    assert [(r[0], r[3]) for r in rows] == [(1, "Bronze"), (1, "Gold")]


@pytest.mark.parametrize("bad, message", [
    ({"how": "full"}, "inner or left"),
    ({"match": "similar"}, "matches keys exactly"),
    ({"as_of": {"a": "b", "c": "d"}}, "exactly one date column"),
])
def test_point_in_time_joins_refuse_what_they_cannot_do(bad, message):
    step = {"asset": "tiers", "how": "left", "on": {"customer_id": "cust"}, "as_of": {"order_date": "valid_from"}}
    with pytest.raises(Exception, match=message):
        parse_step({"join": {**step, **bad}})
