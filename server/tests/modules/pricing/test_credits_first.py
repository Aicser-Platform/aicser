"""Credits first: packs open AI on Free, sizes on a ladder, topping up within a limit, one low-credit notice, a plan
suggested only when it costs less, and prices for where someone is."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest

from src.modules.pricing import credit_first as CF
from src.modules.pricing import credit_packs as CP
from src.modules.pricing import regional as R


def _pack(credits, used=0, days=200, source="purchase", bought_days_ago=1, price=None, pid="p"):
    now = datetime.now(timezone.utc)
    p = {"id": pid, "credits": credits, "used": used, "source": source,
         "purchased_at": (now - timedelta(days=bought_days_ago)).isoformat(),
         "expires_at": (now + timedelta(days=days)).isoformat()}
    if price is not None:
        p["price"] = price
    return p


def test_pack_credits_open_ai_on_free_only():
    live = {"credit_packs": [_pack(1000)]}
    assert CF.opens("free", "agent", live)
    assert CF.opens("free", "advanced_ai", live)
    assert not CF.opens("free", "digital_worker", live)  # unattended agents stay with a plan
    assert not CF.opens("free", "agent", {"credit_packs": [_pack(1000, used=1000)]})
    assert not CF.opens("free", "agent", {"credit_packs": [_pack(1000, days=-1)]})
    assert not CF.opens("sandbox", "agent", live)


def test_the_ladder_is_priced_here_not_by_the_payment():
    assert CP.order("l", 2) == {"pack": "l", "quantity": 2, "credits": 10000, "price": Decimal("90.00")}
    assert CP.order("nope")["pack"] == "m"
    assert CP.order("s", 999)["quantity"] == CP.MAX_PACKS


def test_topping_up_needs_a_card_a_level_and_room_in_the_limit():
    with pytest.raises(ValueError):
        CF.change({}, on=True, pack="m", below=200, cap=50)  # no card kept yet
    with pytest.raises(ValueError):
        CF.change({"auto_topup": {"payment_method": "pm"}}, on=True, pack="xl", below=200, cap=50)  # limit < one pack
    addons = CF.change({"auto_topup": {"payment_method": "pm"}}, on=True, pack="m", below=300, cap=25)
    s = CF.settings_of(addons)
    assert s["on"] and s["below"] == 300 and s["cap"] == 25 and s["card_saved"]
    assert "payment_method" not in s
    assert CF.topup_due(s, 299, Decimal("10"))
    assert not CF.topup_due(s, 300, Decimal("10"))
    s["spent_this_month"] = 20.0
    assert not CF.topup_due(s, 10, Decimal("10"))  # a third pack would pass $25
    assert not CF.topup_due({**s, "on": False, "spent_this_month": 0}, 10, Decimal("10"))


def test_keeping_a_card_turns_topping_up_on_with_that_size():
    s = CF.settings_of(CF.keep_card({}, "pm_1", pack="l"))
    assert s["on"] and s["pack"] == "l" and s["card_saved"]


def test_running_low_is_said_once_below_a_fifth_of_the_last_pack():
    packs = [_pack(1000, used=850, pid="a")]
    assert CF.low_notice_due(packs, 150)["id"] == "a"
    assert CF.low_notice_due(packs, 250) is None
    assert CF.low_notice_due([], 10) is None
    assert CF.low_notice_due(packs, 0) is None


def test_a_plan_is_suggested_only_when_it_costs_less():
    cheap = [_pack(1000, price=10.0)]
    assert CF.plan_hint(cheap, "free", 1.0) is None  # packs cost less than Pro for these credits
    dear = [_pack(300, price=12.0, pid="a"), _pack(300, price=12.0, pid="b")]
    assert CF.plan_hint(dear, "free", 1.0) == {"plan": "pro", "spent": 24.0, "plan_price": 18.0, "plan_credits": 900}
    assert CF.plan_hint(dear, "pro", 1.0) is None
    old = [_pack(300, price=30.0, bought_days_ago=40)]
    assert CF.plan_hint(old, "free", 1.0) is None


def test_where_someone_is_comes_from_the_proxy_or_the_time_zone():
    assert R.detect({"cf-ipcountry": "kh"}) == "KH"
    assert R.detect({"x-vercel-ip-country": "XX"}, "Asia/Phnom_Penh") == "KH"
    assert R.detect({}, "America/New_York") == "US"
    assert R.detect({}, "Not/AZone") is None
    assert R.detect(None, None) is None


@pytest.mark.asyncio
async def test_an_organization_without_a_country_is_priced_where_it_is(monkeypatch):
    async def facts(org):
        return None, False

    monkeypatch.setattr(R, "_org_facts", facts)
    monkeypatch.setattr("src.core.deployment_mode.is_self_host_deployment", lambda: False)
    kh = await R.for_org("o", where="KH")
    us = await R.for_org("o", where="US")
    assert (kh["factor"], kh["source"]) == (1.0, "location")
    assert us["factor"] > 1.6 and us["source"] == "location"
    assert (await R.for_org("o"))["source"] == "default"
