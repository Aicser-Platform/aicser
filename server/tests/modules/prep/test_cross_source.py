"""A recipe can combine tables from several connections — each read with the person's own access."""

import pyarrow as pa
import pytest
from fastapi import HTTPException

from src.modules.prep import service


@pytest.mark.asyncio
async def test_history_and_join_read_other_connections_as_the_person(monkeypatch):
    reads = []
    sources = {"dms": {"id": "dms", "name": "DMS"}, "sap": {"id": "sap", "name": "SAP"}}

    async def load(caller, source_id):
        if source_id not in sources:
            raise HTTPException(status_code=404, detail="Data source not found")
        return sources[source_id]

    async def run(caller, source, sql):
        reads.append((source["id"], sql))
        return {"columns": ["k"], "data": [{"k": 1}]}

    monkeypatch.setattr(service, "load_source_for", load)
    monkeypatch.setattr(service, "run_sql", run)
    monkeypatch.setattr(service, "_to_arrow", lambda r: pa.table({"k": [1]}))
    steps = [{"join": {"asset": "stock", "on": {"k": "k"}}},
             {"history": {"asset": "goods_receipt", "source": "sap", "on": {"k": "k"}, "as_of": {"d": "d"}}},
             {"join": {"asset": "stock", "source": "dms", "on": {"k": "k"}}}]
    out, assets = await service._load_assets(object(), sources["dms"], steps, 100)
    assert [r[0] for r in reads] == ["dms", "sap"]  # this connection's "stock" read once, SAP's table from SAP
    assert out[0]["join"]["asset"] == out[2]["join"]["asset"] and out[1]["history"]["asset"] != out[0]["join"]["asset"]
    assert len(assets) == 2

    with pytest.raises(HTTPException):
        await service._load_assets(object(), sources["dms"], [{"union": {"asset": "x", "source": "not-mine"}}], 10)
