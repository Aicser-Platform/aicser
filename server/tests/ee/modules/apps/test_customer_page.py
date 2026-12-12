"""The customer's own page (customer_page.py): one email across the organization's apps, reached by a signed link;
coming bookings to move or cancel within the business's rules, and what is owed to pay."""

import time
from decimal import Decimal
from datetime import datetime, timedelta, timezone

import pytest

from src.modules.apps import customer_page as C
from src.modules.apps.records import AppError


def test_a_link_names_one_organization_and_one_email_and_expires():
    token = C.sign("org-1", " Dara@Example.com ")
    assert C.read(token) == ("org-1", "dara@example.com")
    body, sig = token.split(".")
    other = C.sign("org-2", "dara@example.com").split(".")[0]
    for bad in (f"{other}.{sig}", token[:-2] + "xx", "nonsense", ""):
        with pytest.raises(AppError, match="isn't valid"):
            C.read(bad)
    with pytest.raises(AppError, match="expired"):
        C.read(C.sign("org-1", "dara@example.com", days=1), now=time.time() + 2 * 86400)


# ── With a database ──────────────────────────────────────────────────────────────────────────

from tests.ee.modules.apps.test_platform import USER, _app, env  # noqa: E402,F401
from tests.ee.modules.apps.test_slots import _always_open  # noqa: E402


@pytest.fixture
def quiet(monkeypatch):
    from src.modules.apps import automations

    monkeypatch.setattr(automations, "kick", lambda *_a, **_k: None)


def _soon(days: int, hour: int = 10) -> str:
    t = (datetime.now(timezone.utc) + timedelta(days=days)).replace(hour=hour, minute=0, second=0, microsecond=0)
    return t.isoformat()


@pytest.mark.asyncio
async def test_the_page_shows_their_bookings_and_lets_them_move_or_cancel_only_their_own(env, monkeypatch, quiet):
    S, org, _ = env
    _always_open(monkeypatch)
    app = await _app(S, org, "bookings")
    svc = await S.write_record(app, "services", {"name": "Massage", "minutes": 60, "capacity": 1}, USER)
    mine = await S.write_record(app, "bookings", {"title": "Dara", "service": svc["id"], "starts_at": _soon(3),
                                                  "contact_email": "Dara@Example.com"}, USER)
    theirs = await S.write_record(app, "bookings", {"title": "Vanna", "service": svc["id"], "starts_at": _soon(4),
                                                    "contact_email": "vanna@example.com"}, USER)
    token = C.sign(org, "dara@example.com")

    page = await C.gather(org, "dara@example.com")
    assert [b["id"] for b in page["bookings"]] == [mine["id"]]
    assert page["bookings"][0]["can_cancel"] and page["bookings"][0]["can_move"]

    with pytest.raises(AppError, match="Not found"):
        await C.cancel(token, str(app.id), "bookings", theirs["id"])  # someone else's booking: it doesn't exist here
    with pytest.raises(AppError, match="Not found"):
        await C.cancel(C.sign(str(__import__("uuid").uuid4()), "dara@example.com"), str(app.id), "bookings", mine["id"])

    day = datetime.fromisoformat(_soon(5)).date()
    free = (await C.times(token, str(app.id), "bookings", mine["id"], day))["times"]
    assert free
    moved = await C.move(token, str(app.id), "bookings", mine["id"], free[0]["start"])
    assert datetime.fromisoformat(moved["start"]) == datetime.fromisoformat(free[0]["start"])
    with pytest.raises(AppError, match="isn't free"):
        await C.move(token, str(app.id), "bookings", mine["id"], theirs["starts_at"])

    assert (await C.cancel(token, str(app.id), "bookings", mine["id"]))["status"] == "Cancelled"
    assert (await C.gather(org, "dara@example.com"))["bookings"] == []  # a cancelled booking holds no time


@pytest.mark.asyncio
async def test_what_their_customer_record_owes_can_be_paid_from_the_page(env, monkeypatch, quiet):
    from src.modules.apps import payments as P

    S, org, _ = env
    app = await _app(S, org, "invoicing")
    monkeypatch.setattr(P, "async_session", __import__("src.db.session", fromlist=["x"]).async_session)
    await P.save_account(org, USER, "qr", "Bank QR", {"scheme": "KHQR", "qr_payload": "00020101021229370016"}, {})
    cust = await S.write_record(app, "customers", {"name": "Big C", "billing_email": "ap@bigc.example"}, USER)
    inv = await S.write_record(app, "invoices", {"number": "INV-9", "customer": cust["id"], "issued_on": "2027-01-05",
                                                 "currency": "USD", "status": "Sent"}, USER)
    await S.write_record(app, "invoice_lines", {"invoice": inv["id"], "description": "Work", "quantity": 1,
                                                "unit_price": "250"}, USER)
    page = await C.gather(org, "ap@bigc.example")
    assert [(o["id"], Decimal(o["amount"])) for o in page["owed"]] == [(inv["id"], Decimal("250"))]
    token = C.sign(org, "ap@bigc.example")
    assert "/pay/" in (await C.pay(token, str(app.id), "invoices", inv["id"]))["url"]
    with pytest.raises(AppError, match="Nothing is owed"):
        await C.pay(C.sign(org, "someone@else.example"), str(app.id), "invoices", inv["id"])


@pytest.mark.asyncio
async def test_staff_see_one_customer_across_apps_by_email_or_phone_and_only_apps_they_may_open(env, monkeypatch, quiet):
    S, org, _ = env
    _always_open(monkeypatch)
    crm = await _app(S, org, "bookings")
    other = await _app(S, org, "bookings")
    svc = await S.write_record(crm, "services", {"name": "Massage", "minutes": 60, "capacity": 1}, USER)
    client = await S.write_record(crm, "clients", {"name": "Dara", "email": "Dara@Example.com", "phone": "+855 12 345 678"}, USER)
    booked = await S.write_record(crm, "bookings", {"title": "Dara", "service": svc["id"], "starts_at": _soon(2),
                                                    "contact_email": "dara@example.com"}, USER)
    by_phone = await S.write_record(other, "clients", {"name": "Dara S.", "phone": "012 345 678"}, USER)
    hidden = await _app(S, org, "bookings")
    await S.write_record(hidden, "clients", {"name": "Dara", "email": "dara@example.com"}, USER)

    async def may_open(app):
        return str(app.id) != str(hidden.id)

    p = await C.profile(crm, "clients", client["id"], may_open)
    assert (p["email"], p["phone"]) == ("dara@example.com", "12345678")
    assert C._digits("+855 12 345 678") == C._digits("012 345 678") == "12345678" and C._digits("1234") == ""
    found = {(r["app_id"], r["id"]) for r in p["records"]}
    assert (str(other.id), by_phone["id"]) in found and (str(crm.id), client["id"]) in found
    assert all(r["app_id"] != str(hidden.id) for r in p["records"])  # an app they can't open isn't hinted at
    assert [b["id"] for b in p["bookings"]] == [booked["id"]]
