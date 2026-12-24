"""The morning brief is at most three gaps, each with a number, a period and a book."""

import os
from datetime import date

os.environ.setdefault("AISER_EDITION", "enterprise")

from src.modules.company.today import pick

TODAY = date(2026, 12, 14)


def _goal(**over):
    row = {"title": "Weekly sales", "status": "on_track", "due": "2026-12-31", "department": "Store",
           "metric": {"metric": "sales", "op": "gte", "target": 100},
           "measured": {"value": 40, "ok": False}}
    row.update(over)
    return row


def test_a_missed_number_is_a_gap_and_a_wish_is_not():
    gaps = pick([
        _goal(),
        _goal(title="Someday", metric=None, measured=None, status="not_started"),
        _goal(title="On it", measured={"value": 120, "ok": True}, status="on_track"),
    ], None, today=TODAY)
    assert len(gaps) == 1
    assert gaps[0]["why"] == "below_target" and gaps[0]["value"] == 40 and gaps[0]["target"] == 100
    assert gaps[0]["period"] == "2026-12-31" and gaps[0]["book"] == "sales"


def test_a_shop_does_not_put_its_books_on_the_company_brief():
    shop = {
        "currency": "KHR",
        "you_owe": {"total": 30000, "suppliers": [{"name": "Sok"}]},
        "owed_to_you": {"total": 5000, "people": [{"name": "Dara"}]},
        "low_stock": [{"name": "Coke"}, {"name": "Water"}],
        "last_7_days": {"count": 4, "sales": 80000, "share_known": 0.2},
    }
    gaps = pick([_goal(), _goal(title="Second", measured={"value": 1, "ok": False})], shop, today=TODAY)
    assert [g["why"] for g in gaps] == ["below_target", "below_target"]
    assert all(g["book"] != "Shop" for g in gaps)


def test_an_on_track_goal_with_a_number_is_not_a_gap():
    assert pick([_goal(measured={"value": 100, "ok": True})], {"currency": "USD", "you_owe": {"total": 0}}, today=TODAY) == []


def test_a_goal_with_no_readable_number_is_left_out_even_when_off_track():
    assert pick([_goal(status="off_track", measured={"value": None, "ok": None, "error": "no access"})], None, today=TODAY) == []
