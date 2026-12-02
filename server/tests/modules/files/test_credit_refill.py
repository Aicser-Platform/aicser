"""AI credits that refill daily, weekly and monthly (pricing/credit_refill.py): spent day → week → month."""

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from src.modules.pricing import credit_refill as CR
from src.modules.pricing.plans import PLAN_CONFIGS, SHOP_AI_CREDIT_REFILL, is_feature_available


def test_periods():
    now = datetime(2026, 11, 21, 15, 30, tzinfo=timezone.utc)  # a Saturday
    assert CR.period("daily", now) == (datetime(2026, 11, 21, tzinfo=timezone.utc), datetime(2026, 11, 22, tzinfo=timezone.utc))
    assert CR.period("weekly", now) == (datetime(2026, 11, 16, tzinfo=timezone.utc), datetime(2026, 11, 23, tzinfo=timezone.utc))
    assert CR.period("monthly", datetime(2026, 12, 9, tzinfo=timezone.utc))[1] == datetime(2027, 1, 1, tzinfo=timezone.utc)


def test_shop_plan_is_hidden_free_and_has_shop_and_agent_but_not_all_of_apps():
    plan = PLAN_CONFIGS["shop"]
    assert plan["hidden"] and plan["price_monthly"] == 0 and plan["ai_credit_refill"] == SHOP_AI_CREDIT_REFILL
    assert is_feature_available("shop", "shop") and is_feature_available("shop", "agent")
    assert not is_feature_available("shop", "platform")


@pytest.mark.asyncio
async def test_spend_takes_the_day_first_then_the_week_then_the_month(monkeypatch):
    rows = {k: SimpleNamespace(used=0) for k in CR.ORDER}
    refill = {"daily": 10, "weekly": 20, "monthly": 30}

    async def fake_rows(org, refill_, db, now):
        return [(k, refill_[k], rows[k], None, None) for k in CR.ORDER]

    monkeypatch.setattr(CR, "_rows", fake_rows)
    assert await CR.spend("o", refill, 8, None) == 0 and rows["daily"].used == 8
    assert await CR.spend("o", refill, 15, None) == 0 and (rows["daily"].used, rows["weekly"].used) == (10, 13)
    assert await CR.spend("o", refill, 50, None) == 13  # week's 7 + month's 30 cover 37; 13 left for credit packs
    assert (await CR.remaining("o", refill, None))["total"] == 0
    await CR.spend("o", refill, -5, None)  # a refund goes back
    assert (await CR.remaining("o", refill, None))["daily"] == 5
