"""The shop's customer desk (apps/shop_desk.py) and order status for customers (apps/storefront.py)."""

import pytest

from src.modules.apps import shop_desk as D
from src.modules.apps import storefront as SF
from src.modules.apps import shop_orders as O
from tests.modules.files.test_app_shop import APP, LLM
from tests.modules.files.test_shop_orders import OrderStore


@pytest.fixture
def store(monkeypatch):
    s = OrderStore()
    for name in ("list_records", "write_record", "delete_records", "get_record"):
        monkeypatch.setattr(O.R, name, getattr(s, name))

    async def none(*_a, **_k):
        return []

    monkeypatch.setattr(D, "known_answers", none)
    return s


async def _order(store, status="New", qty=2):
    coke = next((p for p in store._all("products")), None) or await store.write_record(
        APP, "products", {"name": "Coke", "price": 500, "available": True}, "u")
    dara = next((c for c in store._all("customers")), None) or await store.write_record(APP, "customers", {"name": "Dara"}, "u")
    order = await O.place(APP, customer_id=dara["id"], day="2026-12-11",
                          lines=[{"product_id": coke["id"], "name": "Coke", "quantity": qty, "price": 500, "amount": qty * 500}])
    for s in {"New": [], "Accepted": ["Accepted"], "Delivered": ["Accepted", "Delivered"]}[status]:
        await O.set_status(APP, order["id"], s)
    return dara, order


@pytest.mark.asyncio
async def test_a_customer_hears_about_finished_orders_too(store):
    dara, order = await _order(store, "Delivered")
    mine = await SF.customer_orders(APP, dara["id"])
    said = SF.orders_text(mine, "KHR")
    assert order["number"] in said and "done" in said and "2 × Coke" in said and "1,000 KHR" in said
    llm = LLM({"reply": f"Order {order['number']} is done.", "action": None})
    out = await SF.turn(APP, dara, "where is my order?", llm=llm)
    assert out["reply"] == f"Order {order['number']} is done." and not out["ask_owner"]


@pytest.mark.asyncio
async def test_someone_elses_order_number_is_never_confirmed(store):
    dara, _ = await _order(store)
    llm = LLM({"reply": "Order 991231-42 is ready!", "action": None})
    out = await SF.turn(APP, dara, "and order 991231-42?", llm=llm)
    assert out["ask_owner"] and "991231" not in out["reply"]


@pytest.mark.asyncio
async def test_a_model_that_is_down_hands_the_customer_to_a_person(store):
    dara, _ = await _order(store)

    class Down:
        async def generate_completion(self, **_):
            raise RuntimeError("no credit")

    out = await SF.turn(APP, dara, "hello", llm=Down())
    assert out["ask_owner"] and out["reply"]


@pytest.mark.asyncio
async def test_an_answer_the_shop_gave_reaches_the_next_customer(store, monkeypatch):
    dara, _ = await _order(store)

    async def known(_app):
        return [{"question": "do you open on sunday?", "answer": "Yes, until 20:45 on Sundays."}]

    monkeypatch.setattr(D, "known_answers", known)
    llm = LLM({"reply": "Yes, until 20:45 on Sundays.", "action": None})
    out = await SF.turn(APP, dara, "open sunday?", llm=llm)
    assert out["reply"].startswith("Yes") and not out["ask_owner"]


def test_unpaid_orders_come_open_ones_first_and_never_cancelled():
    got = SF.unpaid([{"number": "1", "status": "Delivered"}, {"number": "2", "status": "Cancelled"},
                     {"number": "3", "status": "New"}, {"number": "4", "status": "New", "paid": "Paid"}])
    assert [o["number"] for o in got] == ["3", "1"]


def test_the_figures_count_only_what_happened():
    got = D.outcome({"people": 3, "customer": 9, "assistant": 7},
                    [{"status": "answered", "minutes": 4.0}, {"status": "answered", "minutes": 10.0}, {"status": "waiting", "minutes": 0.0}],
                    [{"status": "Delivered", "total": 1000, "paid": "Paid"}, {"status": "New", "total": 500}, {"status": "Cancelled", "total": 900}])
    assert got["customers"] == 3 and got["passed_on"] == 3 and got["answered"] == 2 and got["minutes_to_answer"] == 7.0
    assert got["orders"] == 2 and got["order_value"] == 1500 and got["delivered"] == 1 and got["paid_value"] == 1000
    assert D.outcome({}, [], [])["minutes_to_answer"] is None
