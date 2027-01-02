"""Regional prices: the catalog is the lower-middle (Cambodia) price; other tiers are multiples of it, quoted, charged
and checked the same way."""

from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from ee.modules.pricing import regional as R


def test_cambodia_pays_the_catalog_and_the_rest_are_aligned_to_it():
    assert R.for_country("kh") == {"country": "KH", "tier": "lower_middle", "discount_pct": 40, "factor": 1.0,
                                   "source": "organization"}
    assert R.for_country("TH")["factor"] == 1.25  # $18 -> $22.50
    assert R.for_country("SG") == {"country": "SG", "tier": "high", "discount_pct": 0, "factor": 1.666667,
                                   "source": "organization"}
    assert R.apply(18, R.for_country("US")["factor"]) == Decimal("30.00")
    assert R.apply(6, R.for_country("US")["factor"]) == Decimal("10.00")
    assert R.apply(6, R.for_country("MY")["factor"]) == Decimal("7.50")
    assert R.for_country("NG")["tier"] == "lower_middle" and R.for_country("ZA")["tier"] == "upper_middle"


def test_levels_can_be_set_per_deployment_within_bounds(monkeypatch):
    monkeypatch.setenv("REGIONAL_DISCOUNTS", "lower_middle:50,upper_middle:0,bogus:9")
    assert R.for_country("VN")["factor"] == 1.0 and R.for_country("ID")["factor"] == 2.0
    monkeypatch.setenv("REGIONAL_DISCOUNTS", "lower_middle:95")
    assert R.for_country("VN")["discount_pct"] == R.MAX_DISCOUNT


@pytest.mark.asyncio
async def test_who_pays_which_price():
    with patch("src.core.deployment_mode.is_self_host_deployment", lambda: True):
        assert (await R.for_org("org-1"))["factor"] == 1.0
    with patch("src.core.deployment_mode.is_self_host_deployment", lambda: False):
        with patch.object(R, "_org_facts", AsyncMock(return_value=("US", False))):
            assert (await R.for_org("org-1"))["tier"] == "high"
        # No country: a customer who already pays keeps the catalog price; a new one pays the list price; KHQR is Cambodia.
        with patch.object(R, "_org_facts", AsyncMock(return_value=(None, True))):
            assert (await R.for_org("org-1"))["factor"] == 1.0
        with patch.object(R, "_org_facts", AsyncMock(return_value=(None, False))):
            assert (await R.for_org("org-1"))["tier"] == "high"
            assert (await R.for_org("org-1", khqr=True))["country"] == "KH"


def test_stripe_prices_are_made_once_per_tier_and_found_again():
    stripe = MagicMock()
    stripe.Price.list.return_value = SimpleNamespace(data=[])
    stripe.Price.retrieve.return_value = SimpleNamespace(product="prod_1", currency="usd", unit_amount=1800,
                                                        nickname="AI seat", recurring=SimpleNamespace(interval="month", interval_count=1))
    stripe.Price.create.return_value = SimpleNamespace(id="price_us")
    with patch.dict("sys.modules", {"stripe": stripe}):
        assert R.stripe_price("price_ai", 1.0) == "price_ai"
        assert R.stripe_price("price_ai", 1.666667) == "price_us"
        made = stripe.Price.create.call_args.kwargs
        assert made["unit_amount"] == 3000 and made["metadata"]["base_price"] == "price_ai"
        assert made["recurring"] == {"interval": "month", "interval_count": 1}
        stripe.Price.list.return_value = SimpleNamespace(data=[SimpleNamespace(id="price_us")])
        stripe.Price.create.reset_mock()
        assert R.stripe_price("price_ai", 1.666667) == "price_us"
        stripe.Price.create.assert_not_called()
        stripe.Price.list.side_effect = RuntimeError("stripe down")
        assert R.stripe_price("price_ai", 1.25) == "price_ai"  # sells at the catalog price rather than not at all


def test_a_regional_copy_still_names_its_plan():
    from ee.modules.billing.stripe import subscription_sync as S

    sub = {"items": {"data": [{"price": {"id": "price_us", "metadata": {"base_price": "price_team"}}}]}}
    assert S.stripe_price_id(sub) == "price_team"
    assert S.stripe_price_id({"items": {"data": [{"price": {"id": "price_team", "metadata": {}}}]}}) == "price_team"


@pytest.mark.asyncio
async def test_a_subscription_keeps_the_prices_it_started_on():
    from ee.modules.pricing import seat_billing as B

    item = lambda pid, base=None: SimpleNamespace(price=SimpleNamespace(id=pid, metadata={"base_price": base} if base else {}))  # noqa: E731
    sub = {"items": {"data": [item("price_ai")]}}
    with patch.object(R, "for_org", AsyncMock(return_value={"factor": 1.666667})), \
         patch.object(R, "stripe_price", lambda pid, f: f"{pid}-us"):
        out = await B._prices_in("org-1", sub, {"ai": "price_ai", "platform": "price_light"})
    assert out == {"ai": "price_ai", "platform": "price_light-us"}
    sub = {"items": {"data": [item("price_ai-us", "price_ai")]}}
    with patch.object(R, "for_org", AsyncMock(return_value={"factor": 1.666667})), \
         patch.object(R, "stripe_price", lambda pid, f: f"{pid}-us"):
        assert (await B._prices_in("org-1", sub, {"ai": "price_ai", "platform": ""}))["ai"] == "price_ai-us"


@pytest.mark.asyncio
async def test_a_khqr_payment_is_checked_against_the_regional_price_it_was_quoted():
    from ee.modules.billing.khqr import khqr_provisioning as K

    catalog = K.plan_price("team", "monthly")
    regional = R.apply(catalog, 1.25)
    payment = {"id": "pay-1", "status": "paid", "amount": str(regional), "currency": "USD",
               "metadata": {"organization_id": "00000000-0000-0000-0000-000000000001", "plan_slug": "team",
                            "billing_period": "monthly", "regional_factor": "1.25"}}

    class _Db:
        async def execute(self, *_a, **_k):
            raise RuntimeError("stop after the amount check")

    with pytest.raises(RuntimeError, match="stop after the amount check"):
        await K.apply_khqr_payment(_Db(), payment)  # passed the amount check
    short = {**payment, "amount": str(catalog)}
    assert (await K.apply_khqr_payment(_Db(), short))["reason"] == "amount_mismatch"
    # Payments made before regional prices carry no factor: the catalog price, as quoted then.
    legacy = {**payment, "amount": str(catalog), "metadata": {**payment["metadata"], "regional_factor": None}}
    with pytest.raises(RuntimeError, match="stop after the amount check"):
        await K.apply_khqr_payment(_Db(), legacy)


def test_signed_out_visitors_see_the_price_they_will_be_charged():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from src.modules.pricing.router import router

    app = FastAPI()
    app.include_router(router)
    client = TestClient(app)
    us = client.get("/pricing/regional-prices", params={"country": "us"}).json()
    assert us["members"]["ai"] == {"monthly": 30.0, "yearly": 300.0}
    assert us["members"]["platform"]["monthly"] == 10.0 and us["team_min_members"] == 3
    assert [p["id"] for p in us["credit_packs"]] == ["s", "m", "l", "xl"]
    kh = client.get("/pricing/regional-prices", headers={"x-vercel-ip-country": "KH"}).json()
    assert kh["members"]["ai"]["monthly"] == 18.0 and kh["region"]["source"] == "location"
    th = client.get("/pricing/regional-prices", params={"tz": "Asia/Bangkok"}).json()
    assert th["members"]["ai"]["monthly"] == 22.5
    unknown = client.get("/pricing/regional-prices").json()
    assert unknown["region"]["source"] == "default" and unknown["members"]["ai"]["monthly"] == 30.0
