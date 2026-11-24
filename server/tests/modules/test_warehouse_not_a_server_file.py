"""Hosted Aicser: a warehouse source (recorded as duckdb) isn't a server file; a real DuckDB file still is."""

import pytest

from src.modules.data.services.multi_engine_query_service import MultiEngineQueryService


@pytest.mark.asyncio
async def test_warehouse_queries_are_not_refused_as_server_files(monkeypatch):
    monkeypatch.setattr("src.shared.datasource_target.private_targets_allowed", lambda: False)
    warehouse = {"id": "w", "type": "warehouse", "db_type": "duckdb",
                 "connection_config": {"source_kind": "lakehouse_gold", "warehouse_id": "x"}}
    assert await MultiEngineQueryService._refuse_private_target(warehouse) is None
    file_source = {"id": "f", "type": "database", "db_type": "duckdb", "connection_config": {"database": "/etc/x.duckdb"}}
    refused = await MultiEngineQueryService._refuse_private_target(file_source)
    assert refused and "can't be used on hosted" in refused["error"]
