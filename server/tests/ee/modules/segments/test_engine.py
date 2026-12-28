"""Segment maths: RFM groups, lifecycle windows that follow each business's rhythm, value tiers where revenue
concentrates, first-match rules, rules read back from groups, and who moved."""
import numpy as np
import pandas as pd

from ee.modules.segments import engine as E
from ee.modules.segments.service import recognise


def _orders(rows):
    return E.prepare_aggregates([{"key": k, "first_at": f, "last_at": l, "orders": o, "money": m} for k, f, l, o, m in rows],
                                as_of=pd.Timestamp("2026-12-01"))


def test_rfm_puts_recent_frequent_big_spenders_in_champions_and_gone_ones_in_lost():
    rows = [(f"c{i}", "2025-01-01", f"2026-11-{25 + i % 5:02d}", 20 + i, 2000 + i) for i in range(10)]
    rows += [(f"o{i}", "2024-01-01", "2025-01-15", 1, 20) for i in range(10)]
    rows += [(f"m{i}", "2025-06-01", "2026-08-01", 5, 300) for i in range(10)]
    members, facts = E.rfm(_orders(rows))
    seg = dict(zip(members["key"], members["segment"]))
    assert seg["c5"] == "champions"
    assert seg["o3"] == "lost"
    assert facts["uses_money"] is True
    assert set(members["segment"]) <= {s["key"] for s in E.RFM_SEGMENTS}


def test_rfm_grid_covers_every_score():
    keys = {s["key"] for s in E.RFM_SEGMENTS}
    for r in range(1, 6):
        for f in range(1, 6):
            for m in range(1, 6):
                assert E.rfm_segment(r, f, m) in keys


def test_lifecycle_windows_follow_the_business_rhythm():
    # A café: customers back every ~3 days. A customer silent for 20 days has churned there...
    cafe = [(f"c{i}", "2026-09-01", "2026-11-30", 30, 90) for i in range(20)] + [("quiet", "2026-09-01", "2026-11-11", 25, 80)]
    members, facts = E.lifecycle(_orders(cafe))
    assert facts["rhythm_days"] < 5
    assert dict(zip(members["key"], members["segment"]))["quiet"] == "churned"
    # ...while at a furniture shop (back every ~200 days) 20 days of silence is still active.
    shop = [(f"s{i}", "2024-01-01", "2025-12-01", 4, 4000) for i in range(20)] + [("quiet", "2024-01-01", "2026-11-11", 4, 4000)]
    members, facts = E.lifecycle(_orders(shop))
    assert facts["rhythm_days"] > 100
    assert dict(zip(members["key"], members["segment"]))["quiet"] == "active"


def test_value_tiers_split_where_revenue_concentrates():
    keys = [f"k{i}" for i in range(10)]
    amounts = [5000, 3000] + [100] * 8  # two customers bring most of the money
    members, facts = E.value_tiers(keys, amounts)
    seg = dict(zip(members["key"], members["segment"]))
    assert seg["k0"] == "top" and seg["k9"] == "low"
    assert facts["top_customer_share"] <= 0.2


def test_rules_first_match_wins_and_the_rest_are_other():
    df = pd.DataFrame({"id": ["a", "b", "c", "d"], "plan": ["Pro", "Free", "Pro", "Team"], "seats": [50, 1, 3, 12]})
    segs = [{"key": "big", "conditions": [{"column": "seats", "op": "gte", "value": 10}], "match": "all"},
            {"key": "pro", "conditions": [{"column": "plan", "op": "eq", "value": "pro"}], "match": "all"}]
    out = dict(zip(*E.apply_rules(df, "id", segs)[["key", "segment"]].values.T))
    assert out == {"a": "big", "b": "other", "c": "pro", "d": "big"}


def test_rules_read_back_from_groups_reproduce_them():
    rng = np.random.default_rng(1)
    df = pd.DataFrame({"spend": np.r_[rng.normal(100, 5, 60), rng.normal(900, 20, 60)], "visits": rng.integers(1, 5, 120)})
    labels = ["g1"] * 60 + ["g2"] * 60
    rules = E.rules_from_groups(df, labels, ["spend", "visits"])
    assert rules and rules[0]["agreement"] > 0.95
    assert {r["name"] for r in rules} == {"g1", "g2"}
    assert any(c["column"] == "spend" for r in rules for c in r["conditions"])


def test_moves_count_who_changed_came_and_went():
    out = E.moves({"a": "x", "b": "x", "c": "y"}, {"a": "y", "b": "x", "d": "x"})
    as_set = {(m["from"], m["to"], m["members"]) for m in out}
    assert as_set == {("x", "y", 1), (None, "x", 1), ("y", None, 1)}


def test_recognise_tells_orders_from_a_customer_list():
    orders = [{"order_id": i, "customer_id": f"c{i % 40}", "order_date": f"2026-0{1 + i % 9}-1{i % 9}", "total": 10 + i % 50}
              for i in range(400)]
    cols = [{"name": "order_id", "type": "integer"}, {"name": "customer_id", "type": "text"},
            {"name": "order_date", "type": "date"}, {"name": "total", "type": "numeric"}]
    r = recognise(cols, orders)
    assert (r["shape"], r["key"], r["date"], r["money"]) == ("orders", "customer_id", "order_date", "total")
    assert r["methods"][:3] == ["rfm", "lifecycle", "value"]
    people = [{"id": i, "email": f"p{i}@x.io", "plan": ["Free", "Pro"][i % 2], "seats": i % 7} for i in range(200)]
    r = recognise([{"name": "id", "type": "integer"}, {"name": "email", "type": "text"}, {"name": "plan", "type": "text"},
                   {"name": "seats", "type": "integer"}], people)
    assert r["shape"] == "customers" and r["key"] in ("id", "email") and "rules" in r["methods"]


def test_members_without_a_readable_date_are_counted_not_dropped_silently():
    from src.modules.segments import engine as EN

    rows = [{"key": "a", "first_at": "2026-01-01", "last_at": "2026-02-01", "orders": 1, "money": 10},
            {"key": "b", "first_at": "N/A", "last_at": "N/A", "orders": 1, "money": 5},
            {"key": "c", "first_at": None, "last_at": None, "orders": 1, "money": 5}]
    agg = EN.prepare_aggregates(rows)
    assert list(agg.frame["key"]) == ["a"] and agg.left_out == 2


def test_recipe_rows_keep_members_with_bad_dates_for_the_count():
    import pandas as pd

    from src.modules.segments import engine as EN
    from src.modules.segments.service import recipe_aggregates

    df = pd.DataFrame({"id": ["a", "b"], "at": ["2026-01-01", "not a date"], "amt": [1, 2]})
    assert EN.prepare_aggregates(recipe_aggregates(df, "id", "at", "amt")).left_out == 1
