"""A shop's categories (apps/shop_categories.py): a starter list, pictures, the default one, and products that follow."""

import pytest

from src.modules.apps import records as R, shop as SH, shop_categories as CAT, shop_orders as O
from src.modules.apps.policy import Actor
from src.modules.apps.records import AppError, get_record
from tests.ee.modules.apps.test_platform import OTHER, USER, env  # noqa: F401 - the database fixture
from tests.ee.modules.apps.test_shop_admin import OWNER, _shop

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


async def _load(S, app, org):
    return await S.load(str(app.id), org)


class Files:
    """Kept nowhere: only the row in the app's own _files table matters here."""

    async def store_file(self, *_a, **_k):
        return "kept/here"


def _at(listed, name):
    return next(c for c in listed["items"] if c["name"] == name)


@pytest.mark.asyncio
async def test_a_new_shop_has_categories_and_a_default(env, monkeypatch):
    S, org, _ = env
    app, coke, _rice = await _shop(S, org, monkeypatch)
    listed = await CAT.listing(app, OWNER)
    assert [c["name"] for c in listed["items"]] == list(CAT.STARTER)
    assert listed["default"] == _at(listed, "Other")["id"] and listed["uncategorised"] == 2
    assert (await CAT.for_buyers(app, "abc")) == {"categories": [], "category_images": {}}  # nothing in them yet
    assert CAT.named(app, " beverages ") == "Beverages" and CAT.named(app, None) == "Other" and CAT.named(app, "Toys") == "Toys"
    # A product the owner only mentions goes to the default one.
    out = await SH.record(app, [{"kind": "stock_in", "product": "Mango", "quantity": 3, "cost": 1}], USER, OWNER, "UTC")
    assert out["saved"]
    assert _at(await CAT.listing(app, OWNER), "Other")["products"] == 1
    assert _at(await CAT.adopt(app, OWNER, USER, listed["default"]), "Other")["products"] == 3
    assert (await get_record(app, "products", coke))["category"] == "Other"


@pytest.mark.asyncio
async def test_renaming_ordering_and_removing_take_the_products_along(env, monkeypatch):
    S, org, _ = env
    app, coke, rice = await _shop(S, org, monkeypatch)
    await S.write_record(app, "products", {"category": "beverages"}, USER, record_id=coke)
    await S.write_record(app, "products", {"category": "Grains"}, USER, record_id=rice)
    listed = await CAT.listing(app, OWNER)
    assert [c["name"] for c in listed["items"]][-1] == "Grains" and _at(listed, "Beverages")["products"] == 1
    drinks, grains = _at(listed, "Beverages")["id"], _at(listed, "Grains")["id"]
    await CAT.reorder(app, OWNER, [grains, drinks])
    app = await _load(S, app, org)
    assert (await CAT.for_buyers(app, "abc"))["categories"] == ["Grains", "Beverages"]

    with pytest.raises(AppError, match="already"):
        await CAT.update(app, OWNER, USER, drinks, name="grains")
    assert _at(await CAT.update(app, OWNER, USER, drinks, name="Cold  drinks"), "Cold drinks")["products"] == 1
    assert (await get_record(app, "products", coke))["category"] == "Cold drinks"
    app = await _load(S, app, org)
    assert (await O.search_catalogue(app, category="cold drinks"))["total"] == 1

    await CAT.update(app, OWNER, USER, grains, default=True)
    app = await _load(S, app, org)
    with pytest.raises(AppError, match="default"):
        await CAT.remove(app, OWNER, USER, grains)
    left = await CAT.remove(app, OWNER, USER, drinks, move_to=grains)
    assert _at(left, "Grains")["products"] == 2 and not any(c["name"] == "Cold drinks" for c in left["items"])


@pytest.mark.asyncio
async def test_a_picture_and_who_may_change_them(env, monkeypatch):
    S, org, _ = env
    app, coke, _rice = await _shop(S, org, monkeypatch)
    monkeypatch.setattr(R, "_blobs", lambda: Files())
    toys = await CAT.add(app, OWNER, "Toys")
    await S.write_record(app, "products", {"category": "Toys", "photo": [{"id": (await S.save_file(app, "a.png", "image/png", PNG, USER))["id"], "name": "a.png"}]},
                         USER, record_id=coke)
    app = await _load(S, app, org)
    assert (await CAT.for_buyers(app, "abc"))["category_images"]["Toys"].endswith(f"/products/{coke}/photo")  # stands in
    with pytest.raises(AppError, match="picture"):
        await CAT.set_photo(app, OWNER, USER, toys["id"], "x.png", "image/png", b"<svg/>")
    mine = _at(await CAT.set_photo(app, OWNER, USER, toys["id"], "x.png", "image/png", PNG), "Toys")
    app = await _load(S, app, org)
    assert CAT.photo_of(app, toys["id"]) == mine["photo"]
    assert f"/categories/{toys['id']}/photo" in (await CAT.for_buyers(app, "abc"))["category_images"]["Toys"]
    assert _at(await CAT.update(app, OWNER, USER, toys["id"], remove_photo=True), "Toys")["photo"] is None
    app.access = {"roles": {OTHER: "viewer"}, "default_role": "viewer"}
    with pytest.raises(Exception):
        await CAT.add(app, Actor(user_id=OTHER), "Books")
