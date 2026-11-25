"""Shop orders and the shop's assistant (apps/shop_orders.py, apps/storefront.py): prices only from the catalogue,
orders become sales once, payments count once, and the assistant never sends a number the shop doesn't hold."""

import json
import uuid
from datetime import date

import pytest

from src.modules.apps import shop as SH
from src.modules.apps import shop_orders as O
from src.modules.apps import storefront as SF
from tests.modules.files.test_app_shop import APP, LLM, Store

APP.spec = {"entities": [{"name": n} for n in ("merchant", "products", "customers", "suppliers", "sales", "orders",
                                               "order_lines", "stock_in", "payments", "supplier_payments", "expenses")]}
APP.created_by = "owner-1"


class OrderStore(Store):
    async def list_records(self, app, entity, *, conditions=None, sort=None, limit=100, actor=None, **_):
        rows = [self._computed(entity, r) for r in self._all(entity)]
        for c in conditions or []:
            f, v = c["field"], c.get("value")
            rows = [r for r in rows if {"eq": lambda a: a == v, "in": lambda a: a in v, "gt": lambda a: (a or 0) > v,
                                         "gte": lambda a: str(a) >= str(v), "not_empty": lambda a: a not in (None, "")}[c["op"]](r.get(f))]
        return {"records": rows[:limit], "total": len(rows), "next_cursor": None}

    async def get_record(self, app, entity, record_id, actor=None):
        return self._computed(entity, self.rows[entity][record_id])


@pytest.fixture
def store(monkeypatch):
    s = OrderStore()
    for name in ("list_records", "write_record", "delete_records", "get_record"):
        monkeypatch.setattr(O.R, name, getattr(s, name))
    return s


async def _catalogue(store):
    coke = await store.write_record(APP, "products", {"name": "Coke", "price": 500, "unit_cost": 400, "available": True}, "u")
    await store.write_record(APP, "products", {"name": "Rice", "price": 4000, "available": True}, "u")
    await store.write_record(APP, "products", {"name": "Secret", "price": 100, "available": False}, "u")
    return coke


@pytest.mark.asyncio
async def test_prices_come_only_from_the_catalogue(store):
    await _catalogue(store)
    catalog = await O.catalogue(APP)
    assert [p["name"] for p in catalog] == ["Coke", "Rice"]  # not the unavailable one
    priced = O.price_lines(catalog, [{"product": "coke", "quantity": 2, "price": 1}, {"product": "Caviar", "quantity": 1},
                                     {"product": "Rice", "quantity": 0}])
    assert priced["lines"][0]["price"] == 500 and priced["total"] == 1000  # the customer's "price" is ignored
    assert any("Caviar" in p for p in priced["problems"])


@pytest.mark.asyncio
async def test_delivered_orders_become_sales_once_and_payments_count_once(store):
    await _catalogue(store)
    dara = await store.write_record(APP, "customers", {"name": "Dara"}, "u")
    priced = O.price_lines(await O.catalogue(APP), [{"product": "Coke", "quantity": 4}])
    order = await O.place(APP, customer_id=dara["id"], lines=priced["lines"], day=date.today().isoformat())
    assert order["number"].endswith("-1") and order["total"] == 2000
    await O.set_status(APP, order["id"], "Accepted")
    await O.set_status(APP, order["id"], "Delivered")
    await O.set_status(APP, order["id"], "Delivered")  # again: nothing more
    sales = store._all("sales")
    assert len(sales) == 1 and sales[0]["paid_by"] == "On credit" and sales[0]["cost_of_goods"] == 1600
    assert store._computed("customers", store.rows["customers"][dara["id"]])["owes"] == 2000
    await O.mark_paid(APP, order["id"], payment_ref="ABA-1")
    assert store._computed("customers", store.rows["customers"][dara["id"]])["owes"] == 0
    second = await O.place(APP, customer_id=dara["id"], lines=priced["lines"], day=date.today().isoformat())
    with pytest.raises(O.R.AppError, match="already recorded"):
        await O.mark_paid(APP, second["id"], payment_ref="ABA-1")


@pytest.mark.asyncio
async def test_the_assistant_drafts_from_the_catalogue_and_never_sends_a_made_up_number(store):
    await _catalogue(store)
    customer = await store.write_record(APP, "customers", {"name": "Vanna"}, "u")
    llm = LLM({"reply": "Sure! 3 Coke.", "action": "order", "lines": [{"product": "Coke", "quantity": 3}], "fulfilment": "Delivery"})
    out = await SF.turn(APP, customer, "3 coke please, deliver", llm=llm)
    assert out["draft"]["total"] == 1500 and out["draft"]["fulfilment"] == "Pickup"  # this shop doesn't deliver
    assert "Total: 1,500" in SF.draft_text(out["draft"], "KHR")
    llm = LLM({"reply": "Coke is 300 today, special price!", "action": None})
    out = await SF.turn(APP, customer, "cheaper?", llm=llm)
    assert out["reply"] == "Let me check that with the shop." and out["ask_owner"]
    # What the customer writes is in the user turn, never the system prompt.
    assert all("cheaper?" not in m["content"] for m in llm.seen[0] if m["role"] == "system")


@pytest.mark.asyncio
async def test_a_payment_screenshot_pays_the_matching_order(store):
    await _catalogue(store)
    customer = await store.write_record(APP, "customers", {"name": "Vanna"}, "u")
    priced = O.price_lines(await O.catalogue(APP), [{"product": "Rice", "quantity": 1}])
    order = await O.place(APP, customer_id=customer["id"], lines=priced["lines"], day=date.today().isoformat())
    slip = "ABA Bank\nTransfer successful\n-4,000 KHR\nTrx. ID: 001234567"
    got = await SF.match_payment(APP, customer["id"], slip, llm=LLM({"amount": 4000, "reference": "001234567"}))
    assert got["order"]["id"] == order["id"] and got["reference"] == "001234567"
    none = await SF.match_payment(APP, customer["id"], "-9,999 KHR", llm=LLM({"amount": 9999, "reference": None}))
    assert none is None


def test_never_promises_more_than_is_left():
    from src.modules.apps.shop_orders import price_lines

    menu = [{"id": "c", "name": "Coke", "price": 2, "in_stock": True, "left": 5}, {"id": "t", "name": "Tea", "price": 1, "in_stock": None, "left": None}]
    out = price_lines(menu, [{"product": "coke", "quantity": 3}, {"product": "Coke", "quantity": 3}, {"product": "Tea", "quantity": 50}])
    assert [(x["name"], x["quantity"]) for x in out["lines"]] == [("Coke", 3), ("Tea", 50)]
    assert out["problems"] == ["Only 2 Coke left."]
    assert price_lines(menu, [{"product": "Coke", "quantity": 5}])["total"] == 10
