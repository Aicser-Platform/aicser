"""The schema draft people review before anything is saved (generate?dry_run=true): only metrics and
dimensions not defined yet, by name or by the same expression under another name."""

import asyncio

import src.db.session as db_session
from ee.modules.ai.services.semantic_layer_db import semantic_layer_db


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def fetchall(self):
        return self._rows


class _Session:
    def __init__(self, metrics, dimensions):
        self._by_table = {"semantic_metrics": metrics, "semantic_dimensions": dimensions}

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def get(self, *_a, **_k):
        return None

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        return _Rows(next(rows for table, rows in self._by_table.items() if table in sql))

    def add(self, _):  # pragma: no cover - a draft never saves
        raise AssertionError("draft must not save")

    async def commit(self):  # pragma: no cover
        raise AssertionError("draft must not save")


SCHEMA = {
    "tables": [
        {
            "name": "orders",
            "columns": [
                {"name": "id", "type": "INTEGER"},
                {"name": "amount", "type": "DOUBLE"},
                {"name": "status", "type": "VARCHAR"},
                {"name": "region", "type": "VARCHAR"},
                {"name": "created_at", "type": "TIMESTAMP"},
            ],
        }
    ]
}


def test_draft_skips_what_is_defined_by_name_or_expression_and_saves_nothing(monkeypatch):
    # "Revenue" is SUM(orders.amount) under another name; "status" is a defined dimension.
    session = _Session(metrics=[("revenue", "SUM( orders.amount )")], dimensions=[("status", "orders.status")])
    monkeypatch.setattr(db_session, "async_session", lambda: session)
    draft = asyncio.run(semantic_layer_db.draft_from_schema("ds1", SCHEMA))
    metric_exprs = {m["expression"].replace(" ", "").lower() for m in draft["metrics"]}
    dim_names = {d["name"] for d in draft["dimensions"]}
    assert "sum(orders.amount)" not in metric_exprs
    assert "status" not in dim_names
    assert "region" in dim_names
    assert any(d.get("category") == "time" for d in draft["dimensions"])
