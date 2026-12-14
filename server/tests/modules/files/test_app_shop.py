"""A shop kept by chat (apps/shop.py): sentences become records, names are found or created, prices are learned,
undo takes a message back, and answers only carry the shop's own figures."""

import json
import uuid
from datetime import date, datetime, timezone
from types import SimpleNamespace

import pytest

from src.modules.apps import shop as SH
from src.modules.apps.spec import MERCHANT_TYPES, TEMPLATES, parse


class Store:
    """records.list_records / write_record / delete_records over memory, with the template's computed fields."""

    def __init__(self):
        self.rows = {}

    def _all(self, entity):
        return [r for r in self.rows.get(entity, {}).values() if not r.get("deleted")]

    def _computed(self, entity, r):
        r = dict(r)
        if entity == "products":
            got = sum(x["quantity"] for x in self._all("stock_in") if x.get("product") == r["id"])
            sold = sum(x.get("quantity") or 0 for x in self._all("sales") if x.get("product") == r["id"])
            r.update(received=got, sold=sold, on_hand=got - sold,
                     to_reorder="Yes" if got - sold <= (r.get("reorder_level") or 0) else "No")
        if entity == "customers":
            mine = [x for x in self._all("sales") if x.get("customer") == r["id"]]
            credit = sum(x["amount"] for x in mine if x["paid_by"] == "On credit")
            back = sum(x["amount"] for x in self._all("payments") if x.get("customer") == r["id"])
            days = sorted(str(x["sold_on"]) for x in mine)
            r.update(owes=credit - back, visits=len(mine), total_spent=sum(x["amount"] for x in mine),
                     first_bought=days[0] if days else None, last_bought=days[-1] if days else None)
        if entity == "suppliers":
            r["we_owe"] = sum(x.get("cost") or 0 for x in self._all("stock_in") if x.get("supplier") == r["id"] and x["paid"] == "Not yet")
        return r

    async def list_records(self, app, entity, *, conditions=None, sort=None, limit=100, actor=None, **_):
        rows = [self._computed(entity, r) for r in self._all(entity)]
        for c in conditions or []:
            op = {"gte": lambda a, b: str(a) >= str(b), "gt": lambda a, b: (a or 0) > b,
                  "not_empty": lambda a, b: a not in (None, "")}[c["op"]]
            rows = [r for r in rows if op(r.get(c["field"]), c.get("value"))]
        return {"records": rows, "next_cursor": None}

    async def write_record(self, app, entity, values, user_id, record_id=None, actor=None, via=None, **_):
        table = self.rows.setdefault(entity, {})
        if record_id:
            table[record_id].update(values)
            return self._computed(entity, table[record_id])
        rid = str(uuid.uuid4())
        table[rid] = {"id": rid, **{k: v for k, v in values.items() if v is not None}}
        return self._computed(entity, table[rid])

    async def delete_records(self, app, entity, ids, user_id, actor=None):
        for i in ids:
            self.rows[entity][i]["deleted"] = True
        return {"deleted": list(ids)}


class LLM:
    def __init__(self, *answers):
        self.answers = list(answers)
        self.seen = []

    async def generate_completion(self, messages, **kw):
        self.seen.append(messages)
        a = self.answers.pop(0)
        return {"content": a if isinstance(a, str) else json.dumps(a)}


@pytest.fixture
def store(monkeypatch):
    s = Store()
    monkeypatch.setattr(SH.R, "list_records", s.list_records)
    monkeypatch.setattr(SH.R, "write_record", s.write_record)
    monkeypatch.setattr(SH.R, "delete_records", s.delete_records)
    return s


APP = SimpleNamespace(id="a1", organization_id="o1", project_id=None, name="Shop",
                      spec={"entities": [{"name": n} for n in ("merchant", "products", "customers", "suppliers", "sales",
                                                                "stock_in", "payments", "supplier_payments", "expenses")]})


def test_the_template_is_a_standard_merchant_record_without_paperwork():
    spec = parse(dict(TEMPLATES["shop"]))
    names = {f.name for f in spec.entity("merchant").fields}
    assert {"trading_name", "mcc", "business_type", "address_line", "commune", "district", "province", "country",
            "latitude", "longitude", "currency", "timezone", "qr_scheme", "qr_merchant_id"} <= names
    assert not names & {"tax_id", "registration_number", "legal_name"}  # not something a stall is asked for
    assert {"visits", "total_spent", "first_bought", "last_bought"} <= {f.name for f in spec.entity("customers").fields}
    assert {"payment_ref", "cost_of_goods", "profit", "tax_amount"} <= {f.name for f in spec.entity("sales").fields}
    assert {"barcode", "category"} <= {f.name for f in spec.entity("products").fields}
    assert all(len(code) == 4 and code.isdigit() for code in MERCHANT_TYPES.values())


def test_merchant_starts_from_the_owners_timezone():
    assert SH.merchant_defaults("Sokha Mart", "Asia/Phnom_Penh") == {
        "trading_name": "Sokha Mart", "timezone": "Asia/Phnom_Penh", "country": "KH", "currency": "KHR", "qr_scheme": "KHQR"}
    assert SH.merchant_defaults(None, "Europe/Paris") == {"trading_name": "My shop", "timezone": "Europe/Paris"}


def test_known_barcodes_rewrite_to_product_names_before_the_llm():
    codes = {
        "8850999123456": {"name": "Coke", "barcode": "8850999123456"},
        "coke-330": {"name": "Coke", "variants": '[{"sku":"COKE-330"}]'},
    }
    assert SH.rewrite_known_codes("sold 2 8850999123456", codes) == "sold 2 Coke"
    assert SH.rewrite_known_codes("sold 1 COKE-330", codes) == "sold 1 Coke"
    assert SH.rewrite_known_codes("sold 3 500", codes) == "sold 3 500"  # short numbers stay amounts


@pytest.mark.asyncio
async def test_barcode_or_sku_resolves_to_the_product(store):
    await store.write_record(APP, "products", {
        "name": "Coke", "price": 500, "barcode": "8850999123456",
        "variants": json.dumps([{"sku": "COKE-330", "label": "330ml"}]),
    }, "u1")
    # After prepare_text, the LLM sees the product name; _Names still accepts a raw code.
    llm = LLM({"entries": [{"kind": "sale", "product": "Coke", "quantity": 2}], "reply": "Sold 2"})
    out = await SH.handle(APP, "sold 2 8850999123456", "u1", None, llm=llm)
    assert "Coke" in llm.seen[0][-1]["content"]  # barcode rewritten in the message the model saw
    assert len(store._all("products")) == 1
    assert store._all("sales")[0]["amount"] == 1000 and store._all("sales")[0]["product"] == store._all("products")[0]["id"]
    llm = LLM({"entries": [{"kind": "sale", "product": "Coke", "quantity": 1}], "reply": "Sold 1"})
    await SH.handle(APP, "sold 1 COKE-330", "u1", None, llm=llm)
    assert len(store._all("products")) == 1 and store._all("sales")[-1]["amount"] == 500
    assert out.get("reply")


@pytest.mark.asyncio
async def test_desk_sale_stores_tax_from_merchant_rate(store):
    await store.write_record(APP, "merchant", {"trading_name": "Sokha", "tax_rate": 10, "tax_inclusive": True}, "u1")
    await store.write_record(APP, "products", {"name": "Coke", "price": 1100}, "u1")
    llm = LLM({"entries": [{"kind": "sale", "product": "Coke", "quantity": 1}], "reply": "Sold"})
    out = await SH.handle(APP, "sold 1 Coke", "u1", None, llm=llm)
    sale = store._all("sales")[0]
    assert sale["amount"] == 1100 and sale["tax_amount"] == 100
    assert "tax 100" in (out.get("reply") or "")


@pytest.mark.asyncio
async def test_a_sentence_becomes_records_and_the_first_sale_teaches_the_price(store):
    llm = LLM({"entries": [{"kind": "sale", "product": "Coke", "quantity": 20, "amount": 10000, "paid_by": "Cash"}],
               "reply": "បានលក់ Coke 20 = 10000"})
    out = await SH.handle(APP, "លក់ coke 20 10000", "u1", None, "Asia/Phnom_Penh", llm=llm)
    assert out["reply"].startswith("បានលក់ Coke 20 = 10000")  # the owner's language, numbers exactly what was saved
    assert "Step 1 of 6 done" in out["reply"]  # the first sale is a setting-up step: well done, and what's next
    (product,) = store._all("products")
    assert product["name"] == "Coke" and product["price"] == 500
    (sale,) = store._all("sales")
    assert sale["amount"] == 10000 and sale["paid_by"] == "Cash" and sale["sold_on"] == SH.today("Asia/Phnom_Penh").isoformat()
    # Next time the price is known: "sold 3 Coke" needs no amount.
    llm = LLM({"entries": [{"kind": "sale", "product": "coke", "quantity": 3}], "reply": "Sold 3 Coke for 9999"})
    out = await SH.handle(APP, "sold 3 coke", "u1", None, llm=llm)
    assert len(store._all("products")) == 1 and store._all("sales")[-1]["amount"] == 1500
    assert out["reply"] == "✓ Sold 3 Coke for 1,500 (Cash)"  # the model's 9999 isn't what was saved: plain lines instead
    # (no step finished this time, so no setting-up note)


@pytest.mark.asyncio
async def test_credit_payments_and_undo(store):
    llm = LLM({"entries": [{"kind": "sale", "product": "Rice", "quantity": 2, "amount": 8000, "paid_by": "On credit", "customer": "Dara"},
                           {"kind": "payment", "customer": "dara", "amount": 5000, "method": "QR"}]})
    out = await SH.handle(APP, "Dara took 2 rice 8000 on credit, paid 5000 by ABA", "u1", None, llm=llm)
    (dara,) = (await store.list_records(APP, "customers"))["records"]
    assert dara["owes"] == 3000
    assert "✓ Sold 2 Rice for 8,000 on credit to Dara" in out["reply"] and "✓ Dara paid back 5,000 (QR)" in out["reply"]
    assert await SH.undo(APP, out["undo"], "u1", None) == 4  # sale, payment, and the product and customer it created
    assert store._all("sales") == [] and store._all("customers") == []


@pytest.mark.asyncio
async def test_what_cant_be_saved_is_asked_back(store):
    llm = LLM({"entries": [{"kind": "sale", "product": "Bread", "paid_by": "On credit"}]})
    out = await SH.handle(APP, "bread on credit", "u1", None, llm=llm)
    assert store._all("sales") == []
    assert "?" in out["reply"]


@pytest.mark.asyncio
async def test_answers_use_only_the_shops_figures(store):
    await store.write_record(APP, "sales", {"sold_on": date.today().isoformat(), "amount": 12000, "paid_by": "Cash"}, "u1")
    llm = LLM({"entries": [], "question": "how much today?"}, "Today you sold 12,000.")
    out = await SH.handle(APP, "how much today?", "u1", None, llm=llm)
    assert out["answered"] and out["reply"] == "Today you sold 12,000."
    # A number the figures don't hold: not sent; Ask takes the question.
    llm = LLM({"entries": [], "question": "last year?"}, "Last year you sold 4,500,000.")
    out = await SH.handle(APP, "last year?", "u1", None, llm=llm)
    assert out["answered"] is False and out["reply"] is None


@pytest.mark.asyncio
async def test_digest_lists_takings_low_stock_and_debts(store):
    today = date.today().isoformat()
    p = await store.write_record(APP, "products", {"name": "Eggs", "reorder_level": 10}, "u1")
    await store.write_record(APP, "stock_in", {"product": p["id"], "quantity": 12, "received_on": today, "paid": "Not yet", "cost": 30000,
                                               "supplier": (await store.write_record(APP, "suppliers", {"name": "Sok"}, "u1"))["id"]}, "u1")
    c = await store.write_record(APP, "customers", {"name": "Dara"}, "u1")
    await store.write_record(APP, "sales", {"sold_on": today, "product": p["id"], "quantity": 4, "amount": 2000, "paid_by": "On credit",
                                            "customer": c["id"]}, "u1")
    await store.write_record(APP, "merchant", {"trading_name": "Sokha Mart", "currency": "KHR"}, "u1")
    text = SH.digest(await SH.summary(APP, None))
    assert "Today: 2,000 KHR from 1 sale" in text
    assert "Running low: Eggs (8)" in text and "Owed to you: 2,000 — Dara 2,000" in text and "You owe: 30,000 — Sok 30,000" in text


def test_grounding_reads_numbers_with_separators():
    assert SH.grounded("Dara owes 3,000", {"owes": 3000})
    assert not SH.grounded("Dara owes 3,500", {"owes": 3000})


@pytest.mark.asyncio
async def test_a_confirmation_that_leaves_out_the_amount_is_replaced(store):
    await store.write_record(APP, "products", {"name": "Coke", "price": 500}, "u1")
    llm = LLM({"entries": [{"kind": "sale", "product": "Coke", "quantity": 5}], "reply": "1 sale: 5 Coke"})
    out = await SH.handle(APP, "sold 5 Coke", "u1", None, llm=llm)
    assert out["reply"].split("\n\n")[0] == "✓ Sold 5 Coke for 2,500 (Cash)"


@pytest.mark.asyncio
async def test_costs_give_profit_and_payment_slips_arent_counted_twice(store):
    llm = LLM({"entries": [{"kind": "stock_in", "product": "Coke", "quantity": 24, "cost": 9600, "supplier": "Sok", "paid": "Paid"}]})
    await SH.handle(APP, "got 24 coke 9600 from Sok", "u1", None, llm=llm)
    assert store._all("products")[0]["unit_cost"] == 400  # learned from the delivery
    slip = {"entries": [{"kind": "sale", "product": "Coke", "quantity": 2, "amount": 1000, "paid_by": "QR", "customer": "Vanna",
                         "phone": "012 345 678", "payment_ref": "ABA-77812"}]}
    await SH.handle(APP, "photo of ABA slip", "u1", None, llm=LLM(slip))
    sale = store._all("sales")[0]
    assert sale["cost_of_goods"] == 800 and sale["payment_ref"] == "ABA-77812"
    assert store._all("customers")[0]["phone"] == "012345678"
    out = await SH.handle(APP, "same slip again", "u1", None, llm=LLM(slip))
    assert len(store._all("sales")) == 1 and "already recorded" in out["reply"]
    figures = await SH.summary(APP, None)
    assert figures["today"]["profit"] == 200 and figures["today"]["share_known"] == 1.0


@pytest.mark.asyncio
async def test_tips_come_from_the_figures(store):
    from datetime import timedelta

    today = date.today()
    c = await store.write_record(APP, "customers", {"name": "Srey"}, "u1")
    for d in (40, 30, 20):
        await store.write_record(APP, "sales", {"sold_on": (today - timedelta(days=d)).isoformat(), "amount": 5000, "paid_by": "Cash",
                                                "customer": c["id"]}, "u1")
    p = await store.write_record(APP, "products", {"name": "Soap", "unit_cost": 1000, "price": 1050}, "u1")
    await store.write_record(APP, "stock_in", {"product": p["id"], "quantity": 10, "received_on": today.isoformat(), "paid": "Paid"}, "u1")
    figures = await SH.summary(APP, None)
    kinds = {t["kind"]: t for t in SH.tips(figures)}
    assert kinds["lapsed"]["items"] == ["Srey"]
    assert kinds["slow_stock"]["items"] == ["Soap"] and kinds["slow_stock"]["value"] == 10000
    assert kinds["thin_margin"]["items"] == ["Soap"]


@pytest.mark.asyncio
async def test_setting_up_is_worked_out_from_the_records(store):
    state = await SH.setup(APP, None)
    assert state["done"] == 0 and state["next"] == "products"
    llm = LLM({"entries": [{"kind": "price", "product": n, "price": p} for n, p in (("Coke", 500), ("Rice", 4000), ("Eggs", 600))]})
    out = await SH.handle(APP, "Coke 500, rice 4000, eggs 600", "u1", None, llm=llm)
    assert "Step 1 of 6 done" in out["reply"] and "got 24 Coke for 9600" in out["reply"]
    await store.write_record(APP, "merchant", {"trading_name": "Sokha Mart", "latitude": 11.56, "longitude": 104.92}, "u1")
    state = await SH.setup(APP, None)
    assert [s["key"] for s in state["steps"] if s["done"]] == ["products", "location"] and state["next"] == "costs"


def test_an_older_shop_only_gains_what_the_template_adds():
    old = parse(dict(TEMPLATES["shop"])).model_dump(exclude_none=True)
    for e in old["entities"]:
        if e["name"] == "customers":
            e["fields"] = [f for f in e["fields"] if f["name"] not in ("visits", "total_spent")]
            e["fields"].append({"name": "nickname", "type": "text"})  # their own field stays
    old["entities"] = [e for e in old["entities"] if e["name"] != "expenses"]
    new = SH.missing_from_template(old)
    customers = next(e for e in new["entities"] if e["name"] == "customers")
    names = [f["name"] for f in customers["fields"]]
    assert {"visits", "total_spent", "nickname"} <= set(names) and "expenses" in {e["name"] for e in new["entities"]}
    assert SH.missing_from_template(new) is new  # nothing more to add
    parse(new)  # still a valid definition
