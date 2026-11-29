"""Lakehouse spend: money only from the organization's own prices; the hard limit refuses queries that would pass it."""

import pytest

from src.modules.warehouse import spend as S


def test_settings_are_cleaned_and_default_alert_share():
    s = S.clean_settings({"price_scan_tb": "5", "monthly_budget_usd": -3, "alert_threshold_percent": 300})
    assert s["price_scan_tb"] == 5.0 and s["monthly_budget_usd"] is None and s["alert_threshold_percent"] == 80


def test_no_prices_no_money():
    assert S._cost(10 * S.GB, 2 * S.TB, S.clean_settings({})) is None
    cost = S._cost(10 * S.GB, 2 * S.TB, S.clean_settings({"price_storage_gb_month": 0.023, "price_scan_tb": 5}))
    assert cost == {"storage_usd": 0.23, "scan_usd": 10.0, "total_usd": 10.23}


@pytest.mark.asyncio
async def test_hard_limit_refuses_the_query_that_would_pass_it(monkeypatch):
    settings = S.clean_settings({"price_scan_tb": 5, "hard_limit_usd": 100})

    async def get_settings(org):
        return settings

    async def month_spend(org, s=None):
        return {"cost": {"total_usd": 98.0}}

    monkeypatch.setattr(S, "get_settings", get_settings)
    monkeypatch.setattr(S, "month_spend", month_spend)
    assert await S.budget_refusal("o", extra_scan_bytes=int(0.2 * S.TB)) is None  # $99 stays under
    reason = await S.budget_refusal("o", extra_scan_bytes=int(1 * S.TB))  # $103 would pass it
    assert reason and "budget is used up" in reason


@pytest.mark.asyncio
async def test_without_prices_the_limit_never_blocks(monkeypatch):
    async def get_settings(org):
        return S.clean_settings({"hard_limit_usd": 1})

    monkeypatch.setattr(S, "get_settings", get_settings)
    assert await S.budget_refusal("o", extra_scan_bytes=S.TB) is None


@pytest.mark.asyncio
async def test_hard_limit_below_budget_is_refused(monkeypatch):
    async def get_settings(org):
        return S.clean_settings({})

    monkeypatch.setattr(S, "get_settings", get_settings)
    with pytest.raises(ValueError):
        await S.save_settings("o", {"monthly_budget_usd": 100, "hard_limit_usd": 50})
