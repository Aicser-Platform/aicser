"""Statements read each account the way it grows, and the balance sheet checks itself."""
import asyncio

from ee.modules.apps import accounting_reports as AR

ROWS = [
    {"code": "1010", "name": "Bank", "type": "Asset", "debits": 1100, "credits": 1020},
    {"code": "1100", "name": "Accounts receivable", "type": "Asset", "debits": 1100, "credits": 1100},
    {"code": "2000", "name": "Accounts payable", "type": "Liability", "debits": 1020, "credits": 1020},
    {"code": "2100", "name": "Tax payable", "type": "Liability", "role": "tax_output", "debits": 20, "credits": 100},
    {"code": "4000", "name": "Sales", "type": "Income", "debits": 0, "credits": 1000},
    {"code": "6900", "name": "Other expenses", "type": "Expense", "debits": 900, "credits": 0},
]


def _run(monkeypatch, kind):
    async def sums(app, start, end, **_kw):
        return ROWS

    monkeypatch.setattr(AR, "_sums", sums)
    return asyncio.run(AR.report(object(), kind, "2026-11-01", "2026-11-30"))


def test_profit_and_loss(monkeypatch):
    out = _run(monkeypatch, "pl")
    assert out["total_income"] == 1000 and out["total_expenses"] == 900 and out["profit"] == 100


def test_balance_sheet_counts_earnings_and_flags_a_gap(monkeypatch):
    out = _run(monkeypatch, "bs")
    # Bank 80 against tax payable 80 plus earnings 100: the books here are 100 short, and the report says so.
    assert out["current_earnings"] == 100 and not out["balanced"] and out["difference"] == -100


def test_trial_balance_and_tax(monkeypatch):
    tb = _run(monkeypatch, "tb")
    assert tb["total_debits"] == 4140 and tb["total_credits"] == 4240 and not tb["balanced"]
    tax = _run(monkeypatch, "tax")
    assert (tax["collected"], tax["paid"], tax["due"]) == (100, 20, 80)
