"""An e-invoice carries the invoice as it is and says what a network would still need."""
from xml.etree import ElementTree as ET

from ee.modules.apps.einvoice import NS, build


def test_totals_lines_and_parties():
    inv = {"number": "INV-7", "issued_on": "2026-11-20", "due_on": "2026-12-20", "currency": "SGD", "tax_rate": 9, "paid": 50}
    lines = [{"description": "Consulting", "quantity": 2, "unit_price": 100, "amount": 200},
             {"description": "Setup", "quantity": 1, "unit_price": 50}]
    xml, missing = build(inv, lines, {"name": "Acme Pte Ltd", "tax_id": "201912345A", "billing_email": "ap@acme.sg"},
                         {"name": "Seller Pte Ltd", "tax_id": "M9-1234567-X", "country": "SG"})
    assert missing == []
    root = ET.fromstring(xml)
    g = lambda path: root.find(path, {"cac": NS["cac"], "cbc": NS["cbc"]}).text  # noqa: E731
    assert g("cbc:ID") == "INV-7" and g("cbc:DocumentCurrencyCode") == "SGD"
    assert g("cac:LegalMonetaryTotal/cbc:LineExtensionAmount") == "250.00"
    assert g("cac:TaxTotal/cbc:TaxAmount") == "22.50"
    assert g("cac:LegalMonetaryTotal/cbc:PayableAmount") == "222.50"
    assert len(root.findall("cac:InvoiceLine", {"cac": NS["cac"]})) == 2


def test_what_is_missing_is_said_not_invented():
    _, missing = build({"number": "X", "issued_on": "2026-11-20", "total": 10}, [], {"name": ""}, {"name": None, "tax_id": None})
    assert any("legal name" in m for m in missing) and any("tax number" in m for m in missing)
    assert any("customer" in m for m in missing) and any("line" in m for m in missing)
