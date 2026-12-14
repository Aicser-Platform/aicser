"""Unit tests for IFRS / CIFRS / Local Tax Accounting upgrades, Accounting Mini App, and Commerce Hardening."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from xml.etree import ElementTree as ET

from src.modules.apps import (
    accounting_reports as AR,
    accounting_standards as AS,
    einvoice,
    experience,
    fx,
    group,
    logistics as L,
    shop_orders as O,
)
from src.modules.apps.policy import Actor
from src.modules.apps.spec import TEMPLATES, parse


def test_ias7_cash_flow_indirect_reconciles():
    # Opening: Cash 1000, Equity 1000
    opening = [
        {"code": "1000", "name": "Cash", "type": "Asset", "role": "cash", "debits": 1000, "credits": 0},
        {"code": "3000", "name": "Owner Equity", "type": "Equity", "role": None, "debits": 0, "credits": 1000},
    ]
    # Period: Sales 500 (300 cash, 200 AR), Equipment bought 150 cash -> Net profit 500, AR +200, Equipment +150, Cash +150
    period = [
        {"code": "4000", "name": "Sales Revenue", "type": "Income", "role": None, "debits": 0, "credits": 500},
    ]
    closing = [
        {"code": "1000", "name": "Cash", "type": "Asset", "role": "cash", "debits": 1150, "credits": 0},
        {"code": "1200", "name": "Accounts Receivable", "type": "Asset", "role": None, "debits": 200, "credits": 0},
        {"code": "1500", "name": "Office Equipment", "type": "Asset", "role": None, "debits": 150, "credits": 0},
        {"code": "3000", "name": "Owner Equity", "type": "Equity", "role": None, "debits": 0, "credits": 1000},
        {"code": "4000", "name": "Sales Revenue", "type": "Income", "role": None, "debits": 0, "credits": 500},
    ]
    cf = AR.build_cash_flow(period, opening, closing)
    assert cf["net_profit"] == 500.0
    assert cf["operating"]["total"] == 300.0   # 500 profit - 200 AR increase
    assert cf["investing"]["total"] == -150.0  # -150 equipment purchase
    assert cf["financing"]["total"] == 0.0
    assert cf["net_change_in_cash"] == 150.0
    assert cf["opening_cash"] == 1000.0 and cf["closing_cash"] == 1150.0
    assert cf["reconciled"] is True


def test_ar_ap_aging_five_buckets():
    as_of = date(2026, 12, 13)
    docs = [
        {"party": "Acme", "balance": 100, "due_date": "2026-12-20"},    # current
        {"party": "Acme", "balance": 200, "due_date": "2026-11-25"},    # 18d -> 1_30
        {"party": "Beta", "balance": 300, "due_date": "2026-10-20"},    # 54d -> 31_60
        {"party": "Beta", "balance": 400, "due_date": "2026-09-25"},    # 79d -> 61_90
        {"party": "Gamma", "balance": 500, "due_date": "2026-08-01"},   # 134d -> 90_plus
    ]
    res = AR.bucket_aging(docs, as_of)
    assert res["totals"] == {"current": 100.0, "1_30": 200.0, "31_60": 300.0, "61_90": 400.0, "90_plus": 500.0, "total": 1500.0}
    assert res["parties"][0]["party"] == "Beta" and res["parties"][0]["total"] == 700.0


def test_ias21_realized_and_unrealized_fx_gain_loss():
    # Receivable of 1000 EUR booked at 1.08 USD, settled at 1.12 USD -> +40 USD gain
    r = fx.realized_fx_gain_loss(1000, 1.08, 1.12, side="receivable")
    assert r["gain_loss"] == 40.0 and r["direction"] == "gain"

    # Payable of 1000 EUR booked at 1.08 USD, settled at 1.12 USD -> -40 USD loss
    p = fx.realized_fx_gain_loss(1000, 1.08, 1.12, side="payable")
    assert p["gain_loss"] == -40.0 and p["direction"] == "loss"

    reval = fx.unrealized_fx_revaluation(
        [{"id": "inv-1", "currency": "EUR", "foreign_balance": 500, "booking_rate": 1.10, "side": "receivable", "account": "1200"}],
        {"EUR": Decimal("1.14")},
        base_ccy="USD",
    )
    assert reval["net_unrealized_gain_loss"] == 20.0


def test_ias16_depreciation_straight_line_and_declining():
    sl = AS.depreciation_schedule(cost=1200, salvage_value=0, useful_life_months=12, method="straight_line", start_date=date(2026, 1, 1))
    assert len(sl) == 12
    assert sl[0]["depreciation"] == 100.0
    assert sl[-1]["accumulated"] == 1200.0 and sl[-1]["net_book_value"] == 0.0

    ddb = AS.depreciation_schedule(cost=1000, salvage_value=100, useful_life_months=6, method="declining_balance", start_date=date(2026, 1, 1))
    assert ddb[-1]["accumulated"] == 900.0 and ddb[-1]["net_book_value"] == 100.0


def test_ias2_fifo_and_weighted_average_inventory_cogs():
    moves = [
        {"kind": "in", "quantity": 10, "unit_cost": 5.0},   # 50
        {"kind": "in", "quantity": 10, "unit_cost": 7.0},   # 70
        {"kind": "out", "quantity": 15},                    # FIFO: 10*5 + 5*7 = 85; Avg: 15*6 = 90
    ]
    fifo = AS.compute_inventory_cogs(moves, method="fifo")
    assert fifo["total_cogs"] == 85.0 and fifo["ending_quantity"] == 5.0 and fifo["ending_value"] == 35.0

    wavg = AS.compute_inventory_cogs(moves, method="weighted_average")
    assert wavg["total_cogs"] == 90.0 and wavg["ending_quantity"] == 5.0 and wavg["ending_value"] == 30.0


def test_multi_rate_en16931_einvoice_subtotals():
    xml_bytes, missing = einvoice.build(
        {"number": "INV-101", "issued_on": "2026-12-13", "currency": "USD", "tax_rate": 10},
        [
            {"description": "Consulting", "quantity": 1, "unit_price": 100, "tax_rate": 10, "tax_category": "S"},
            {"description": "Exempt Education", "quantity": 1, "unit_price": 50, "tax_rate": 0, "tax_category": "E"},
        ],
        {"name": "Buyer Co", "tax_id": "K001-999"},
        {"name": "Aicser Co", "tax_id": "K001-123", "country": "KH"},
    )
    assert missing == []
    root = ET.fromstring(xml_bytes)
    subtotals = root.findall(".//{urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2}TaxSubtotal")
    assert len(subtotals) == 2


def test_accounting_mini_app_layout_and_cost_center_field():
    assert "accounting" in experience.LAYOUTS
    assert experience.LAYOUTS["accounting"]["home"] == "accounting"
    s = parse(dict(TEMPLATES["accounting"]))
    assert "cost_center" in {f.name for f in s.entity("ledger").fields}
    inv_status = next(f for f in s.entity("invoices").fields if f.name == "status")
    assert "Partly paid" in inv_status.choices and "Credited" in inv_status.choices

    app = SimpleNamespace(id="acct-1", template="accounting", spec=s.model_dump(), access={}, settings={})
    layout = experience.layout_for(app, Actor(user_id="u1", org_admin=True))
    assert layout is not None and layout["home"] == "accounting" and layout["needs_upgrade"] == []
    tabs = layout["entities"]["invoices"]["tabs"]["values"]
    assert "Partly paid" in tabs and "Credited" in tabs
    assert set(tabs) <= set(inv_status.choices)


def test_invoice_status_tabs_follow_the_live_field():
    """Older apps without Partly paid must not get that chip from the layout alone."""
    s = parse(dict(TEMPLATES["accounting"]))
    dump = s.model_dump()
    for e in dump["entities"]:
        if e["name"] != "invoices":
            continue
        for f in e["fields"]:
            if f["name"] == "status":
                f["choices"] = ["Draft", "Sent", "Paid", "Overdue", "Credited", "Void"]
    app = SimpleNamespace(id="acct-old", template="accounting", spec=dump, access={}, settings={})
    tabs = experience.layout_for(app, Actor(user_id="u1", org_admin=True))["entities"]["invoices"]["tabs"]["values"]
    assert "Partly paid" not in tabs and "Credited" in tabs

    from src.modules.apps import upgrade
    assert upgrade.behind(app)


def test_commerce_vat_and_b2b_wholesale_tiers():
    # VAT inclusive (10% of 110 = 10, added = 0)
    inc = L.quote_tax({"tax_rate": 10, "tax_inclusive": True}, 110.0)
    assert inc["tax_amount"] == 10.0 and inc["tax_added"] == 0.0

    # VAT exclusive (10% of 100 = 10, added = 10)
    exc = L.quote_tax({"tax_rate": 10, "tax_inclusive": False}, 100.0)
    assert exc["tax_amount"] == 10.0 and exc["tax_added"] == 10.0

    # B2B wholesale tier pricing
    tiers = O.parse_wholesale_tiers('[{"min_qty": 10, "discount_pct": 15}, {"min_qty": 50, "discount_pct": 25}]')
    cat = [{"id": "p1", "name": "Coffee Box", "price": 20.0, "in_stock": True, "left": 100.0, "wholesale_tiers": tiers}]
    priced = O.price_lines(cat, [{"product_id": "p1", "quantity": 12}])
    assert priced["lines"][0]["price"] == 17.0  # 15% off 20.0
    assert priced["total"] == 204.0


def test_intercompany_elimination_helper():
    res = group.eliminate_intercompany(
        [{"name": "Co A"}, {"name": "Co B"}],
        [{"kind": "revenue_expense", "amount": 5000}, {"kind": "ar_ap", "amount": 1200}],
    )
    assert res["eliminated_revenue_and_expense"] == 5000.0
    assert res["eliminated_ar_and_ap"] == 1200.0
