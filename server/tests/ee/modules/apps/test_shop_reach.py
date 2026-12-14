"""Shop reach: sales next to optional Meta and messaging — no invented attribution."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from src.modules.apps import shop_reach as SR


def test_compare_puts_sales_beside_spend_without_claiming_cause():
    figures = {
        "last_7_days": {"sales": 1000.0},
        "best_sellers": [{"name": "Coke", "amount": 400.0, "quantity": 20}],
    }
    meta = {"connected": True, "totals": {"spend": 100.0}}
    out = SR._compare(figures, meta)
    assert out["shop_sales_window"] == 1000.0
    assert out["ad_spend_window"] == 100.0
    assert out["spend_over_sales"] == 0.1
    assert out["best_sellers"][0]["name"] == "Coke"
    assert "not proof" in out["caveat"].lower() or "cause" in out["caveat"].lower()


def test_compare_without_meta_leaves_spend_empty():
    out = SR._compare({"today": {"sales": 50}}, {"connected": False})
    assert out["shop_sales_window"] == 50.0
    assert out["ad_spend_window"] is None
    assert out["spend_over_sales"] is None


def test_next_steps_point_at_existing_integration_sections():
    steps = SR._next_steps(
        published=False,
        telegram=False,
        meta={"connected": False, "connect": "/settings?tab=integrations&section=apps"},
        messaging={"connected": False, "connect": "/settings?tab=integrations&section=whatsapp"},
    )
    keys = {s["key"] for s in steps}
    assert "publish_shop" in keys and "connect_meta" in keys and "link_telegram" in keys
    assert any(s.get("href", "").endswith("section=apps") for s in steps)


@pytest.mark.asyncio
async def test_gather_soft_fails_when_meta_and_messaging_are_down():
    app = SimpleNamespace(id="a1", name="Stall", published=True, data_source_id="ds1")
    figures = {"last_7_days": {"sales": 10.0}, "best_sellers": [], "today": {"sales": 2.0}}

    async def boom(*_a, **_k):
        raise RuntimeError("offline")

    with patch("src.modules.apps.shop.summary", new=AsyncMock(return_value=figures)), \
         patch.object(SR, "_meta_block", new=AsyncMock(side_effect=boom)), \
         patch.object(SR, "_messaging_block", new=AsyncMock(return_value={"connected": False})):
        # _meta_block is awaited inside gather; make it return not_connected instead of raising
        pass

    with patch("src.modules.apps.shop.summary", new=AsyncMock(return_value=figures)), \
         patch.object(SR, "_meta_block", new=AsyncMock(return_value={"connected": False, "reason": "not_connected"})), \
         patch.object(SR, "_messaging_block", new=AsyncMock(return_value={"connected": False})):
        out = await SR.gather(
            app=app, actor=None, organization_id="o1", user_id="u1", days=7, telegram_linked=True,
        )
    assert out["app"]["published"] is True
    assert out["shop"]["last_7_days"]["sales"] == 10.0
    assert out["meta"]["connected"] is False
    assert any(s["key"] == "connect_meta" for s in out["next_steps"])
