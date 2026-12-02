"""Notebook and workbook proposals run their queries before the person sees them."""

import pytest

from ee.modules.ai.surface_agent import dry_run as D


def test_queries_come_from_new_and_edited_sql_cells_and_live_ranges():
    hydration = {"notebook_cells": [{"id": "c1", "name": "sales", "cell_type": "sql", "data_source_id": "ds1"},
                                    {"id": "c2", "name": "notes", "cell_type": "markdown"}]}
    checked = {"add": [{"cell_type": "sql", "name": "top", "source": "SELECT 1", "data_source_id": "ds1"},
                       {"cell_type": "python", "name": "py", "source": "x = 1"}],
               "edit": [{"cell_id": "c1", "source": "SELECT 2"}, {"cell_id": "c2", "source": "text"}]}
    assert D.proposed_queries("notebook", checked, hydration) == [
        ("new cell top", "ds1", "SELECT 1"), ("cell sales", "ds1", "SELECT 2")]
    sheet = {"ranges": [{"name": "orders", "sql": "SELECT 3", "data_source_id": "ds2"}]}
    assert D.proposed_queries("sheet", sheet, {}) == [("live range orders", "ds2", "SELECT 3")]


@pytest.mark.asyncio
async def test_failures_carry_the_database_words_and_successes_the_result_shape(monkeypatch):
    import ee.modules.ai.governed_tools as G

    async def fake(caller, args):
        if "bad" in args["sql"]:
            raise RuntimeError('column "regoin" does not exist')
        assert caller.user_id == "u1" and args["limit"] == D.DRY_RUN_ROWS
        return {"columns": ["region", "total"], "rows": [], "row_count": 3, "truncated": False}

    monkeypatch.setattr(G, "run_query", fake)
    failures, ran = await D.dry_run({"user_id": "u1", "organization_id": "o1"},
                                    [("cell a", "ds", "SELECT bad"), ("cell b", "ds", "SELECT good")])
    assert failures == ['cell a: column "regoin" does not exist']
    assert ran == ["cell b: ran, 3 rows, columns region, total"]
    assert await D.dry_run({}, [("x", "ds", "SELECT 1")]) == ([], [])
