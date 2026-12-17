"""Bank lines that pay bills and invoices (apps/bookkeeping.py), and documents read into an Accounting app."""

from datetime import date

import pytest

from src.modules.apps import bookkeeping as B


def _line(i, amount, text, day=date(2026, 12, 8)):
    return {"id": i, "amount": amount, "description": text, "posted_on": day}


def _doc(i, kind, amount, number, party, day=date(2026, 12, 1)):
    return {"id": i, "kind": kind, "amount": amount, "number": number, "party": party, "on_day": day}


def test_a_line_naming_the_supplier_and_its_exact_amount_is_sure():
    got = B.propose([_line("l1", -120.5, "TRF ANGKOR SUPPLY CO")], [_doc("b1", "bill", 120.5, "INV-7", "Angkor Supply")])
    assert got[0]["sure"] and got[0]["documents"][0]["id"] == "b1"


def test_same_amount_without_the_name_is_offered_not_assumed():
    got = B.propose([_line("l1", -50, "ATM")], [_doc("b1", "bill", 50, "9", "Acme")])
    assert len(got) == 1 and not got[0]["sure"]


def test_a_near_amount_wrong_direction_or_old_date_is_never_offered():
    docs = [_doc("b1", "bill", 50, "9", "Acme"), _doc("i1", "invoice", 70, "1", "Bob"), _doc("b2", "bill", 80, "2", "Acme", date(2026, 1, 1))]
    assert B.propose([_line("l1", -50.01, "Acme"), _line("l2", 50, "Acme"), _line("l3", -70, "Bob"), _line("l4", -80, "Acme")], docs) == []


def test_two_lines_for_one_bill_are_left_to_a_person():
    got = B.propose([_line("l1", -50, "Acme"), _line("l2", -50, "Acme")], [_doc("b1", "bill", 50, "9000", "Acme")])
    assert [p["sure"] for p in got] == [False, False]


def test_short_numbers_do_not_count_as_naming():
    assert not B.mentions("PAYMENT 12 DEC", _doc("b", "bill", 1, "12", "Li"))
    assert B.mentions("PAYMENT INV-0007", _doc("b", "bill", 1, "inv 0007", "Li"))


@pytest.mark.asyncio
async def test_a_line_already_settled_is_not_settled_twice(monkeypatch):
    async def offered(_app):
        return [{"id": "l1", "date": "2026-12-08", "description": "Acme", "amount": -50.0, "sure": True,
                 "documents": [{"id": "b1", "kind": "bill", "number": "9", "party": "Acme", "date": "2026-12-01"}]}]

    wrote = []

    async def write(_app, entity, values, *_a, **k):
        wrote.append((entity, values.get("status"), k.get("record_id")))
        return {"id": "x"}

    from src.modules.apps import policy, records

    monkeypatch.setattr(B, "payments_to_confirm", offered)
    monkeypatch.setattr(records, "write_record", write)
    monkeypatch.setattr(policy, "require", lambda *_a: "editor")
    from types import SimpleNamespace

    got = await B.confirm_payments(SimpleNamespace(access={}), [{"id": "l1", "document": "b1"}, {"id": "l1", "document": "b1"},
                                                                {"id": "l2", "document": "b9"}], "u")
    assert got["settled"] == 1 and len(got["problems"]) == 2
    assert wrote == [("bills", "Paid", "b1"), ("bank_transactions", "Matched", "l1")]


def test_accounting_destinations_map_real_fields():
    from src.modules.apps.spec import TEMPLATES, parse
    from src.modules.files import starters
    from src.modules.files.packages import IN_ACCOUNTING, PACKAGES

    app = {e.name: {f.name for f in e.fields} for e in parse(dict(TEMPLATES["accounting"])).entities}
    for key, d in IN_ACCOUNTING.items():
        read = {f["name"] for f in starters.starter(PACKAGES[key]["starter"])["fields"]}
        assert set(d["map"]) | set(d.get("compose") or {}) | set(d["same"]) <= app[d["entity"]]
        assert set(d["map"].values()) | {p for ps in (d.get("compose") or {}).values() for p in ps} <= read
        assert {lk["from"] for lk in d["lookups"].values()} <= read


@pytest.mark.asyncio
async def test_the_same_bill_read_twice_is_one_bill():
    from types import SimpleNamespace

    from src.modules.apps.spec import TEMPLATES, parse
    from src.modules.files import pipeline
    from src.modules.files.packages import IN_ACCOUNTING

    rows = {"suppliers": [], "bills": []}

    class Records:
        @staticmethod
        async def list_records(_app, entity, *, filters=None, conditions=None, limit=100, **_):
            want = {k: v["value"] for k, v in (filters or {}).items()} | {c["field"]: c["value"] for c in conditions or []}
            return {"records": [r for r in rows[entity] if all(r.get(k) == v for k, v in want.items())][:limit]}

        @staticmethod
        async def write_record(_app, entity, values, _user):
            rows[entity].append({**values, "id": f"{entity}{len(rows[entity])}"})
            return rows[entity][-1]

        @staticmethod
        async def import_records(*_a):
            return None

    spec = parse(dict(TEMPLATES["accounting"]))
    app = SimpleNamespace(id="app", spec=spec.model_dump())
    dest, f = IN_ACCOUNTING["accounts_payable"], SimpleNamespace(id="f", user_id="u")

    async def read(supplier):
        ex = SimpleNamespace(result={"supplier_name": supplier, "invoice_number": "001", "invoice_date": "2026-12-01", "total": 10})
        return await pipeline._collect_mapped(app, dest, ex, {"line_items": {}}, f, "u", Records)

    first, again, other, other_again = await read("Acme"), await read("Acme"), await read("Beta"), await read("Beta")
    assert again["duplicate"] and again["record_id"] == first["record_id"]
    assert other["record_id"] != first["record_id"] and other_again["record_id"] == other["record_id"]
    assert [b["bill_number"] for b in rows["bills"]] == ["001", "001 (Beta)"]
