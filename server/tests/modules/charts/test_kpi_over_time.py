"""A KPI card with a sparkline: the number is the total of everything, the sparkline its latest months."""

import asyncio
import importlib
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import duckdb
import pytest

from src.modules.charts.models import Chart
from src.modules.charts.services.v2 import chart_service as C

importlib.import_module(
    "src.modules.dashboards.models"
)  # Chart's relationships name its classes

ROWS = "SELECT DATE '2024-01-15' + INTERVAL (i) MONTH AS d, CASE WHEN i < 12 THEN 1 ELSE 3 END AS n FROM range(20) t(i)"


@pytest.fixture
def run(monkeypatch):
    con = duckdb.connect()
    con.execute("CREATE SCHEMA public")
    con.execute(
        f"CREATE TABLE public.data AS SELECT d, 100 * n AS amt FROM ({ROWS}), range(3) r(k) WHERE k < n"
    )

    async def query(sql, *_a, **_k):
        got = con.execute(sql)
        names = [c[0] for c in got.description]
        return {
            "success": True,
            "data": [dict(zip(names, r)) for r in got.fetchall()],
            "columns": names,
        }

    monkeypatch.setattr(
        C,
        "get_multi_engine_query_service",
        lambda: SimpleNamespace(execute_query=query),
    )
    monkeypatch.setattr(
        "src.modules.data.services.project_scope.ensure_source_in_project", AsyncMock()
    )
    source = SimpleNamespace(
        id="s",
        type="file",
        db_type=None,
        format="csv",
        connection_config={},
        project_id=None,
        user_id=None,
        file_path="f",
        sample_data=None,
        schema={
            "columns": [
                {"name": "d", "type": "DATE"},
                {"name": "amt", "type": "BIGINT"},
            ]
        },
    )
    db = MagicMock()
    db.execute = AsyncMock(return_value=MagicMock(scalar_one_or_none=lambda: source))
    service = C.ChartService(db)

    def go(**query_part):
        base = {
            "tableName": "data",
            "x": "d",
            "xGrain": "month",
            "limit": 12,
            "sortBy": "x",
            "sortOrder": "asc",
        }
        chart = Chart(
            chart_type="stat",
            chart_query={**base, **query_part},
            chart_options={},
            data_source_id="s",
        )
        return asyncio.run(service.execute(chart))

    return go


def test_a_count_covers_every_row_and_the_sparkline_the_latest_months(run):
    out = run(aggregate="count")
    assert out["value"] == 12 * 1 + 8 * 3
    assert out["sparklineValues"] == [1, 1, 1, 1, 3, 3, 3, 3, 3, 3, 3, 3]
    assert str(out["x"][-1]).startswith("2025-08")
    assert (out["comparisonValue"], out["currentPeriodValue"]) == (3, 3)


def test_an_average_is_over_rows_not_over_months(run):
    out = run(yMetrics=[{"field": "amt", "aggregation": "avg"}])
    assert out["value"] == pytest.approx((12 * 100 + 24 * 300) / 36)


def test_the_latest_twelve_asked_for_newest_first_stay_a_window(run):
    assert run(aggregate="count", sortOrder="desc")["value"] == 4 * 1 + 8 * 3
