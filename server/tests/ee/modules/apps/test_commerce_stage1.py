"""Unit tests for Stage 1 AI Commerce Foundation (Tracks 1–3):
- Track 1: CRM ACID/read_conn, variant-aware pricing, scalable storefront catalog search
- Track 2: Public storefront Mini App session signing, additive shop template fields, Bot handoff URL
- Track 3: Unified Commerce Spine (Operations stock moves, Accounting balanced journals, CRM sync, failure isolation)
"""

from __future__ import annotations

from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException

from src.modules.apps import commerce_spine, crm, records as R, shop as SH, shop_orders as O, storefront as SF
from src.modules.apps import storefront_router as SR
from src.modules.apps.spec import TEMPLATES, parse


# ── Track 1: Variants, pricing, large-catalog storefront search ──────────────────────────────────

def test_parse_variants_and_variant_pricing():
    raw = '[{"sku":"TEE-M","label":"Medium","price_delta":0,"stock":10},{"sku":"TEE-XL","label":"XL","price_delta":2.5,"stock":1}]'
    variants = O.parse_variants(raw)
    assert len(variants) == 2
    assert variants[1] == {"sku": "TEE-XL", "label": "XL", "price_delta": 2.5, "stock": 1.0}

    catalog = [{
        "id": "p1",
        "name": "Aicser Tee",
        "price": 15.0,
        "in_stock": True,
        "left": 10.0,
        "variants": variants,
    }]
    # Match by product_id + variant sku
    priced = O.price_lines(catalog, [{"product_id": "p1", "variant": "TEE-XL", "quantity": 1}])
    assert priced["problems"] == []
    assert priced["total"] == 17.5
    assert priced["lines"][0]["name"] == "Aicser Tee (XL)"
    assert priced["lines"][0]["price"] == 17.5

    # Exceeding variant stock is rejected
    over = O.price_lines(catalog, [{"product_id": "p1", "variant": "XL", "quantity": 3}])
    assert over["lines"] == []
    assert any("Only 1" in p for p in over["problems"])

    # Invalid variant is rejected
    bad = O.price_lines(catalog, [{"product_id": "p1", "variant": "XXL", "quantity": 1}])
    assert bad["lines"] == []
    assert any("XXL" in p for p in bad["problems"])


def test_crm_uses_together_not_undo():
    assert not hasattr(crm, "_Undo")


def test_storefront_search_query_extraction():
    assert SF._search_query("I want 2 iced latte please") == "iced latte"
    assert SF._search_query("how much?") == ""
    assert SF._search_query("ok 2", history=[{"role": "user", "content": "do you have mango smoothie?"}]) == "mango smoothie"


@pytest.mark.asyncio
async def test_storefront_turn_uses_search_for_large_catalogs():
    app = SimpleNamespace(id="app-1", name="Big Store", organization_id="org-1", spec=TEMPLATES["shop"], schema_name=None)
    big_items = [{"id": f"p{i}", "name": f"Item {i}", "price": 5.0 + i, "unit": "each", "category": "General",
                  "description": "", "in_stock": True, "left": 20.0, "variants": []} for i in range(60)]
    target = {"id": "p99", "name": "Matcha Latte", "price": 4.5, "unit": "cup", "category": "Drinks",
              "description": "Ceremonial matcha", "in_stock": True, "left": 12.0, "variants": []}

    async def fake_search(_app, *, query="", limit=40, **_kw):
        if "matcha" in query.casefold():
            return {"items": [target], "total": 1, "categories": ["Drinks", "General"]}
        return {"items": big_items[:limit], "total": 61, "categories": ["Drinks", "General"]}

    fake_llm = MagicMock()
    fake_llm.generate_completion = AsyncMock(return_value={
        "content": '{"reply": "Sure, adding Matcha Latte!", "action": "order", "lines": [{"product": "Matcha Latte", "quantity": 2}], "fulfilment": "Pickup", "address": null, "note": null}'
    })

    with patch.object(SH, "merchant", AsyncMock(return_value={"trading_name": "Big Store", "currency": "USD", "delivers": True})), \
         patch.object(O, "search_catalogue", side_effect=fake_search), \
         patch.object(O, "lookup_products", AsyncMock(return_value=[target])), \
         patch.object(SF, "customer_orders", AsyncMock(return_value=[])), \
         patch("src.modules.apps.shop_desk.known_answers", AsyncMock(return_value=[])):
        out = await SF.turn(app, {"id": "c1", "name": "Dara"}, "2 matcha latte please", llm=fake_llm)

    assert out["draft"] is not None
    assert out["draft"]["total"] == 9.0
    assert out["draft"]["lines"][0]["name"] == "Matcha Latte"


# ── Track 2: Additive shop template, Mini App session tokens, Bot handoff ────────────────────────

def test_shop_template_has_additive_storefront_fields():
    s = parse(dict(TEMPLATES["shop"]))
    prod_fields = {f.name for f in s.entity("products").fields}
    cust_fields = {f.name for f in s.entity("customers").fields}
    ord_fields = {f.name for f in s.entity("orders").fields}
    assert "variants" in prod_fields
    assert "email" in cust_fields
    assert "payment_token" in ord_fields


def test_storefront_session_sign_and_verify():
    tok = SR.sign_session("abc12345", "cust-1", telegram_id="999888", days=7, now=1_700_000_000)
    data = SR.verify_session(tok, "abc12345", now=1_700_000_100)
    assert data["u"] == "cust-1"
    assert data["tg"] == "999888"

    # Wrong shop code rejected
    with pytest.raises(HTTPException) as exc:
        SR.verify_session(tok, "other999", now=1_700_000_100)
    assert exc.value.status_code == 401

    # Expired token rejected
    with pytest.raises(HTTPException) as exc2:
        SR.verify_session(tok, "abc12345", now=1_700_000_000 + 8 * 86400)
    assert exc2.value.status_code == 401

    # Tampered signature rejected
    with pytest.raises(HTTPException) as exc3:
        SR.verify_session(tok[:-3] + "xxx", "abc12345", now=1_700_000_100)
    assert exc3.value.status_code == 401


def test_storefront_routes_are_all_decided_in_tool_policy():
    from src.core.route_ids import base_operation_id
    from src.modules.apps.tool_policy import ROUTES

    rids = [base_operation_id(r) for r in SR.storefront_router.routes]
    assert len(rids) == 14
    for rid in rids:
        assert rid in ROUTES, f"{rid} missing from apps/tool_policy.py"


def test_telegram_mini_app_url_requires_https():
    import sys

    fake_tg = MagicMock()
    with patch.dict(sys.modules, {"telegram": fake_tg, "telegram.ext": fake_tg.ext}):
        from src.modules.telegram import storefront_chat as SC

        with patch("src.core.config.settings", SimpleNamespace(FRONTEND_URL="https://app.aicser.com/")):
            assert SC._mini_app_url("abc12345") == "https://app.aicser.com/tg/s/abc12345"
        with patch("src.core.config.settings", SimpleNamespace(FRONTEND_URL="http://localhost:3000")):
            assert SC._mini_app_url("abc12345") is None


# ── Track 3: Unified Commerce Spine ──────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_commerce_spine_accounting_journal_and_cogs():
    books_app = SimpleNamespace(id="books-1", template="accounting", spec={}, schema_name=None)
    accounts = [
        {"code": "1000", "name": "Cash"},
        {"code": "1200", "name": "Accounts Receivable"},
        {"code": "1300", "name": "Inventory"},
        {"code": "4000", "name": "Sales Revenue"},
        {"code": "5000", "name": "Cost of Goods Sold"},
    ]
    order = {"id": "ord-1", "number": "261213-1", "total": 50.0, "paid": "Paid"}
    post_mock = AsyncMock(return_value={"posted": True})

    with patch.object(commerce_spine, "_ledger_has_ref", AsyncMock(return_value=False)), \
         patch.object(R, "list_records", AsyncMock(return_value={"records": accounts})), \
         patch("src.modules.apps.books.post_journal", post_mock):
        await commerce_spine._sync_books_delivered(books_app, order, "2026-12-13", "user-1", cogs=20.0)

    post_mock.assert_awaited_once()
    args, kwargs = post_mock.call_args
    lines = args[3]
    assert kwargs["reference"] == "Shop Order 261213-1"
    assert kwargs["via"] == "books:commerce_spine"
    total_dr = sum((l.get("debit") or Decimal(0) for l in lines), Decimal(0))
    total_cr = sum((l.get("credit") or Decimal(0) for l in lines), Decimal(0))
    assert total_dr == total_cr == Decimal("70.0")
    assert len(lines) == 4  # Cash Dr, Revenue Cr, COGS Dr, Inventory Cr


@pytest.mark.asyncio
async def test_commerce_spine_isolates_companion_failures():
    shop_app = SimpleNamespace(id="shop-1", organization_id="org-1")
    order = {"id": "ord-2", "number": "261213-2", "total": 25.0, "paid": "Not paid", "lines": []}

    with patch.object(commerce_spine, "_companion", AsyncMock(side_effect=[SimpleNamespace(id="ops"), SimpleNamespace(id="books")])), \
         patch.object(commerce_spine, "_sync_ops_delivered", AsyncMock(side_effect=RuntimeError("ops error"))), \
         patch.object(commerce_spine, "_sync_books_delivered", AsyncMock(return_value=None)):
        res = await commerce_spine.on_order_delivered(shop_app, order, "2026-12-13", "user-1")

    assert res == {"operations": False, "accounting": True}


def test_base_product_name_strips_variant():
    assert commerce_spine._base_product_name("Aicser Tee (Large)") == "Aicser Tee"
    assert commerce_spine._base_product_name("Iced Latte") == "Iced Latte"
