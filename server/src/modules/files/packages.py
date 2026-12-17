"""Assistant packages: a reading template wired to a workflow app, set up in one step.

* **Accounts payable** — supplier invoices are read (invoice starter), checked, reviewed, and become
  bills (with their lines) under the right supplier, waiting for approval and payment.
* **Expenses** — photos of receipts (from the phone capture page or Drive) become expense claims
  for the person who took them, waiting for approval.

A package only maps fields; reading, checks, review and the app's own rules (required fields,
choices, history, access) are the same as everywhere else.
"""

from __future__ import annotations

from typing import Any, Dict, Optional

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
            "same": ["supplier", "bill_number"],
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


def _books_bills(**over: Any) -> Dict[str, Any]:
    """Into an Accounting app's bills. Postings go by bill number, so another supplier's same number gets the name too."""
    return {**PACKAGES["accounts_payable"]["destination"], "distinct": "bill_number", **over}


# The same documents read into an Accounting app, which keeps bills and the bank in one place. A receipt has no number:
# the shop, day and amount name it, so the same receipt photographed twice is one bill.
IN_ACCOUNTING: Dict[str, Dict[str, Any]] = {
    "accounts_payable": _books_bills(),
    "expenses": _books_bills(
        map={"bill_date": "date", "currency": "currency", "tax": "tax", "total": "total"},
        compose={"bill_number": ["merchant", "date", "total"]},
        lookups={"supplier": {"entity": "suppliers", "match": "name", "from": "merchant"}}),
}


def catalog():
    return [{"key": k, "name": v["name"], "description": v["description"], "starter": v["starter"]}
            for k, v in PACKAGES.items()]


async def wire_reading(db, *, package_key: str, app_id: str, user_id: str, organization_id: Optional[str],
                       project_id: Optional[str], accounting: bool = False):
    """Point the package's reading template at an app (made once per project): approved readings of that
    kind of document become rows in the app. Used by Drive's assistants and by Apps' packages alike."""
    import uuid

    from sqlalchemy import select

    from src.modules.files import starters
    from src.modules.files.models import ExtractionTemplate

    pkg = PACKAGES[package_key]
    as_uuid = lambda v: uuid.UUID(str(v)) if v else None  # noqa: E731
    rows = (await db.execute(select(ExtractionTemplate).where(
        ExtractionTemplate.is_deleted.is_not(True),
        ExtractionTemplate.organization_id.is_not_distinct_from(as_uuid(organization_id)),
        ExtractionTemplate.project_id.is_not_distinct_from(as_uuid(project_id))))).scalars().all()
    t = next((r for r in rows if (r.destination or {}).get("package") == package_key), None)
    if not t:
        raw = starters.starter(pkg["starter"])
        t = ExtractionTemplate(**{k: raw[k] for k in ("name", "doc_type", "description", "instructions", "fields",
                                                      "line_items", "checks", "review_below", "sensitive", "starter")},
                               user_id=as_uuid(user_id), organization_id=as_uuid(organization_id), project_id=as_uuid(project_id))
        db.add(t)
    t.destination = {**(IN_ACCOUNTING[package_key] if accounting else pkg["destination"]), "app_id": str(app_id), "package": package_key}
    await db.commit()
    await db.refresh(t)
    return t
