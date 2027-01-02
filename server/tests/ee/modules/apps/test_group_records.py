"""Grouped totals for Ask ("deals by stage", "sales by month") read only what the person may read, and an admin can
keep assistants out of an app altogether."""
from __future__ import annotations

from contextlib import asynccontextmanager
from decimal import Decimal
from datetime import date
from types import SimpleNamespace
from typing import Any, Dict, List

import pytest

from src.modules.apps import policy, records as R, suites
from src.modules.apps.policy import Actor
from src.modules.authentication.delegated import acting_for_person, in_process_identity


def _app(access: Dict[str, Any] | None = None) -> Any:
    return SimpleNamespace(id="a1", name="CRM", spec=suites.CRM_SALES, schema_name="app_crm",
                           access=access or {"default_role": "viewer"}, storage=None)


class _Conn:
    def __init__(self, rows: List[Dict[str, Any]]):
        self.rows, self.sql, self.params = rows, "", {}

    async def execute(self, stmt: Any, params: Dict[str, Any]):
        self.sql, self.params = str(stmt), params
        rows = [SimpleNamespace(_mapping=r) for r in self.rows]
        return SimpleNamespace(all=lambda: rows)


def _patch(monkeypatch, rows: List[Dict[str, Any]]) -> _Conn:
    conn = _Conn(rows)

    @asynccontextmanager
    async def fake(_app):
        yield conn

    monkeypatch.setattr(R, "read_conn", fake)
    return conn


@pytest.mark.asyncio
async def test_deals_by_stage_sum_largest_first(monkeypatch):
    conn = _patch(monkeypatch, [{"g0": "Won", "m0": Decimal("1200.50"), "m1": 3}, {"g0": "Lost", "m0": None, "m1": 1}])
    out = await R.group_records(_app(), "deals", group_by=["stage"],
                                measures=[{"fn": "sum", "field": "amount"}, {"fn": "count"}])
    assert "GROUP BY g0" in conn.sql and "ORDER BY m0 DESC" in conn.sql and "sum(" in conn.sql
    assert out["rows"][0] == {"group": {"stage": "Won"}, "values": {"sum(amount)": 1200.5, "count": 3}}
    assert out["truncated"] is False and out["group_by"] == ["stage"]


@pytest.mark.asyncio
async def test_by_month_in_date_order(monkeypatch):
    conn = _patch(monkeypatch, [{"g0": date(2026, 11, 1), "m0": 4}])
    out = await R.group_records(_app(), "deals", group_by=["closed_on:month"])
    assert "date_trunc('month'" in conn.sql and "ORDER BY g0" in conn.sql
    assert out["rows"][0]["group"] == {"closed_on:month": "2026-11-01"}


@pytest.mark.asyncio
async def test_a_related_record_shows_its_title(monkeypatch):
    conn = _patch(monkeypatch, [])
    await R.group_records(_app(), "deals", group_by=["account"])
    assert "SELECT t." in conn.sql and "WHERE t.id =" in conn.sql


@pytest.mark.asyncio
async def test_a_related_record_keeps_its_id_when_rules_limit_it(monkeypatch):
    conn = _patch(monkeypatch, [])
    access = {"default_role": "viewer", "rules": {"accounts": {"read": "own"}}}
    await R.group_records(_app(access), "deals", group_by=["account"], actor=Actor(user_id="u1"))
    assert "SELECT t." not in conn.sql


@pytest.mark.asyncio
async def test_the_persons_row_rules_apply(monkeypatch):
    conn = _patch(monkeypatch, [])
    access = {"default_role": "viewer", "rules": {"deals": {"read": "own"}}}
    await R.group_records(_app(access), "deals", group_by=["stage"], actor=Actor(user_id="u1"))
    assert " WHERE " in conn.sql and "u1" in [str(v) for v in conn.params.values()]


@pytest.mark.asyncio
async def test_truncated_past_the_limit(monkeypatch):
    _patch(monkeypatch, [{"g0": str(i), "m0": i} for i in range(4)])
    out = await R.group_records(_app(), "deals", group_by=["stage"], limit=3)
    assert len(out["rows"]) == 3 and out["truncated"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize("kwargs", [
    {"group_by": ["nope"]},
    {"group_by": ["attachments"]},
    {"group_by": ["stage:month"]},
    {"measures": [{"fn": "sum", "field": "stage"}]},
    {"measures": [{"fn": "median", "field": "amount"}]},
    {"measures": [{"fn": "max", "field": "title"}]},
])
async def test_refuses_what_cannot_be_totalled(monkeypatch, kwargs):
    _patch(monkeypatch, [])
    with pytest.raises(R.AppError):
        await R.group_records(_app(), "deals", **kwargs)


@pytest.mark.asyncio
async def test_hidden_fields_cannot_be_grouped_or_summed(monkeypatch):
    _patch(monkeypatch, [])
    access = {"default_role": "viewer", "hidden_fields": {"deals": ["amount"]}}
    with pytest.raises(R.AppError):
        await R.group_records(_app(access), "deals", measures=[{"fn": "sum", "field": "amount"}], actor=Actor(user_id="u1"))


def test_assistants_switch_on_by_default_and_kept_when_off():
    assert policy.assistants_allowed({}) and policy.assistants_allowed(policy.normalize({}))
    off = policy.normalize({"assistants": False})
    assert off["assistants"] is False and not policy.assistants_allowed(off)
    assert "assistants" not in policy.normalize({"assistants": True})


def test_acting_for_person_only_inside_an_assistant_call():
    assert not acting_for_person()
    with in_process_identity("t"):
        assert acting_for_person()
    assert not acting_for_person()
