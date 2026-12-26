"""Regional prices: lower in lower-income countries, the same amount quoted, charged and checked."""

from decimal import Decimal
from unittest.mock import AsyncMock, patch

import pytest

from ee.modules.pricing import regional as R


def test_tiers_follow_the_countrys_income_group():
    assert R.for_country("kh") == {"country": "KH", "tier": "lower_middle", "discount_pct": 40}
    assert R.for_country("TH")["discount_pct"] == 25
    assert R.for_country("SG") == {"country": "SG", "tier": "list", "discount_pct": 0}
    assert R.for_country(None)["discount_pct"] == 0


def test_levels_can_be_set_per_deployment_within_bounds(monkeypatch):
    monkeypatch.setenv("REGIONAL_DISCOUNTS", "lower_middle:50,upper_middle:0,bogus:9")
    assert R.for_country("VN")["discount_pct"] == 50 and R.for_country("ID")["discount_pct"] == 0
    monkeypatch.setenv("REGIONAL_DISCOUNTS", "lower_middle:95")
    assert R.for_country("VN")["discount_pct"] == R.MAX_DISCOUNT


def test_amounts_round_to_the_cent():
    assert R.apply(90, 40) == Decimal("54.00")
    assert R.apply("18.00", 25) == Decimal("13.50")
    assert R.apply(10, 0) == Decimal("10.00")


@pytest.mark.asyncio
async def test_self_hosted_servers_have_no_regional_price():
    with patch("src.core.deployment_mode.is_self_host_deployment", lambda: True):
        assert (await R.for_org("org-1"))["discount_pct"] == 0
    with patch("src.core.deployment_mode.is_self_host_deployment", lambda: False), \
         patch.object(R, "country_of", AsyncMock(return_value="KH")):
        assert (await R.for_org("org-1"))["discount_pct"] == 40


@pytest.mark.asyncio
async def test_a_khqr_payment_is_checked_against_the_regional_price_it_was_quoted():
    from ee.modules.billing.khqr import khqr_provisioning as K

    list_price = K.plan_price("team", "monthly")
    regional = R.apply(list_price, 40)
    payment = {"id": "pay-1", "status": "paid", "amount": str(regional), "currency": "USD",
               "metadata": {"organization_id": "00000000-0000-0000-0000-000000000001", "plan_slug": "team",
                            "billing_period": "monthly", "regional_pct": 40}}

    class _Db:
        async def execute(self, *_a, **_k):
            raise RuntimeError("stop after the amount check")

    with pytest.raises(RuntimeError, match="stop after the amount check"):
        await K.apply_khqr_payment(_Db(), payment)  # passed the amount check
    short = {**payment, "amount": str(regional - Decimal("1"))}
    assert (await K.apply_khqr_payment(_Db(), short))["reason"] == "amount_mismatch"
