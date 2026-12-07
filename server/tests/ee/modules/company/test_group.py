"""Groups of companies: reserved matters on top of each company's own authority."""

from __future__ import annotations

import pytest

from src.core import authority as A
from src.modules.company import group as G


def test_reserved_matters_are_checked():
    with pytest.raises(G.GroupError):
        G.clean_reserved([{"area": "spaceships"}])
    with pytest.raises(G.GroupError):
        G.clean_reserved([{"area": "contracts", "above": -1}])
    with pytest.raises(G.GroupError):
        G.clean_reserved([{"area": "contracts", "decides": "manager"}])
    with pytest.raises(G.GroupError):
        G.clean_reserved([{"area": "contracts", "above": 5}, {"area": "contracts", "above": "5"}])
    assert G.clean_reserved([{"area": "contracts", "above": "1000000"}]) == [
        {"area": "contracts", "above": 1000000.0, "decides": "owner"}]


def test_applies_above_threshold_and_when_amount_unknown():
    reserved = G.clean_reserved([{"area": "contracts", "above": 1000}, {"area": "contracts", "above": 50000, "decides": "person:chair"},
                                 {"area": "access"}])
    assert G.applies(reserved, "contracts", 500) is None
    assert G.applies(reserved, "contracts", 2000)["decides"] == "owner"
    assert G.applies(reserved, "contracts", 90000)["decides"] == "person:chair"
    assert G.applies(reserved, "contracts", None)["decides"] == "person:chair"  # not knowing never lowers the bar
    assert G.applies(reserved, "access", 0)["area"] == "access"
    assert G.applies(reserved, "payments", 10 ** 9) is None


@pytest.fixture
def group_world(monkeypatch):
    found = {"value": {"id": "g", "role": "member", "parent_organization_id": "parent",
                       "reserved": G.clean_reserved([{"area": "contracts", "above": 1000}])}}

    async def find(_org):
        return found["value"]

    async def people(org, *, permission=None, role=None):
        if org == "parent" and role == "org_owner":
            return ["chair", "vice"]
        if org == "sub" and role == "org_owner":
            return ["ceo"]
        return []

    async def members(org):
        return {"parent": {"chair", "vice"}, "sub": {"ceo", "staff"}}.get(org, set())

    async def chart(_org, _user):
        return {"manager": None, "heads": []}

    monkeypatch.setattr(G, "find", find)
    monkeypatch.setattr(A, "_org_people", people)
    monkeypatch.setattr(A, "_members", members)
    monkeypatch.setattr(A, "_chart_reader", chart)
    monkeypatch.setattr(A, "_reserved_reader", G.reserved_deciders)
    return found


@pytest.mark.asyncio
async def test_reserved_matter_adds_the_group_on_top(group_world, monkeypatch):
    matrix = A.clean({"rules": [{"area": "contracts", "decides": "owner"}]})

    async def load(_org):
        return matrix

    monkeypatch.setattr(A, "load", load)
    d = await A.decide("sub", "staff", "contracts", 5000)
    assert d.groups == [["ceo"], ["chair", "vice"]] and d.reserved
    small = await A.decide("sub", "staff", "contracts", 500)
    assert small.groups == [["ceo"]] and not small.reserved


@pytest.mark.asyncio
async def test_reserved_applies_even_where_the_company_lets_the_asker_decide(group_world, monkeypatch):
    async def load(_org):
        return {"rules": [], "deputies": []}

    monkeypatch.setattr(A, "load", load)
    d = await A.decide("sub", "staff", "contracts", 5000)
    assert d.groups == [["chair", "vice"]]


@pytest.mark.asyncio
async def test_invited_company_isnt_bound_and_nobody_approves_their_own(group_world, monkeypatch):
    async def load(_org):
        return {"rules": [], "deputies": []}

    monkeypatch.setattr(A, "load", load)
    group_world["value"] = {**group_world["value"], "role": "invited"}
    assert not (await A.decide("sub", "staff", "contracts", 5000)).needed
    group_world["value"] = {**group_world["value"], "role": "member"}
    assert await G.reserved_deciders("sub", "chair", "contracts", 5000) == ["vice"]
