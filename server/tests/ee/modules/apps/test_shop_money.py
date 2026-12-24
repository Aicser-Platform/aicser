"""A shop has one book currency. A second currency is a way to pay, never a second total."""

import os

os.environ.setdefault("AISER_EDITION", "enterprise")

from src.modules.apps import shop_money as money
from src.modules.apps.marketplace import empty_reason, sort_items
from src.modules.apps.spec import TEMPLATES, parse


def test_the_same_currency_is_not_converted():
    got = money.present(20000, "KHR", "KHR", None)
    assert got == {"book_amount": 20000.0, "pay_amount": 20000.0, "book_currency": "KHR", "pay_currency": "KHR", "fx_rate": 1.0}


def test_riel_has_no_cents_and_dollars_do():
    assert money.round_money(20000.6, "KHR") == 20001
    assert money.round_money(4.878, "USD") == 4.88


def test_a_shelf_price_in_the_other_currency_is_what_the_buyer_pays():
    # 1 USD = 4100 KHR. The sticker says 5 dollars; the books record 20,500 riel, not a blended total.
    got = money.present(20000, "KHR", "USD", 4100, alt_amount=5)
    assert got["pay_amount"] == 5.0 and got["pay_currency"] == "USD"
    assert got["book_amount"] == 20500 and got["book_currency"] == "KHR"
    assert got["fx_rate"] == 4100


def test_without_a_rate_the_other_currency_cannot_be_used():
    assert money.present(20000, "KHR", "USD", None) is None


def test_two_currencies_stay_two_rows():
    rows = money.by_currency([{"currency": "KHR", "total": 30000}, {"currency": "USD", "total": 5}, {"currency": "KHR", "total": 1000}])
    assert rows == [{"currency": "KHR", "total": 31000}, {"currency": "USD", "total": 5.0}]


def test_an_empty_market_is_not_a_search_miss():
    assert empty_reason(0, 0, "products") == "no_listings"
    assert empty_reason(2, 0, "products") == "no_match"
    assert empty_reason(2, 0, "") == "no_products"
    assert empty_reason(2, 4, "coke") is None


def test_price_sort_does_not_rank_riel_against_dollars():
    items = [{"name": "Water", "price": 4000, "currency": "KHR", "in_stock": True},
             {"name": "Coke", "price": 2, "currency": "USD", "in_stock": True}]
    sort_items(items, "", "price_asc")
    assert [i["currency"] for i in items] == ["KHR", "USD"]
    assert items[0]["price"] == 4000


def test_the_shop_template_keeps_one_book_and_names_the_market():
    spec = parse(dict(TEMPLATES["shop"]))
    channels = next(f.choices for f in spec.entity("orders").fields if f.name == "channel")
    assert "Marketplace" in channels and "Web" in channels
    merchant = {f.name for f in spec.entity("merchant").fields}
    assert {"currency", "second_currency", "fx_rate"} <= merchant
    assert "alt_price" in {f.name for f in spec.entity("products").fields}
    assert "presentment_currency" in {f.name for f in spec.entity("orders").fields}
    assert "taken_amount" in {f.name for f in spec.entity("sales").fields}
