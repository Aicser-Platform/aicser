"""The shop from a desk (apps/shop_admin.py): its mini app, stock that is counted and corrected, orders and refunds."""

import copy
from types import SimpleNamespace

import pytest

from src.modules.apps import experience, shop as SH, shop_admin as A, shop_orders as O, upgrade
from src.modules.apps.policy import Actor
from src.modules.apps.records import AppError
from src.modules.apps.spec import TEMPLATES, parse
from tests.ee.modules.apps.test_platform import OTHER, USER, _app, env  # noqa: F401 - the database fixture

OWNER = Actor(user_id=USER, org_admin=True)


def _old_shop():
    """A shop as made before stock adjustments."""
    spec = parse(copy.deepcopy(TEMPLATES["shop"])).model_dump()
    spec["entities"] = [e for e in spec["entities"] if e["name"] != "stock_adjustments"]
    products = next(e for e in spec["entities"] if e["name"] == "products")
    products["fields"] = [f for f in products["fields"] if f["name"] != "adjusted"]
    for f in products["fields"]:
        if ("products", f["name"]) in upgrade.FORMULAS:
            f["formula"] = upgrade.FORMULAS[("products", f["name"])][0]
    return spec


def test_the_shop_opens_as_its_own_app():
    app = SimpleNamespace(id="a1", template="shop", spec=parse(copy.deepcopy(TEMPLATES["shop"])).model_dump(), access={})
    layout = experience.layout_for(app, OWNER)
    pages = {p["id"]: p for s in layout["sections"] for p in s["pages"]}
    assert layout["home"] == "shop" and not layout["needs_upgrade"]
    assert pages["orders"]["tool"] == "shop_orders" and pages["inventory"]["tool"] == "shop_inventory"
    assert pages["shop_desk"]["aicser"] == "/shop?app_id=a1"
    fields = {e["name"]: {f["name"] for f in e["fields"]} for e in app.spec["entities"]}
    for name, how in experience.SHOP_LAYOUT["entities"].items():
        assert set(how["columns"]) | set(how["facts"]) <= fields[name], name


def test_an_earlier_shop_gains_adjustments_and_keeps_a_formula_its_admin_wrote():
    spec = _old_shop()
    new = SH.missing_from_template(spec)
    products = {f["name"]: f for e in new["entities"] if e["name"] == "products" for f in e["fields"]}
    assert "adjusted" in products["on_hand"]["formula"] and "adjusted" in products["to_reorder"]["formula"]
    assert SH.missing_from_template(new) is new
    mine = next(f for e in spec["entities"] if e["name"] == "products" for f in e["fields"] if f["name"] == "on_hand")
    mine["formula"] = "coalesce(received, 0)"
    kept = {f["name"]: f for e in SH.missing_from_template(spec)["entities"] if e["name"] == "products" for f in e["fields"]}
    assert kept["on_hand"]["formula"] == "coalesce(received, 0)"


async def _shop(S, org, monkeypatch):
    async def quiet(*_a, **_k):
        return None

    monkeypatch.setattr(O, "emit", quiet)
    app = await _app(S, org, "shop")
    await S.write_record(app, "merchant", {"trading_name": "Test", "currency": "USD", "timezone": "UTC"}, USER)
    coke = await S.write_record(app, "products", {"name": "Coke", "price": 1, "unit_cost": 0.5, "reorder_level": 5}, USER)
    rice = await S.write_record(app, "products", {"name": "Rice", "price": 2.5}, USER)
    return app, coke["id"], rice["id"]


@pytest.mark.asyncio
async def test_a_shop_in_use_is_upgraded_with_its_stock_unchanged(env):
    S, org, _ = env
    made = await S.create_app(organization_id=org, project_id=None, user_id=USER, spec=_old_shop())
    app = await S.load(made["id"], org)
    p = await S.write_record(app, "products", {"name": "Coke", "price": 1}, USER)
    await S.write_record(app, "stock_in", {"received_on": "2026-12-01", "product": p["id"], "quantity": 10}, USER)
    await S.write_record(app, "sales", {"sold_on": "2026-12-02", "product": p["id"], "quantity": 3, "amount": 3}, USER)
    app = await SH.upgrade(app)
    assert any(e["name"] == "stock_adjustments" for e in app.spec["entities"])
    assert (await A._product(app, p["id"], OWNER))["on_hand"] == 7
    assert (await A.adjust(app, p["id"], USER, OWNER, change=-2, reason="Damaged"))["on_hand"] == 5


@pytest.mark.asyncio
async def test_stock_is_counted_corrected_and_explained(env, monkeypatch):
    S, org, _ = env
    app, coke, rice = await _shop(S, org, monkeypatch)
    with pytest.raises(AppError, match="no stock recorded"):
        await A.adjust(app, rice, USER, OWNER, change=-1, reason="Lost")
    assert (await A.adjust(app, coke, USER, OWNER, counted=20))["on_hand"] == 20  # the opening count
    assert (await A.adjust(app, coke, USER, OWNER, change=-3, reason="Damaged", note="dropped"))["on_hand"] == 17
    assert (await A.adjust(app, coke, USER, OWNER, counted=17))["change"] == 0  # nothing to write
    assert (await A.adjust(app, coke, USER, OWNER, counted=4))["change"] == -13
    with pytest.raises(AppError, match="Only 4 on hand"):
        await A.adjust(app, coke, USER, OWNER, change=-9, reason="Lost")

    s = await A.stock(app, OWNER)
    by = {x["name"]: x for x in s["items"]}
    assert by["Coke"]["on_hand"] == 4 and by["Coke"]["value"] == 2 and by["Rice"]["on_hand"] is None
    assert s["totals"]["low"] == 1 and s["totals"]["untracked"] == 1 and s["totals"]["value"] == 2
    assert [x["name"] for x in (await A.stock(app, OWNER, show="low"))["items"]] == ["Coke"]
    assert (await A.stock(app, OWNER, q="ric"))["total"] == 1

    moves = (await A.movements(app, OWNER, product_id=coke))["items"]
    assert [(m["kind"], m["quantity"], m["detail"]) for m in moves] == [("adjust", -13, "Count"), ("adjust", -3, "Damaged"), ("in", 20, "Paid")]
    assert (await A.movements(app, OWNER, limit=2))["more"]


@pytest.mark.asyncio
async def test_an_order_from_the_counter_to_its_refund(env, monkeypatch):
    S, org, _ = env
    app, coke, rice = await _shop(S, org, monkeypatch)
    await A.adjust(app, coke, USER, OWNER, counted=10)
    with pytest.raises(AppError, match="left"):
        await A.take_order(app, USER, OWNER, lines=[{"product_id": coke, "quantity": 11}])
    o = await A.take_order(app, USER, OWNER, lines=[{"product_id": coke, "quantity": 4}, {"product_id": rice, "quantity": 1}],
                           customer="Dara", phone="012345678", channel="Phone")
    assert o["status"] == "Accepted" and o["to_pay"] == 6.5 and o["customer_name"] == "Dara"
    held = next(x for x in (await A.stock(app, OWNER))["items"] if x["name"] == "Coke")
    assert held["on_hand"] == 10 and held["promised"] == 4
    with pytest.raises(AppError, match="isn't paid"):
        await A.refund(app, o["id"], USER, OWNER)

    await O.mark_paid(app, o["id"], user_id=USER, actor=OWNER, notify=False)
    await O.set_status(app, o["id"], "Delivered", USER, OWNER, notify=False)
    assert (await A._product(app, coke, OWNER))["on_hand"] == 6
    back = await A.refund(app, o["id"], USER, OWNER)
    assert back["refund_status"] == "Refunded" and (await A._product(app, coke, OWNER))["on_hand"] == 10
    with pytest.raises(AppError, match="already refunded"):
        await A.refund(app, o["id"], USER, OWNER)
    assert (await A._product(app, rice, OWNER))["received"] in (None, 0)  # never counted: a return doesn't start it

    found = await A.orders(app, OWNER, show="Delivered", q="dara")
    assert found["total"] == 1 and found["counts"] == {"Delivered": 1} and len(found["orders"][0]["lines"]) == 2
    assert (await A.orders(app, OWNER, show="open"))["orders"] == []


@pytest.mark.asyncio
async def test_a_paid_order_not_handed_over_is_cancelled_when_refunded(env, monkeypatch):
    S, org, _ = env
    app, coke, _rice = await _shop(S, org, monkeypatch)
    await A.adjust(app, coke, USER, OWNER, counted=5)
    o = await A.take_order(app, USER, OWNER, lines=[{"product_id": coke, "quantity": 5}])
    await O.mark_paid(app, o["id"], user_id=USER, actor=OWNER, notify=False)
    back = await A.refund(app, o["id"], USER, OWNER)
    assert back["status"] == "Cancelled" and back["refund_status"] == "Refunded"
    x = next(x for x in (await A.stock(app, OWNER))["items"] if x["name"] == "Coke")
    assert x["on_hand"] == 5 and x["promised"] == 0


@pytest.mark.asyncio
async def test_sales_and_deliveries_by_id_keep_cost_and_debt(env, monkeypatch):
    S, org, _ = env
    app, coke, rice = await _shop(S, org, monkeypatch)
    got = await SH.record(app, [{"kind": "stock_in", "product_id": rice, "quantity": 10, "cost": 12, "supplier": "Sok", "paid": "Not yet"}],
                          USER, OWNER, "UTC")
    assert got["saved"] and not got["problems"]
    sold = await SH.record(app, [{"kind": "sale", "product_id": rice, "quantity": 2, "paid_by": "Cash"}], USER, OWNER, "UTC")
    assert sold["saved"][0]["amount"] == 5
    h = await A.home(app, OWNER, "UTC")
    assert h["figures"]["today"]["profit"] == 2.6 and h["figures"]["you_owe"]["total"] == 12
    assert len(h["trend"]) == A.TREND_DAYS and h["trend"][-1]["sales"] == 5 and h["trend_total"] == 5


@pytest.mark.asyncio
async def test_a_viewer_reads_and_hidden_costs_stay_hidden(env, monkeypatch):
    S, org, _ = env
    app, coke, _rice = await _shop(S, org, monkeypatch)
    await A.adjust(app, coke, USER, OWNER, counted=5)
    await S.set_access(app, {"default_role": "viewer", "hidden_fields": {"products": ["unit_cost"]}}, None)
    app = await S.load(str(app.id), org)
    viewer = Actor(user_id=OTHER, email="v@example.com")
    s = await A.stock(app, viewer)
    assert s["totals"]["value"] is None and all(x["unit_cost"] is None and x["value"] is None for x in s["items"])
    for write in (A.adjust(app, coke, OTHER, viewer, counted=1), A.take_order(app, OTHER, viewer, lines=[{"product_id": coke}]),
                  A.refund(app, coke, OTHER, viewer)):
        with pytest.raises(Exception, match="(?i)access|editor|role|view"):
            await write
