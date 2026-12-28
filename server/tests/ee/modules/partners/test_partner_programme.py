"""Partner programme: who may do what, how commission is counted, and that a client chooses its partner itself."""

import inspect
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest

from ee.modules.partners import router as R
from ee.modules.partners import service as S

NOW = datetime(2027, 3, 1, tzinfo=timezone.utc)


def test_commission_counts_each_currency_and_holds_recent_payments():
    pays = [
        {"amount": 100, "currency": "usd", "paid_at": NOW - timedelta(days=45)},
        {"amount": 50, "currency": "USD", "paid_at": NOW - timedelta(days=5)},
        {"amount": 400000, "currency": "KHR", "paid_at": NOW - timedelta(days=60)},
    ]
    out = S.commission_of(pays, 20, now=NOW)
    assert out["USD"] == {"paid": 150.0, "returned": 0.0, "commission": 30.0, "payable": 20.0}
    assert out["KHR"]["payable"] == 80000.0


def test_money_returned_comes_off_at_once_and_can_leave_a_balance_to_carry():
    pays = [
        {"amount": 100, "currency": "USD", "paid_at": NOW - timedelta(days=45)},
        {"amount": -100, "currency": "USD", "paid_at": NOW - timedelta(days=1)},  # refunded yesterday
        {"amount": 50, "currency": "USD", "paid_at": NOW - timedelta(days=2)},  # still on hold
    ]
    out = S.commission_of(pays, 20, now=NOW)
    assert out["USD"]["returned"] == 100.0 and out["USD"]["commission"] == 10.0
    assert out["USD"]["payable"] == 0.0  # the refund came off before the new payment cleared the hold
    paid_out_already = S.commission_of(pays[1:], 20, now=NOW)  # its first payment's commission went out last month
    assert paid_out_already["USD"]["payable"] == -20.0


def test_terms_come_from_settings_within_bounds(monkeypatch):
    monkeypatch.setenv("PARTNER_COMMISSION_PCT", "90")
    assert S.commission_pct() == 50.0
    monkeypatch.setenv("PARTNER_COMMISSION_PCT", "nonsense")
    assert S.commission_pct() == 20.0
    monkeypatch.setenv("PARTNER_COMMISSION_MONTHS", "0")
    assert S._window("2027-01-01T00:00:00+00:00") is None  # as long as the client pays
    monkeypatch.setenv("PARTNER_COMMISSION_MONTHS", "12")
    assert S._window("2027-01-01T00:00:00+00:00").date().isoformat() == "2028-01-01"
    monkeypatch.setenv("PARTNER_APPROVAL", "manual")
    assert not S.auto_approve()


def test_codes_are_easy_to_read_aloud():
    code = S._new_code()
    assert len(code) == 8 and not set(code) & set("01IO")


def test_partner_details_shown_are_only_the_public_ones():
    shown = S.public({"status": "approved", "code": "ABCDEFGH", "name": "Kampot Books", "note": "private", "website": "x"})
    assert set(shown) == {"status", "code", "name", "commission_pct", "applied_at", "approved_at"}


@pytest.mark.asyncio
async def test_a_client_cannot_choose_an_unknown_code_or_itself():
    with patch.object(S, "find", AsyncMock(return_value=None)):
        with pytest.raises(S.PartnerError):
            await S.attach("org-1", "u-1", "NOPE1234")
    with patch.object(S, "find", AsyncMock(return_value={"organization_id": "org-1", "name": "Me"})):
        with pytest.raises(S.PartnerError):
            await S.attach("org-1", "u-1", "SELF1234")


@pytest.mark.asyncio
async def test_short_codes_are_not_looked_up():
    assert await S.find(" ab ") is None


@pytest.mark.asyncio
async def test_applying_needs_a_name():
    with pytest.raises(S.PartnerError):
        await S.apply("org-1", "u-1", " ")


def _required(fn):
    return inspect.getsource(fn).split("async def")[0]


@pytest.mark.parametrize("fn,perm", [
    (R.get_programme, "org:view_billing"), (R.apply_partner, "org:manage_billing"),
    (R.get_my_partner, "org:view_billing"), (R.choose_partner, "org:manage_billing"),
    (R.remove_partner, "org:manage_billing"),
])
def test_each_route_names_its_permission(fn, perm):
    assert f'require_permission("{perm}"' in _required(fn)


def test_every_route_has_a_policy():
    from ee.modules.partners.tool_policy import ROUTES

    names = {r.endpoint.__name__ for r in R.router.routes}
    assert {f"partners.{n}" for n in names} == set(ROUTES)


@pytest.mark.asyncio
async def test_staff_changes_are_checked():
    with pytest.raises(S.PartnerError):
        await S.operator_update("org-1", "staff", status="vip")
    with pytest.raises(S.PartnerError):
        await S.operator_update("org-1", "staff", pct=75)


@pytest.mark.asyncio
async def test_a_payout_never_exceeds_what_is_payable():
    owed = {"totals": {"USD": {"balance": 40.0}}}
    owed["partner"] = {"status": "approved"}
    with patch.object(S, "_statement", AsyncMock(return_value=owed)):
        with pytest.raises(S.PartnerError):
            await S.operator_payout("org-1", "staff", 40.01, "usd", "TX-1")
        with pytest.raises(S.PartnerError):
            await S.operator_payout("org-1", "staff", 10, "KHR", "TX-2")  # nothing payable in that currency


@pytest.mark.asyncio
async def test_no_payout_below_the_minimum_or_to_a_paused_partner(monkeypatch):
    monkeypatch.setenv("PARTNER_MIN_PAYOUT", "50")
    small = {"partner": {"status": "approved"}, "totals": {"USD": {"balance": 30.0}}}
    with patch.object(S, "_statement", AsyncMock(return_value=small)):
        with pytest.raises(S.PartnerError, match="minimum"):
            await S.operator_payout("org-1", None, 30, "USD", "TX-3", staff_name="console: A")
    paused = {"partner": {"status": "suspended"}, "totals": {"USD": {"balance": 500.0}}}
    with patch.object(S, "_statement", AsyncMock(return_value=paused)):
        with pytest.raises(S.PartnerError, match="approved"):
            await S.operator_payout("org-1", None, 100, "USD", "TX-4")


def test_staff_routes_go_through_the_staff_gate():
    for fn in (R.operator_partners, R.operator_partner, R.operator_update_partner, R.operator_record_payout):
        assert "await _staff(request, current_token)" in inspect.getsource(fn)


def _request(headers):
    from starlette.requests import Request

    return Request({"type": "http", "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()]})


@pytest.mark.asyncio
async def test_the_license_console_signs_in_with_the_staff_token_only(monkeypatch):
    from fastapi import HTTPException

    from src.core.config import settings

    token = "s" * 40
    monkeypatch.setattr(settings, "LICENSE_ADMIN_TOKEN", token)
    with patch("src.core.deployment_mode.is_self_host_deployment", lambda: False):
        staff, name = await R._staff(_request({"X-Aicser-Staff-Token": token, "X-Aicser-Staff-Name": "dara@aicser"}), None)
        assert staff is None and name == "console: dara@aicser"
        for bad in ("wrong", ""):
            with pytest.raises(HTTPException) as e:
                await R._staff(_request({"X-Aicser-Staff-Token": bad} if bad else {}), None)
            assert e.value.status_code == 404
    monkeypatch.setattr(settings, "LICENSE_ADMIN_TOKEN", "short")
    with patch("src.core.deployment_mode.is_self_host_deployment", lambda: False):
        with pytest.raises(HTTPException):
            await R._staff(_request({"X-Aicser-Staff-Token": "short"}), None)
