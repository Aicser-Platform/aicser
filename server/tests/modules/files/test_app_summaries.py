"""Column feet in app grids: which summaries each field type offers, and that only those reach SQL."""

import pytest

from src.modules.apps import records as R
from src.modules.apps.spec import FieldSpec


def test_kinds_follow_the_field_type():
    assert "sum" in R.summary_kinds(FieldSpec(name="amount", type="money"))
    assert "sum" not in R.summary_kinds(FieldSpec(name="due", type="date"))
    assert "max" in R.summary_kinds(FieldSpec(name="due", type="date"))
    assert R.summary_kinds(FieldSpec(name="name", type="text")) == ("filled", "empty", "unique", "percent_filled")


class _Row:
    def __init__(self, m):
        self._mapping = m


class _Conn:
    def __init__(self):
        self.sql = None

    async def execute(self, stmt, params):
        self.sql = str(stmt)
        return type("Res", (), {"one": lambda _self: _Row({"s0": 12.5, "s2": 3})})()


@pytest.mark.asyncio
async def test_only_offered_summaries_are_queried():
    known = {"amount": FieldSpec(name="amount", type="money"), "name": FieldSpec(name="name", type="text"),
             "secret": FieldSpec(name="secret", type="number")}
    conn = _Conn()
    out = await R._summaries(conn, "v", " WHERE deleted_at IS NULL", {}, known, {"secret"},
                             {"amount": "sum", "name": "sum", "secret": "sum", "missing": "sum"})
    assert out == {"amount": {"fn": "sum", "value": 12.5}}
    assert "sum(" in conn.sql and "secret" not in conn.sql and "name" not in conn.sql
