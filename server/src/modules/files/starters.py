"""Built-in extraction templates. A person copies one into their project and changes it in plain words
(or with Aicser Agent); these never change under them. Field types follow Apps so collected rows land
in typed columns: text, long_text, integer, number, money, percent, boolean, date, choice, email, phone."""

from __future__ import annotations

from typing import Any, Dict, List


def _f(name: str, type_: str = "text", label: str = "", hint: str = "", required: bool = False, **kw: Any) -> Dict[str, Any]:
    out = {"name": name, "label": label or name.replace("_", " ").capitalize(), "type": type_, "required": required}
    if hint:
        out["hint"] = hint
    out.update(kw)
    return out


_LINES = {"name": "lines", "label": "Line items", "fields": [
    _f("description", required=True), _f("quantity", "number"), _f("unit_price", "money"), _f("amount", "money"),
]}

STARTERS: Dict[str, Dict[str, Any]] = {
    "invoice": {
        "name": "Invoices", "doc_type": "invoice",
        "description": "Supplier invoices: who, when, how much, what for.",
        "fields": [
            _f("supplier_name", required=True, hint="The company that issued the invoice"),
            _f("supplier_tax_id", label="Supplier tax ID", hint="VAT / GST / TIN as printed"),
            _f("invoice_number", required=True),
            _f("invoice_date", "date", required=True),
            _f("due_date", "date"),
            _f("purchase_order", label="PO number"),
            _f("currency", hint="ISO code, e.g. USD, EUR, SGD, KHR"),
            _f("subtotal", "money"), _f("tax", "money"), _f("total", "money", required=True),
        ],
        "line_items": _LINES,
        "checks": [
            {"expr": "total == subtotal + tax", "message": "Total isn't subtotal plus tax"},
            {"expr": "subtotal == sum(lines.amount)", "message": "Line items don't add up to the subtotal"},
            {"expr": "due_date >= invoice_date", "message": "Due date is before the invoice date"},
        ],
    },
    "receipt": {
        "name": "Receipts", "doc_type": "receipt",
        "description": "Till and card receipts for expenses.",
        "fields": [
            _f("merchant", required=True), _f("date", "date", required=True), _f("currency"),
            _f("total", "money", required=True), _f("tax", "money"),
            _f("payment_method", "choice", choices=["card", "cash", "transfer", "other"]),
            _f("category", "choice", choices=["meals", "travel", "lodging", "transport", "supplies", "software", "other"],
               hint="What the expense was for"),
        ],
        "line_items": _LINES,
        "checks": [{"expr": "total >= tax", "message": "Tax is more than the total"}],
    },
    "payslip": {
        "name": "Payslips", "doc_type": "payslip", "sensitive": "yes",
        "description": "Employee pay statements. Sensitive: values are masked in lists.",
        "fields": [
            _f("employee_name", required=True), _f("employee_id", label="Employee ID"), _f("employer"),
            _f("period_start", "date"), _f("period_end", "date", required=True), _f("pay_date", "date"),
            _f("currency"), _f("gross_pay", "money", required=True), _f("deductions", "money"),
            _f("tax", "money"), _f("net_pay", "money", required=True),
        ],
        "line_items": {"name": "items", "label": "Earnings and deductions", "fields": [
            _f("item", required=True), _f("kind", "choice", choices=["earning", "deduction", "tax", "employer"]),
            _f("amount", "money"),
        ]},
        "checks": [{"expr": "net_pay == gross_pay - deductions - tax", "message": "Net pay isn't gross minus deductions and tax"}],
    },
    "bank_statement": {
        "name": "Bank statements", "doc_type": "bank_statement", "sensitive": "yes",
        "description": "Account statements: balances and every transaction.",
        "fields": [
            _f("bank"), _f("account_holder"), _f("account_number", hint="Last 4 digits only"),
            _f("currency"), _f("period_start", "date"), _f("period_end", "date"),
            _f("opening_balance", "money", required=True), _f("closing_balance", "money", required=True),
        ],
        "line_items": {"name": "transactions", "label": "Transactions", "fields": [
            _f("date", "date", required=True), _f("description", required=True),
            _f("amount", "money", required=True, hint="Money in positive, money out negative"), _f("balance", "money"),
        ]},
        "checks": [{"expr": "closing_balance == opening_balance + sum(transactions.amount)",
                    "message": "Transactions don't take the opening balance to the closing balance"}],
        "instructions": "Keep only the last 4 digits of any account number.",
    },
    "purchase_order": {
        "name": "Purchase orders", "doc_type": "purchase_order",
        "description": "POs sent to or received from suppliers.",
        "fields": [
            _f("po_number", label="PO number", required=True), _f("order_date", "date", required=True),
            _f("buyer"), _f("supplier"), _f("delivery_date", "date"), _f("currency"), _f("total", "money"),
        ],
        "line_items": _LINES,
        "checks": [{"expr": "total == sum(lines.amount)", "message": "Line items don't add up to the total"}],
    },
    "delivery_note": {
        "name": "Delivery notes", "doc_type": "delivery_note",
        "description": "Goods received: what arrived, when, against which order.",
        "fields": [
            _f("delivery_number", required=True), _f("delivery_date", "date", required=True), _f("supplier"),
            _f("po_number", label="PO number"), _f("received_by"),
        ],
        "line_items": {"name": "lines", "label": "Items", "fields": [
            _f("description", required=True), _f("quantity", "number", required=True), _f("unit"),
        ]},
        "checks": [],
    },
    "contract": {
        "name": "Contract terms", "doc_type": "contract",
        "description": "Key terms from agreements: parties, dates, value, renewal, notice.",
        "fields": [
            _f("title"), _f("party_a", label="First party", required=True), _f("party_b", label="Second party", required=True),
            _f("effective_date", "date"), _f("end_date", "date"),
            _f("auto_renews", "boolean"), _f("notice_days", "integer", hint="Days of notice to end or not renew"),
            _f("contract_value", "money"), _f("currency"), _f("governing_law"),
            _f("payment_terms", "long_text"), _f("termination", "long_text", hint="When either side may end it"),
        ],
        "line_items": {},
        "checks": [{"expr": "end_date >= effective_date", "message": "Ends before it starts"}],
    },
    "id_document": {
        "name": "ID documents (KYC)", "doc_type": "id_document", "sensitive": "yes",
        "description": "Passports and ID cards for onboarding checks. Sensitive: every reading is reviewed.",
        "fields": [
            _f("document_type", "choice", choices=["passport", "national_id", "driving_licence", "residence_permit", "other"],
               required=True),
            _f("full_name", required=True), _f("date_of_birth", "date"), _f("nationality"),
            _f("document_number", required=True), _f("issuing_country"), _f("expiry_date", "date", required=True),
        ],
        "line_items": {},
        "checks": [{"expr": "expiry_date >= today()", "message": "The document has expired"}],
        "review_below": 1.01,  # always reviewed
    },
}


def starter(key: str) -> Dict[str, Any]:
    if key not in STARTERS:
        raise KeyError(key)
    s = STARTERS[key]
    return {
        "name": s["name"], "doc_type": s["doc_type"], "description": s.get("description"),
        "instructions": s.get("instructions", ""), "fields": [dict(f) for f in s["fields"]],
        "line_items": dict(s.get("line_items") or {}), "checks": [dict(c) for c in s.get("checks") or []],
        "review_below": s.get("review_below", 0.85), "sensitive": s.get("sensitive", "no"), "starter": key,
    }


def catalog() -> List[Dict[str, Any]]:
    return [{"key": k, "name": v["name"], "doc_type": v["doc_type"], "description": v.get("description"),
             "sensitive": v.get("sensitive", "no") == "yes",
             "fields": [f["label"] for f in v["fields"]]} for k, v in STARTERS.items()]


DOC_TYPES = tuple(v["doc_type"] for v in STARTERS.values())
