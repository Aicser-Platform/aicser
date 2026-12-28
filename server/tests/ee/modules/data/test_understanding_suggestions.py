"""Suggested descriptions (names and counts only, checked answers), accepting them, and where a table came from."""

import json

import pytest

from ee.modules.ai import column_descriptions as cd
from src.modules.data.understanding import service


class _LLM:
    def __init__(self, reply):
        self.reply, self.prompts = reply, []

    async def generate_completion(self, prompt, **_):
        self.prompts.append(prompt)
        return {"success": True, "content": json.dumps(self.reply)}


@pytest.mark.asyncio
async def test_descriptions_skip_described_columns_and_keep_only_real_ones():
    llm = _LLM({"columns": {"amount": "Order value in the store currency.", "ghost": "Not a column", "id": "<b>x</b>"}})
    tables = [{"name": "orders", "columns": [{"name": "amount", "type": "DOUBLE"}, {"name": "id", "type": "INT"},
                                            {"name": "note", "type": "TEXT"}],
               "sample_data": [{"amount": 912.5, "note": "call Ana"}]}]
    out = await cd.suggest_descriptions(tables, {"orders.note": "Free text"}, source_name="Shop", llm=llm)
    assert out == {"orders.amount": "Order value in the store currency."}
    assert "note" not in llm.prompts[0].split("Columns:")[1].split("Write")[0]
    assert "912" not in llm.prompts[0] and "Ana" not in llm.prompts[0]  # never row values


@pytest.mark.asyncio
async def test_no_model_means_no_suggestions():
    class _Off:
        async def generate_completion(self, **_):
            return {"success": False, "error": "no model"}

    assert await cd.suggest_descriptions([{"name": "t", "columns": ["a"]}], {}, llm=_Off()) == {}


@pytest.mark.asyncio
async def test_accept_keeps_what_someone_wrote_meanwhile(monkeypatch):
    schema = {"business_metadata": {"column_descriptions": {"orders.id": "Mine"}},
              "understanding": {"descriptions": {"orders.id": "Order id", "orders.amount": "Value"},
                                "checks": [{"check": "unique"}, {"check": "not_null"}], "changes": {"x": 1}}}

    async def fake_update(_id, change):
        return change(schema)

    async def no_refresh(*_):
        return None

    monkeypatch.setattr(service, "_update_schema", fake_update)
    monkeypatch.setattr(service, "_refresh_caches", no_refresh)
    out = await service.accept("ds", descriptions=["*"], checks_done=[0], changes_seen=True)
    assert out["accepted"] == 1
    assert schema["business_metadata"]["column_descriptions"] == {"orders.id": "Mine", "orders.amount": "Value"}
    assert schema["understanding"]["descriptions"] == {}
    assert schema["understanding"]["checks"] == [{"check": "not_null"}]
    assert schema["understanding"]["changes"] is None


def test_origins_read_a_clean_copy_per_table_and_a_saved_result():
    tables = [{"name": "orders_clean"}, {"name": "customers"}]
    stored = {"prepared_from": {"data_source_id": "src", "tables": {
        "orders_clean": {"recipe_id": "r1", "source_table": "orders"}}}}
    assert service._origins(stored, tables) == ("src", [("orders_clean", "orders", "r1")])
    saved = {"derived_from": {"data_source_id": "src", "table": "orders"}}
    assert service._origins(saved, [{"name": "data"}]) == ("src", [("data", "orders", None)])
    assert service._origins({}, tables) == (None, [])


@pytest.mark.asyncio
async def test_without_a_queue_only_a_person_asking_runs_it_here(monkeypatch):
    import asyncio

    import arq

    async def no_redis(*_a, **_k):
        raise ConnectionError("no redis")

    ran = []

    async def fake_run(ds, reason):
        ran.append((ds, reason))

    monkeypatch.setattr(arq, "create_pool", no_redis)
    monkeypatch.setattr(service, "run_understanding", fake_run)
    await service.queue_understanding("ds9", "uploaded", defer_seconds=0)  # automatic: only ever queued
    await asyncio.sleep(0.05)
    assert ran == []
    await service.queue_understanding("ds9", "manual", defer_seconds=0, inline_fallback=True)
    await service.queue_understanding("ds9", "manual", defer_seconds=0, inline_fallback=True)  # on its way: not twice
    for _ in range(20):
        if ran:
            break
        await asyncio.sleep(0.01)
    assert ran == [("ds9", "manual")]
