"""Selling at the counter (apps/shop_till.py): one receipt, exact totals, and nothing saved when something is wrong."""

import pytest

from src.modules.apps import shop_admin as A, shop_till as T
from src.modules.apps.records import AppError, list_records
from tests.ee.modules.apps.test_platform import USER, env  # noqa: F401 - the database fixture
from tests.ee.modules.apps.test_shop_admin import OWNER, _old_shop, _shop
from tests.ee.modules.apps.test_shop_options import SIZES


async def _sales(app):
    return (await list_records(app, "sales", limit=50))["records"]


async def _merchant(S, app, values):
    row = (await list_records(app, "merchant", limit=1))["records"][0]
    await S.write_record(app, "merchant", values, USER, record_id=row["id"])


def test_a_share_never_loses_a_cent():
    assert T.split(1, [1, 1, 1], "USD") == [0.33, 0.34, 0.33]
    assert sum(T.split(1000, [3000, 500, 1500], "KHR")) == 1000
    assert T.split(0.02, [0.01, 0.01], "USD") == [0.01, 0.01] and T.split(5, [], "USD") == []


@pytest.mark.asyncio
async def test_a_basket_is_one_receipt_and_can_be_taken_back(env, monkeypatch):
    S, org, _ = env
    app, coke, rice = await _shop(S, org, monkeypatch)
    tee = (await S.write_record(app, "products", {"name": "Tee", "price": 10, "variants": SIZES}, USER))["id"]
    await A.adjust(app, coke, USER, OWNER, counted=10)
    basket = [{"product_id": coke, "quantity": 3}, {"product_id": rice, "quantity": 1, "price": 2}, {"product_id": tee, "variant": "xl", "quantity": 1}]
    done = await T.sell(app, USER, OWNER, lines=basket, discount=1, total=16, customer="Dara")
    assert done["receipt"].endswith("-001") and (done["subtotal"], done["total"]) == (17, 16) and done["lines"][2]["name"] == "Tee (XL)"
    rows = await _sales(app)
    assert round(sum(float(r["amount"]) for r in rows), 2) == 16 and {r["receipt"] for r in rows} == {done["receipt"]}
    assert (await A._product(app, coke, OWNER))["on_hand"] == 7
    listed = (await T.receipts(app, OWNER))["receipts"]
    assert len(listed) == 1 and listed[0]["total"] == 16 and listed[0]["customer"] == "Dara" and len(listed[0]["lines"]) == 3

    await T.void(app, USER, OWNER, done["receipt"])
    assert not await _sales(app) and (await A._product(app, coke, OWNER))["on_hand"] == 10
    with pytest.raises(AppError):
        await T.void(app, USER, OWNER, done["receipt"])
    assert (await T.sell(app, USER, OWNER, lines=basket[:1]))["receipt"].endswith("-002")  # a voided number isn't used again


@pytest.mark.asyncio
async def test_nothing_is_saved_when_something_is_wrong(env, monkeypatch):
    S, org, _ = env
    app, coke, _rice = await _shop(S, org, monkeypatch)
    tee = (await S.write_record(app, "products", {"name": "Tee", "price": 10, "variants": SIZES}, USER))["id"]
    one = {"product_id": coke, "quantity": 1}
    for kw, said in (({"lines": [one, {"product_id": tee, "quantity": 1}]}, "Which Tee"), ({"lines": [one], "discount": 2}, "discount"),
                     ({"lines": [one], "total": 5}, "price changed"), ({"lines": [one], "paid_by": "On credit"}, "credit"),
                     ({"lines": [one], "taken_currency": "KHR"}, "KHR")):
        with pytest.raises(AppError, match=said):
            await T.sell(app, USER, OWNER, **kw)
    assert not await _sales(app)
    await T.sell(app, USER, OWNER, lines=[one, {"product_id": tee, "variant": "M", "quantity": 1}], paid_by="QR", payment_ref="A1")
    with pytest.raises(AppError, match="already"):
        await T.sell(app, USER, OWNER, lines=[one], paid_by="QR", payment_ref="A1")
    assert len(await _sales(app)) == 2


@pytest.mark.asyncio
async def test_tax_on_top_and_a_second_currency(env, monkeypatch):
    S, org, _ = env
    app, coke, rice = await _shop(S, org, monkeypatch)
    await _merchant(S, app, {"second_currency": "KHR", "fx_rate": 0.00025, "tax_rate": 10, "tax_inclusive": False})
    assert (await T.setup(app, OWNER))["second_currency"] == "KHR"
    done = await T.sell(app, USER, OWNER, lines=[{"product_id": coke, "quantity": 1}, {"product_id": rice, "quantity": 2}], taken_currency="KHR", total=6.6)
    assert (done["total"], done["tax_added"]) == (6.6, 0.6)
    rows = await _sales(app)
    assert round(sum(float(r["amount"]) for r in rows), 2) == 6.6 and sum(float(r["taken_amount"]) for r in rows) == 26400


@pytest.mark.asyncio
async def test_an_older_shop_learns_receipts_on_its_first_sale(env):
    S, org, _ = env
    spec = _old_shop()
    sales = next(e for e in spec["entities"] if e["name"] == "sales")
    sales["fields"] = [f for f in sales["fields"] if f["name"] != "receipt"]
    app = await S.load((await S.create_app(organization_id=org, project_id=None, user_id=USER, spec=spec))["id"], org)
    p = await S.write_record(app, "products", {"name": "Coke", "price": 1}, USER)
    assert (await T.receipts(app, OWNER))["receipts"] == []
    assert (await T.sell(app, USER, OWNER, lines=[{"product_id": p["id"], "quantity": 2}]))["receipt"]
