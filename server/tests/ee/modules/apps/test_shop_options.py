"""Sizes and colours (apps/shop_options.py): the option chosen is kept on the order, the sale and the stock."""

import copy
import json

import pytest

from src.modules.apps import shop as SH, shop_admin as A, shop_options as OPT, shop_orders as O
from src.modules.apps.records import AppError
from src.modules.apps.spec import TEMPLATES, parse
from tests.ee.modules.apps.test_platform import USER, env  # noqa: F401 - the database fixture
from tests.ee.modules.apps.test_shop_admin import OWNER, _shop

SIZES = json.dumps([{"label": "S"}, {"label": "M"}, {"label": "XL", "price_delta": 2}])


async def _tee(S, org, monkeypatch):
    app, _coke, _rice = await _shop(S, org, monkeypatch)
    tee = await S.write_record(app, "products", {"name": "T-Shirt", "price": 10, "unit_cost": 4, "variants": SIZES}, USER)
    return app, tee["id"]


async def _sizes(app, tee):
    item = (await A.stock(app, OWNER, product_id=tee))["items"][0]
    return {o["label"]: o["on_hand"] for o in item["options"]}, item


def test_options_typed_on_a_screen_are_cleaned():
    kept = json.loads(OPT.to_json([{"label": " M "}, {"label": "m", "price_delta": 3}, {"label": ""}, {"label": "Red  / L", "price_delta": 1.5}]))
    assert kept == [{"label": "M", "price_delta": 0}, {"label": "Red / L", "price_delta": 1.5}]
    assert OPT.to_json([]) is None


def test_an_order_must_say_which_size_and_lines_share_its_stock():
    shirt = {"id": "p", "name": "T-Shirt", "price": 10, "left": 9, "in_stock": True,
             "variants": [{**v, "stock": 3.0} for v in O.parse_variants(SIZES)]}
    asked = O.price_lines([shirt], [{"product_id": "p", "quantity": 1}])
    assert not asked["lines"] and "S, M, XL" in asked["problems"][0]
    twice = O.price_lines([shirt], [{"product_id": "p", "variant": "m", "quantity": 2}, {"product_id": "p", "variant": "M", "quantity": 2}])
    assert len(twice["lines"]) == 1 and "Only 1" in twice["problems"][0]


@pytest.mark.asyncio
async def test_each_size_has_its_own_stock_from_count_to_refund(env, monkeypatch):
    S, org, _ = env
    app, tee = await _tee(S, org, monkeypatch)
    with pytest.raises(AppError, match="Choose one"):
        await A.adjust(app, tee, USER, OWNER, counted=5)
    with pytest.raises(AppError, match="no option"):
        await A.adjust(app, tee, USER, OWNER, counted=5, variant="XXL")
    await A.adjust(app, tee, USER, OWNER, counted=5, variant="M")
    await A.adjust(app, tee, USER, OWNER, counted=2, variant="XL")
    by, item = await _sizes(app, tee)
    assert by == {"S": 0, "M": 5, "XL": 2} and item["on_hand"] == 7

    # The buyer's page: S is sold out though the shirt isn't.
    offered = (await O.lookup_products(app, ["t-shirt"]))[0]
    assert {v["label"]: v["stock"] for v in offered["variants"]} == {"S": 0, "M": 5, "XL": 2}
    with pytest.raises(AppError, match="sold out"):
        await A.take_order(app, USER, OWNER, lines=[{"product_id": tee, "variant": "S", "quantity": 1}])
    order = await A.take_order(app, USER, OWNER, lines=[{"product_id": tee, "variant": "XL", "quantity": 2},
                                                       {"product_id": tee, "variant": "M", "quantity": 1}])
    assert {(x["name"], x["variant"], x["price"]) for x in order["lines"]} == {("T-Shirt (XL)", "XL", 12), ("T-Shirt (M)", "M", 10)}
    assert {v["label"]: v["stock"] for v in (await O.search_catalogue(app, query="shirt"))["items"][0]["variants"]}["XL"] == 0  # held

    await O.mark_paid(app, order["id"], user_id=USER, notify=False)
    await O.set_status(app, order["id"], "Delivered", USER, OWNER, notify=False)
    assert (await _sizes(app, tee))[0] == {"S": 0, "M": 4, "XL": 0}
    await A.refund(app, order["id"], USER, OWNER)
    assert (await _sizes(app, tee))[0] == {"S": 0, "M": 5, "XL": 2}
    assert {(m["kind"], m["variant"], m["quantity"]) for m in (await A.movements(app, OWNER, product_id=tee))["items"]} >= {
        ("sale", "XL", -2), ("adjust", "XL", 2), ("in", "M", 5)}


@pytest.mark.asyncio
async def test_a_sale_or_delivery_names_its_size_on_screen_or_in_words(env, monkeypatch):
    S, org, _ = env
    app, tee = await _tee(S, org, monkeypatch)
    out = await SH.record(app, [{"kind": "stock_in", "product_id": tee, "variant": "M", "quantity": 6},
                                {"kind": "stock_in", "product": "T-Shirt XL", "quantity": 4},
                                {"kind": "sale", "product": "t-shirt (xl)", "quantity": 1},
                                {"kind": "sale", "product_id": tee, "variant": "XS", "quantity": 1}], USER, OWNER)
    assert [s["product"] for s in out["saved"]] == ["T-Shirt (M)", "T-Shirt (XL)", "T-Shirt (XL)"]
    assert out["saved"][2]["amount"] == 12 and "no option" in out["problems"][0]
    assert (await _sizes(app, tee))[0] == {"S": 0, "M": 6, "XL": 3}


@pytest.mark.asyncio
async def test_stock_from_before_the_sizes_is_sorted_by_counting_not_doubled(env, monkeypatch):
    S, org, _ = env
    app, tee = await _tee(S, org, monkeypatch)
    await S.write_record(app, "stock_in", {"received_on": "2026-12-01", "product": tee, "quantity": 10}, USER)
    by, item = await _sizes(app, tee)
    assert by == {"S": None, "M": None, "XL": None} and item["unsorted"] == 10
    assert (await O.lookup_products(app, ["T-Shirt"]))[0]["variants"][0]["stock"] is None  # not sold out: just not known
    for size, n in (("S", 3), ("M", 5)):
        assert (await A.adjust(app, tee, USER, OWNER, counted=n, variant=size))["on_hand"] == n
    by, item = await _sizes(app, tee)
    assert by == {"S": 3, "M": 5, "XL": 0} and (item["on_hand"], item["unsorted"]) == (10, 2)
    assert (await A.adjust(app, tee, USER, OWNER, counted=0))["on_hand"] == 0  # the two left were never found
    assert (await _sizes(app, tee))[1]["on_hand"] == 8
    # Sold in chat without a size; the next count finds which one it was.
    await SH.record(app, [{"kind": "sale", "product": "T-Shirt", "quantity": 1, "amount": 10}], USER, OWNER)
    await A.adjust(app, tee, USER, OWNER, counted=4, variant="M")
    by, item = await _sizes(app, tee)
    assert by["M"] == 4 and (item["on_hand"], item["unsorted"]) == (7, 0)


@pytest.mark.asyncio
async def test_a_shop_from_before_options_keeps_the_size_on_its_first_order(env, monkeypatch):
    S, org, _ = env
    spec = parse(copy.deepcopy(TEMPLATES["shop"])).model_dump()
    for e in spec["entities"]:
        e["fields"] = [f for f in e["fields"] if f["name"] != "variant"]
    app = await S.load((await S.create_app(organization_id=org, project_id=None, user_id=USER, spec=spec))["id"], org)
    tee = await S.write_record(app, "products", {"name": "T-Shirt", "price": 10, "variants": SIZES}, USER)
    lines = O.price_lines(await O.lookup_products(app, ["T-Shirt"]), [{"product": "T-Shirt", "variant": "M"}])["lines"]
    placed = await O.place(app, customer_id=None, lines=lines, day="2026-12-20", channel="Web")
    app = await S.load(str(app.id), org)
    assert (await O.get(app, placed["id"]))["lines"][0]["name"] == "T-Shirt (M)" and tee["id"]
