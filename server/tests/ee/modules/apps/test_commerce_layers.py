"""Commerce layers 0–3: owned storefront brand, market deep-links, URL helpers."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from src.modules.apps import brand, commerce_layers as CL, marketplace as M, shop_marketplace as SM
from src.modules.apps.records import AppError


def test_layer_url_helpers_require_https(monkeypatch):
    from src.core.config import settings

    monkeypatch.setattr(settings, "FRONTEND_URL", "http://localhost:3000")
    assert CL.shop_ops_mini_url() is None
    assert CL.storefront_mini_url("abc12345") is None
    assert CL.marketplace_mini_url() is None

    monkeypatch.setattr(settings, "FRONTEND_URL", "https://app.example.com/")
    assert CL.shop_ops_mini_url() == "https://app.example.com/tg"
    assert CL.storefront_path("Ab12Cd34") == "/tg/s/Ab12Cd34"
    assert CL.storefront_mini_url("Ab12Cd34") == "https://app.example.com/tg/s/Ab12Cd34"
    assert CL.marketplace_path() == "/tg/m"
    assert CL.marketplace_mini_url() == "https://app.example.com/tg/m"
    assert CL.storefront_web_path("Ab12Cd34") == "/store/Ab12Cd34"


def test_public_brand_for_storefront():
    app = SimpleNamespace(settings={
        "brand": {
            "color": "violet",
            "logo_file": "11111111-1111-1111-1111-111111111111",
            "business": {"tagline": "Fresh every morning", "name": "Dara Stall"},
        }
    })
    snap = brand.public_for_storefront(app, "Ab12Cd34")
    assert snap["color"] == "violet"
    assert snap["logo"] is True
    assert snap["tagline"] == "Fresh every morning"
    assert snap["logo_url"] == "/api/apps/public-shop/Ab12Cd34/logo"

    bare = brand.public_for_storefront(SimpleNamespace(settings={}), "x")
    assert bare["color"] == brand.DEFAULT
    assert bare["logo"] is False
    assert "logo_url" not in bare


@pytest.mark.asyncio
async def test_marketplace_vendors_include_store_path():
    app = SimpleNamespace(id="app-1", name="Dara Stall", organization_id="org-1", settings={})
    links = [{"code": "Ab12Cd34", "app_id": "app-1", "organization_id": "org-1"}]
    profile = {
        "marketplace_listed": True,
        "marketplace_status": "Verified",
        "trading_name": "Dara Stall",
        "currency": "USD",
        "delivers": True,
        "delivery_fee": 1.5,
        "marketplace_commission_pct": 5,
    }
    with patch.object(M, "_verified_shop_rows", AsyncMock(return_value=links)), \
         patch.object(M.S, "load", AsyncMock(return_value=app)), \
         patch.object(M.SH, "merchant", AsyncMock(return_value=profile)):
        vendors = await M.list_vendors(limit=10)
    assert len(vendors) == 1
    assert vendors[0]["store_path"] == "/tg/s/Ab12Cd34"
    assert vendors[0]["code"] == "Ab12Cd34"


@pytest.mark.asyncio
async def test_marketplace_apply_needs_three_products_then_pending(monkeypatch):
    app = SimpleNamespace(id="app-1", name="Dara")
    profile = {"id": "m1", "marketplace_listed": False, "marketplace_status": "Unlisted", "marketplace_commission_pct": 5}
    monkeypatch.delenv("AISER_MARKETPLACE_AUTO_VERIFY", raising=False)
    with patch.object(SM.SH, "merchant", AsyncMock(return_value=profile)), \
         patch.object(SM.R, "list_records", AsyncMock(return_value={"records": [], "total": 2})):
        with pytest.raises(AppError, match="3 available"):
            await SM.apply(app, "user-1", None)

    written = {}

    async def _write(_app, _ent, values, *_a, **_k):
        written.update(values)
        return values

    with patch.object(SM.SH, "merchant", AsyncMock(side_effect=[profile, {**profile, "marketplace_listed": True, "marketplace_status": "Pending"}])), \
         patch.object(SM.R, "list_records", AsyncMock(return_value={"records": [], "total": 3})), \
         patch.object(SM.R, "write_record", _write):
        out = await SM.apply(app, "user-1", None)
    assert written["marketplace_status"] == "Pending"
    assert written["marketplace_listed"] is True
    assert out["status"] == "Pending"
