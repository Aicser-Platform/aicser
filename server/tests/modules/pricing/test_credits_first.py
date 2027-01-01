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
    assert CP.order("l", 2) == {"pack": "l", "quantity": 2, "credits": 10000, "price": Decimal("140.00")}
    assert [(p["credits"], p["price"]) for p in CP.CREDIT_PACKS] == [(500, 8.0), (1000, 15.0), (5000, 70.0), (25000, 340.0)]


def test_every_pack_costs_more_a_credit_than_the_credits_a_member_with_ai_includes():
    from src.modules.pricing.plans import AI_CREDITS_PER_AI_SEAT, SEAT_PRICES

    included = (SEAT_PRICES["ai"]["monthly"] - SEAT_PRICES["platform"]["monthly"]) / AI_CREDITS_PER_AI_SEAT
    assert all(p["price"] / p["credits"] > included for p in CP.CREDIT_PACKS)
    per_credit = [p["price"] / p["credits"] for p in CP.CREDIT_PACKS]
    assert per_credit == sorted(per_credit, reverse=True)  # bigger packs cost less a credit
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


def test_a_cheaper_way_to_credits_is_suggested_only_when_it_is_one():
    month = [_pack(1000, price=15.0, pid="a")]
    # On Free, Pro ($18 with 900 credits) costs more than 900 credits at $0.015: no hint.
    assert CF.plan_hint(month, "free", 1.0) is None
    # With a Light member, giving them AI ($12 with 900 credits) costs less than $13.50 of packs.
    assert CF.plan_hint(month, "pro", 1.0, light_members=1) == {
        "plan": "ai_member", "spent": 15.0, "plan_price": 12.0, "plan_credits": 900}
    assert CF.plan_hint(month, "team", 1.0, light_members=0) is None  # everyone already has AI
    # Where members cost more (high income: $20 for AI's part), the same packs are the cheaper way.
    assert CF.plan_hint(month, "team", 1.666667, light_members=2) is None
    # A little bought now and then is cheaper in packs than a month of AI.
    assert CF.plan_hint([_pack(500, price=8.0)], "pro", 1.0, light_members=1) is None
    # Bought dearly (an old price), Pro would have cost less.
    dear = [_pack(300, price=12.0, pid="a"), _pack(300, price=12.0, pid="b")]
    assert CF.plan_hint(dear, "free", 1.0) == {"plan": "pro", "spent": 24.0, "plan_price": 18.0, "plan_credits": 900}
    assert CF.plan_hint([_pack(1000, price=15.0, bought_days_ago=40)], "pro", 1.0, light_members=1) is None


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


@pytest.mark.asyncio
@pytest.mark.parametrize("size,cents", [("s", 800), ("m", 1500), ("l", 7000), ("xl", 34000)])
async def test_checkout_charges_the_ladder_price_for_every_size(monkeypatch, size, cents):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from src.core.config import settings
    from src.modules.billing.stripe.stripe_service import StripeService
    from src.modules.pricing import router as PR

    monkeypatch.setattr(settings, "STRIPE_PRICE_CREDIT_PACK", "price_old_10")
    monkeypatch.setattr(StripeService, "is_enabled", staticmethod(lambda: True))
    monkeypatch.setattr(StripeService, "get_price", AsyncMock(return_value=SimpleNamespace(product="prod_credits")))
    session = AsyncMock(return_value=SimpleNamespace(url="https://pay", id="cs_1"))
    monkeypatch.setattr(StripeService, "create_checkout_session", session)
    monkeypatch.setattr(PR, "_billing_org", AsyncMock(return_value=("org-1", "u-1", "a@b.c")))
    monkeypatch.setattr(PR, "_ensure_org_stripe_customer", AsyncMock(return_value=("cus_1", None)))

    await PR.credit_pack_checkout(success_url="s", cancel_url="c", packs=2, pack=size, keep_card=False,
                                  current_token={}, db=None, x_organization_id=None)
    items = session.call_args.kwargs["line_items"]
    assert items == [{"price_data": {"currency": "usd", "product": "prod_credits", "unit_amount": cents}, "quantity": 2}]
    assert session.call_args.kwargs["metadata"]["pack"] == size
