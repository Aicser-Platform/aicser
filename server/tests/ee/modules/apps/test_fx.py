"""Exchange rates are only ever filled in from known rates, and a typed rate always wins."""
from types import SimpleNamespace

import pytest

from ee.modules.apps import fx
from ee.modules.apps.spec import TEMPLATES, parse


@pytest.mark.asyncio
async def test_a_typed_rate_is_kept(monkeypatch):
    invoices = parse(dict(TEMPLATES["accounting"])).entity("invoices")
    data = {"issued_on": "2026-11-20", "currency": "USD", "exchange_rate": 25000}
    await fx.fill(SimpleNamespace(organization_id="o"), invoices, data)
    assert data["exchange_rate"] == 25000


@pytest.mark.asyncio
async def test_a_foreign_invoice_gets_the_days_rate(monkeypatch):
    from decimal import Decimal

    invoices = parse(dict(TEMPLATES["accounting"])).entity("invoices")

    async def base(_app):
        return "VND"

    async def rate(on, a, b):
        assert (a, b) == ("USD", "VND") and on.isoformat() == "2026-11-20"
        return Decimal("25400.5")

    monkeypatch.setattr(fx, "base_currency", base)
    monkeypatch.setattr(fx, "rate", rate)
    data = {"issued_on": "2026-11-20", "currency": "USD"}
    await fx.fill(SimpleNamespace(organization_id="o"), invoices, data)
    assert data["exchange_rate"] == Decimal("25400.5")


@pytest.mark.asyncio
async def test_without_a_known_rate_nothing_is_made_up(monkeypatch):
    invoices = parse(dict(TEMPLATES["accounting"])).entity("invoices")

    async def base(_app):
        return "KHR"

    async def rate(on, a, b):
        return None

    monkeypatch.setattr(fx, "base_currency", base)
    monkeypatch.setattr(fx, "rate", rate)
    data = {"issued_on": "2026-11-20", "currency": "USD"}
    await fx.fill(SimpleNamespace(organization_id="o"), invoices, data)
    assert "exchange_rate" not in data
