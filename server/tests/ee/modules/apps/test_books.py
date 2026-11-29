"""Kept records and closed periods: the rules every write to an Accounting app's books follows."""
from types import SimpleNamespace

import pytest

from ee.modules.apps import books
from ee.modules.apps.records import AppError
from ee.modules.apps.spec import TEMPLATES, parse


def _app(closed=None, template="accounting"):
    spec = parse(dict(TEMPLATES["accounting"]))
    return SimpleNamespace(spec=spec.model_dump(), template=template,
                           settings={"books": {"closed_through": closed}} if closed else {}), spec


def test_accounting_spec_keeps_the_ledger_and_posted_documents():
    _, spec = _app()
    assert spec.entity("ledger").lock.journal_only
    assert spec.entity("invoices").lock.period_field == "issued_on"
    assert "status" in spec.entity("invoices").lock.editable
    assert spec.entity("bills").lock.when[0]["field"] == "status"


def test_people_cannot_add_single_ledger_lines():
    app, spec = _app()
    with pytest.raises(AppError, match="journal entry"):
        books.check_new(app, spec.entity("ledger"), {"entry_date": "2026-11-01"}, None)
    with pytest.raises(AppError, match="journal entry"):
        books.check_new(app, spec.entity("ledger"), {"entry_date": "2026-11-01"}, "import")
    books.check_new(app, spec.entity("ledger"), {"entry_date": "2026-11-01"}, "automation:abc")
    books.check_new(app, spec.entity("ledger"), {"entry_date": "2026-11-01"}, "books:journal")


def test_nothing_lands_in_a_closed_period():
    app, spec = _app(closed="2026-10-31")
    with pytest.raises(AppError, match="closed through 2026-10-31"):
        books.check_new(app, spec.entity("invoices"), {"issued_on": "2026-10-15"}, None)
    with pytest.raises(AppError, match="closed"):
        books.check_new(app, spec.entity("ledger"), {"entry_date": "2026-10-31"}, "automation:x")
    books.check_new(app, spec.entity("invoices"), {"issued_on": "2026-11-01"}, None)


def test_older_accounting_apps_get_the_suite_locks():
    app, spec = _app()
    e = spec.entity("ledger").model_copy(update={"lock": None})
    assert books.lock_of(app, e)["journal_only"]
    other = SimpleNamespace(template="crm", settings={})
    assert books.lock_of(other, e) is None


def test_a_lock_must_name_real_fields():
    raw = {"name": "x", "entities": [{"name": "t", "fields": [{"name": "a"}], "lock": {"editable": ["nope"]}}]}
    with pytest.raises(Exception, match="nope"):
        parse(raw)


def test_chart_has_opening_balance_equity():
    from ee.modules.apps.packages import EXTRAS

    roles = {r.get("role") for r in EXTRAS["accounting"]["records"]["accounts"]}
    assert "opening_equity" in roles


def test_ofx_statements_are_read():
    raw = b"""OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261120120000<TRNAMT>1500.00<NAME>ACME LTD<MEMO>INV-001
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261121<TRNAMT>-42.50<NAME>Cloud hosting
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>"""
    rows = books.read_ofx(raw)
    assert rows == [{"date": "2026-11-20", "description": "ACME LTD INV-001", "amount": "1500.00"},
                    {"date": "2026-11-21", "description": "Cloud hosting", "amount": "-42.50"}]
