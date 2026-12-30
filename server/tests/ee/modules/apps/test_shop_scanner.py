"""A phone as the counter's scanner (apps/shop_scanner.py): each scan reaches the sale once, and the token opens nothing else."""

import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from src.modules.apps import shop_router as W, shop_scanner as SC
from tests.ee.modules.apps.test_platform import USER
from tests.ee.modules.apps.test_platform import env  # noqa: F401 - the database fixture
from tests.ee.modules.apps.test_shop_admin import OWNER, _shop
from tests.ee.modules.apps.test_shop_options import SIZES

PACK = "0036000291452"


@pytest.fixture
async def counter(env, monkeypatch):  # noqa: F811
    S, org, _ = env
    app, coke, _rice = await _shop(S, org, monkeypatch)
    await S.write_record(app, "products", {"barcode": PACK}, USER, record_id=coke)
    await S.write_record(
        app,
        "products",
        {"name": "Tee", "price": 10, "variants": SIZES, "barcode": "TEE-1"},
        USER,
    )
    who = SimpleNamespace(user_id=USER, organization_id=org)

    async def here(*_a):
        return who, OWNER, app

    async def as_counter(_who):
        return app, OWNER

    monkeypatch.setattr(W, "_shop_or_404", here)
    monkeypatch.setattr(SC, "_counter", as_counter)
    monkeypatch.setattr(SC, "WAIT_MS", 1500)
    monkeypatch.setattr(SC, "_redis", None)  # each test has its own event loop
    token = (await W.shop_scanner_start(current_token=None))["token"]
    yield SimpleNamespace(token=token, who=who, coke=coke)
    await SC.end(token)
    await SC._redis.aclose()


def _scan(token, n, code=PACK, variant=None):
    return SC.scanner_scan(
        token, SC.ScanIn(id=f"request-{n}", code=code, variant=variant)
    )


@pytest.mark.asyncio
async def test_each_scan_reaches_the_sale_once(counter):
    t = counter.token
    for n in (1, 2, 2, 3):  # the second was sent again: its answer never arrived
        assert (await _scan(t, n))["added"]
    got = await W.shop_scanner_scans(t, "0", None)
    assert [e["item"]["id"] for e in got["events"]] == [counter.coke] * 3
    await SC.scanner_step(t, SC.StepIn(id="request-4", key=counter.coke, by=-1))
    later = await W.shop_scanner_scans(t, got["after"], None)
    assert later["events"] == [{"kind": "step", "key": counter.coke, "by": -1}]


@pytest.mark.asyncio
async def test_a_pack_scans_with_or_without_its_leading_zero(counter):
    assert (await W.shop_till_find(PACK[1:], None))["item"]["name"] == "Coke"
    assert (await W.shop_till_find("Coke", None))["item"] is None


@pytest.mark.asyncio
async def test_what_cannot_be_added_says_why_and_adds_nothing(counter):
    t = counter.token
    assert await _scan(t, 1, "999") == {"found": False, "added": False}
    asked = await _scan(t, 2, "TEE-1")
    assert not asked["added"] and [o["label"] for o in asked["product"]["options"]] == [
        "S",
        "M",
        "XL",
    ]
    assert (await _scan(t, 2, "TEE-1", "XL"))["added"]
    events = (await SC.scans(t, "0"))["events"]
    assert [(e["item"]["name"], e["variant"]) for e in events] == [("Tee", "XL")]


@pytest.mark.asyncio
async def test_the_phone_hears_of_a_change_at_once(counter):
    t = counter.token
    waiting = asyncio.create_task(SC.scanner_sale(t, "0"))
    await asyncio.sleep(0.2)
    line = W.ScannerLine(key="k", name="Coke", quantity=2, amount=2)
    await W.shop_scanner_show(
        t, W.ScannerSale(lines=[line], total=2, currency="USD"), None
    )
    seen = await asyncio.wait_for(waiting, 1)
    assert seen["shop"] == "Test" and seen["sale"]["lines"][0]["quantity"] == 2
    assert (await SC.scanner_sale(t, seen["after"]))["sale"] is None  # nothing new
    assert (await SC.scans(t, "0", 100))["phone"]


@pytest.mark.asyncio
async def test_only_the_counter_that_started_it_listens_and_an_ended_one_is_closed(
    counter, monkeypatch
):
    t = counter.token
    counter.who.user_id = "00000000-0000-0000-0000-000000000009"
    for call in (W.shop_scanner_scans(t, "0", None), W.shop_scanner_end(t, None)):
        with pytest.raises(HTTPException) as e:
            await call
        assert e.value.status_code == 404
    counter.who.user_id = USER
    await W.shop_scanner_end(t, None)
    for call in (SC.scanner_sale(t, "0"), _scan(t, 1), _scan("guess", 1)):
        with pytest.raises(HTTPException) as e:
            await call
        assert e.value.status_code == 404


@pytest.mark.asyncio
async def test_a_runaway_phone_is_slowed_down(counter, monkeypatch):
    monkeypatch.setattr(SC, "SCANS_A_MINUTE", 2)
    await _scan(counter.token, 1)
    await _scan(counter.token, 2)
    with pytest.raises(HTTPException) as e:
        await _scan(counter.token, 3)
    assert e.value.status_code == 429
