"""Delegation of authority: bands, who decides, escalation, segregation of duties, deputies, dual control."""

from __future__ import annotations

from datetime import date

import pytest

from src.core import authority as A

ORG = "org-1"
CHART = {
    "staff": {"manager": "lead", "heads": ["head_sales", "head_ops"]},
    "lead": {"manager": "head_sales", "heads": ["head_sales", "head_ops"]},
    "head_sales": {"manager": None, "heads": ["head_ops"]},
}
MEMBERS = {"staff", "lead", "head_sales", "head_ops", "owner1", "owner2", "admin1", "cfo"}


@pytest.fixture(autouse=True)
def org(monkeypatch):
    async def members(_org):
        return set(MEMBERS)

    async def people(_org, *, permission=None, role=None):
        if role == "org_owner":
            return ["owner1", "owner2"]
        if role == "finance_approver":
            return ["cfo"]
        if permission == "org:edit":
            return ["owner1", "owner2", "admin1"]
        return []

    async def chart(_org, user):
        return CHART.get(user, {"manager": None, "heads": []})

    monkeypatch.setattr(A, "_members", members)
    monkeypatch.setattr(A, "_org_people", people)
    monkeypatch.setattr(A, "_chart_reader", chart)
    A._cache.clear()
    yield
    A._cache.clear()


def _matrix(monkeypatch, raw):
    matrix = A.clean(raw)

    async def load(_org):
        return matrix

    monkeypatch.setattr(A, "load", load)
    return matrix


def test_clean_rejects_unknown_area_and_bad_decider():
    with pytest.raises(A.AuthorityError):
        A.clean({"rules": [{"area": "spaceships", "decides": "owner"}]})
    with pytest.raises(A.AuthorityError):
        A.clean({"rules": [{"area": "payments", "decides": "the boss"}]})
    with pytest.raises(A.AuthorityError):
        A.clean({"rules": [{"area": "payments", "decides": "owner", "also": "requester"}]})
    with pytest.raises(A.AuthorityError):
        A.clean({"rules": [{"area": "payments", "up_to": 10, "decides": "owner"},
                           {"area": "payments", "up_to": 10, "decides": "manager"}]})
    with pytest.raises(A.AuthorityError):
        A.clean({"deputies": [{"user_id": "a", "deputy_id": "b", "until": "soon"}]})


def test_band_by_amount_and_unknown_amount_takes_top():
    rules = A.clean({"rules": [{"area": "payments", "up_to": 1000, "decides": "requester"},
                               {"area": "payments", "up_to": 10000, "decides": "manager"},
                               {"area": "payments", "decides": "owner", "also": "role:finance_approver"}]})["rules"]
    assert A.band(rules, "payments", 500)["decides"] == "requester"
    assert A.band(rules, "payments", 1000)["decides"] == "requester"
    assert A.band(rules, "payments", 5000)["decides"] == "manager"
    assert A.band(rules, "payments", 10 ** 9)["decides"] == "owner"
    assert A.band(rules, "payments", None)["decides"] == "owner"
    assert A.band(rules, "contracts", 5) is None


@pytest.mark.asyncio
async def test_small_amount_and_unset_area_stay_with_requester(monkeypatch):
    _matrix(monkeypatch, {"rules": [{"area": "payments", "up_to": 1000, "decides": "requester"},
                                    {"area": "payments", "decides": "manager"}]})
    assert not (await A.decide(ORG, "staff", "payments", 200)).needed
    assert not (await A.decide(ORG, "staff", "contracts", 10 ** 6)).needed


@pytest.mark.asyncio
async def test_manager_then_department_head(monkeypatch):
    _matrix(monkeypatch, {"rules": [{"area": "payments", "up_to": 5000, "decides": "manager"},
                                    {"area": "payments", "decides": "department_head"}]})
    assert (await A.decide(ORG, "staff", "payments", 3000)).groups == [["lead"]]
    assert (await A.decide(ORG, "staff", "payments", 9000)).groups == [["head_sales"]]


@pytest.mark.asyncio
async def test_never_approves_own_request_and_escalates_to_owners(monkeypatch):
    _matrix(monkeypatch, {"rules": [{"area": "purchases", "decides": "department_head"}]})
    # head_sales's own department head chain is head_ops (the department above).
    assert (await A.decide(ORG, "head_sales", "purchases", 10)).groups == [["head_ops"]]
    # An owner asking: the other owner decides, never themselves.
    _matrix(monkeypatch, {"rules": [{"area": "purchases", "decides": "owner"}]})
    assert (await A.decide(ORG, "owner1", "purchases", 10)).groups == [["owner2"]]
    # Nobody on the chart: owners.
    _matrix(monkeypatch, {"rules": [{"area": "purchases", "decides": "manager"}]})
    assert (await A.decide(ORG, "cfo", "purchases", 10)).groups == [["owner1", "owner2"]]


@pytest.mark.asyncio
async def test_someone_who_left_is_skipped(monkeypatch):
    MEMBERS.discard("lead")
    try:
        _matrix(monkeypatch, {"rules": [{"area": "payments", "decides": "manager"}]})
        assert (await A.decide(ORG, "staff", "payments", 1)).groups == [["head_sales"]]
    finally:
        MEMBERS.add("lead")


@pytest.mark.asyncio
async def test_deputy_stands_in_until_date(monkeypatch):
    matrix = _matrix(monkeypatch, {"rules": [{"area": "payments", "decides": "manager"}],
                                   "deputies": [{"user_id": "lead", "deputy_id": "head_ops", "until": "2026-12-31"}]})
    assert await A.resolve(ORG, "staff", "manager", matrix, today=date(2026, 12, 6)) == ["head_ops"]
    assert await A.resolve(ORG, "staff", "manager", matrix, today=date(2027, 1, 1)) == ["lead"]


@pytest.mark.asyncio
async def test_dual_control_needs_two_different_people(monkeypatch):
    _matrix(monkeypatch, {"rules": [{"area": "contracts", "decides": "manager", "also": "role:finance_approver"}]})
    d = await A.decide(ORG, "staff", "contracts", 50000)
    assert d.groups == [["lead"], ["cfo"]]
    # Second decider overlaps the first: the second group falls back to owners not in the first.
    _matrix(monkeypatch, {"rules": [{"area": "contracts", "decides": "owner", "also": "admins"}]})
    d = await A.decide(ORG, "staff", "contracts", 50000)
    assert d.groups[0] == ["owner1", "owner2"]
    assert d.groups[1] == ["admin1"]
