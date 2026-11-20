"""Assistant packages: a reading template wired to a workflow app, set up in one step.

* **Accounts payable** — supplier invoices are read (invoice starter), checked, reviewed, and become
  bills (with their lines) under the right supplier, waiting for approval and payment.
* **Expenses** — photos of receipts (from the phone capture page or Drive) become expense claims
  for the person who took them, waiting for approval.

A package only maps fields; reading, checks, review and the app's own rules (required fields,
choices, history, access) are the same as everywhere else.
"""

from __future__ import annotations

from typing import Any, Dict

PACKAGES: Dict[str, Dict[str, Any]] = {
    "accounts_payable": {
        "name": "Accounts payable",
        "description": "Supplier invoices become bills to approve and pay, under the right supplier.",
        "starter": "invoice",
        "app_template": "accounts_payable",
        "destination": {
            "entity": "bills",
            "map": {"bill_number": "invoice_number", "bill_date": "invoice_date", "due_date": "due_date",
                    "po_number": "purchase_order", "currency": "currency", "subtotal": "subtotal", "tax": "tax",
                    "total": "total"},
            "lookups": {"supplier": {"entity": "suppliers", "match": "name", "from": "supplier_name",
                                     "also": {"tax_id": "supplier_tax_id"}}},
            "source_field": "source_file",
            "lines_entity": "bill_lines",
            "lines_parent": "bill",
            "lines_map": {"description": "description", "quantity": "quantity", "unit_price": "unit_price",
                          "amount": "amount"},
        },
    },
    "expenses": {
        "name": "Expenses",
        "description": "Receipt photos become expense claims for the person who took them, waiting for approval.",
        "starter": "receipt",
        "app_template": "expenses",
        "destination": {
            "entity": "claims",
            "map": {"merchant": "merchant", "spent_on": "date", "amount": "total", "currency": "currency", "tax": "tax",
                    "category": "category"},
            "uploader_field": "claimant_email",
            "source_field": "receipt",
        },
    },
}


def catalog():
    return [{"key": k, "name": v["name"], "description": v["description"], "starter": v["starter"]}
            for k, v in PACKAGES.items()]
