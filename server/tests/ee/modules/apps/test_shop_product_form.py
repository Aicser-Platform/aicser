"""Adding a product from the shop's form (apps/shop_router.py): its barcode, and prices in the shop's second currency."""

from datetime import date
from types import SimpleNamespace

import pytest
import sqlalchemy as sa
from fastapi import HTTPException

from src.modules.apps import (
    fx,
    shop as SH,
    shop_admin as A,
    shop_money as M,
    shop_router as W,
)
from src.modules.apps.policy import Actor
from tests.ee.modules.apps.test_platform import USER, _app
from tests.ee.modules.apps.test_platform import env  # noqa: F401 - the database fixture

OWNER = Actor(user_id=USER, org_admin=True)
PACK = "4006381333931"


@pytest.fixture
async def shop(env, monkeypatch):  # noqa: F811
    S, org, engine = env
    app = await _app(S, org, "shop")
    await S.write_record(
        app, "merchant", {"trading_name": "Test", "currency": "USD"}, USER
    )

    async def here(_token, _permission):
        return SimpleNamespace(user_id=USER, organization_id=org), OWNER, app

    published = {"KHR": 1 / 4100, "THB": 0.03}

    async def rate(_on, ccy, book):
        return published.get(ccy) if book == "USD" else None

    monkeypatch.setattr(W, "_shop_or_404", here)

    async def nothing():
        return None

    monkeypatch.setattr(fx, "rate", rate)
    monkeypatch.setattr(fx, "ensure_today", nothing)
    return app


async def _add(**fields):
    return (await W.shop_quick_product(W.QuickProductIn(**fields), current_token=None))[
        "product"
    ]


@pytest.mark.asyncio
async def test_riel_is_never_saved_as_dollars(shop):
    with pytest.raises(HTTPException) as e:
        await _add(name="Milo", price=10000, currency="KHR")
    assert e.value.status_code == 422 and "exchange rate" in e.value.detail
    await W.shop_set_currency(
        W.ShopCurrencyIn(second_currency="KHR", fx_rate=1 / 4000), current_token=None
    )
    milo = await _add(
        name="Milo", price=10000, unit_cost=8000, currency="KHR", initial_stock=3
    )
    assert (
        float(milo["price"]),
        float(milo["alt_price"]),
        float(milo["unit_cost"]),
    ) == (2.5, 10000, 2)
    assert (await A.stock(shop, OWNER))["items"][0][
        "alt_price"
    ] == 10000  # what its label says
    # Priced in riel, but the shop does not take baht.
    with pytest.raises(HTTPException, match="THB"):
        await _add(name="Tea", price=30, currency="THB")
    assert float((await _add(name="Rice", price=1.5))["price"]) == 1.5


@pytest.mark.asyncio
async def test_the_owner_sets_changes_and_removes_the_rate(shop):
    now = await W.shop_currency(current_token=None)
    assert (
        now["currency"] == "USD"
        and now["second_currency"] is None
        and now["fx_rate"] is None
        and "KHR" in now["published"]
    )
    day = await W.shop_set_currency(
        W.ShopCurrencyIn(second_currency="khr"), current_token=None
    )
    assert (
        day["second_currency"] == "KHR"
        and day["own_rate"] is None
        and round(1 / day["fx_rate"]) == 4100
    )
    own = await W.shop_set_currency(
        W.ShopCurrencyIn(second_currency="KHR", fx_rate=1 / 4050), current_token=None
    )
    assert round(1 / own["fx_rate"], 6) == 4050
    with pytest.raises(HTTPException, match="right way round"):
        await W.shop_set_currency(
            W.ShopCurrencyIn(second_currency="KHR", fx_rate=4050), current_token=None
        )
    with pytest.raises(HTTPException, match="already keeps"):
        await W.shop_set_currency(
            W.ShopCurrencyIn(second_currency="USD"), current_token=None
        )
    with pytest.raises(HTTPException, match="Type your own"):
        await W.shop_set_currency(
            W.ShopCurrencyIn(second_currency="VND"), current_token=None
        )
    off = await W.shop_set_currency(W.ShopCurrencyIn(), current_token=None)
    assert off["second_currency"] is None and off["fx_rate"] is None
    assert (await SH.merchant(shop, OWNER)).get("fx_rate") is None


@pytest.mark.asyncio
async def test_a_barcode_belongs_to_one_product(shop):
    pen = await _add(name="Pen", price=1, barcode=PACK)
    with pytest.raises(HTTPException) as e:
        await _add(name="Other pen", price=1, barcode=PACK)
    assert e.value.status_code == 409 and "Pen" in e.value.detail
    bag = await _add(name="Handmade bag", price=9)
    with pytest.raises(HTTPException):
        await W.shop_product_barcode(
            bag["id"], W.ProductBarcodeIn(barcode=PACK), current_token=None
        )
    made = await W.shop_product_barcode(
        bag["id"], W.ProductBarcodeIn(barcode="2000000000008"), current_token=None
    )
    assert made == {"id": bag["id"], "barcode": "2000000000008"}
    assert (
        await W.shop_product_barcode(
            pen["id"], W.ProductBarcodeIn(barcode=PACK), current_token=None
        )
    )[
        "barcode"
    ] == PACK  # its own
    assert (await W.shop_barcode_lookup("2000000000008", current_token=None))[
        "product"
    ]["name"] == "Handmade bag"


@pytest.mark.asyncio
async def test_a_us_pack_is_found_with_or_without_its_leading_zero(shop):
    await _add(name="Soap", price=1, barcode="036000291452")
    assert (await W.shop_barcode_lookup("0036000291452", current_token=None))["found"]
    assert not (await W.shop_barcode_lookup("36000291452", current_token=None))["found"]


def test_a_rate_the_wrong_way_round_is_caught():
    assert M.check_rate("KHR", "USD", 4100, 4078) is None
    assert "right way round" in M.check_rate("KHR", "USD", 1 / 4100, 4078)
    assert M.check_rate("KHR", "USD", 4100, None) is None


@pytest.mark.asyncio
async def test_a_small_rate_keeps_its_digits(env):  # noqa: F811
    _S, _org, engine = env
    day = date(2001, 1, 1)
    assert not await fx.has_day(day)
    async with engine.begin() as conn:
        await conn.execute(
            sa.text(
                "INSERT INTO fx_rates (day, currency, per_usd, source) VALUES (:d, 'USD', 1, 't'), (:d, 'KHR', 4100, 't')"
            ),
            {"d": day},
        )
    try:
        assert await fx.has_day(day)
        assert round(float(1 / await fx.rate(day, "KHR", "USD")), 3) == 4100
        assert float(await fx.rate(day, "USD", "KHR")) == 4100
    finally:
        async with engine.begin() as conn:
            await conn.execute(
                sa.text("DELETE FROM fx_rates WHERE day = :d"), {"d": day}
            )


@pytest.mark.asyncio
async def test_a_missing_day_is_fetched_once_and_a_source_that_is_down_is_not_hammered(
    monkeypatch,
):
    here, asked = [False], []

    async def has_day(_today=None):
        return here[0]

    async def refresh(_today=None):
        asked.append(1)
        if len(asked) == 1:
            raise OSError("down")
        here[0] = True

    monkeypatch.setattr(fx, "has_day", has_day)
    monkeypatch.setattr(fx, "refresh", refresh)
    monkeypatch.setattr(fx, "_tried", float("-inf"))
    await fx.ensure_today()  # down: the shop still opens
    await fx.ensure_today()
    assert len(asked) == 1
    monkeypatch.setattr(fx, "_tried", float("-inf"))  # ten minutes later
    await fx.ensure_today()
    await fx.ensure_today()
    assert len(asked) == 2
