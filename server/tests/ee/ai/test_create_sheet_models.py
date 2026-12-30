"""create_sheet builds real models: several sheets, cells and formulas, tables in any shape (records or a grid)."""
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from ee.modules.ai import agent_edit_tools as T


def test_tables_in_any_shape():
    grid = T._table_edits({"kind": "table", "rows": [["Item", "Jan"], ["Rent", 100], ["Total", "=SUM(B2:B2)"]]}, 1, 1)
    assert (1, 1, "Item") in grid or (1, 1, "'Item") in [(r, c, t) for r, c, t in grid] or any(t.endswith("Item") for _, _, t in grid)
    assert (3, 2, "=SUM(B2:B2)") in grid
    recs = T._table_edits([{"a": 1, "b": "x"}], 1, 1)
    assert (1, 1, "'a") in recs and (2, 1, "1") in recs or any(r == 2 and c == 1 for r, c, _ in recs)
    assert T._table_edits({"columns": ["n"], "rows": [[5]]}, 1, 1)[0] == (1, 1, "'n")


@pytest.mark.asyncio
async def test_a_budget_model_with_assumptions_and_reconciling_totals():
    saved = {}

    class DB:
        def add(self, wb):
            saved["wb"] = wb

        async def commit(self):
            pass

        async def refresh(self, wb):
            wb.id = uuid.uuid4()

    session = MagicMock()
    session.return_value.__aenter__ = AsyncMock(return_value=DB())
    session.return_value.__aexit__ = AsyncMock(return_value=False)
    caller = SimpleNamespace(user_id=str(uuid.uuid4()), organization_id=None, project_id=None)
    with patch("src.db.session.async_session", session):
        out = await T.create_sheet(caller, {"title": "Pharmacy budget", "sheets": [
            {"name": "Assumptions", "cells": [{"cell": "A1", "value": "Growth"}, {"cell": "B1", "value": 0.02}]},
            {"name": "Budget", "data": [["Month", "Revenue"], ["Jan", 1000], ["Feb", "=B2*(1+Assumptions!B1)"],
                                        ["Total", "=SUM(B2:B3)"], ["Check", "=B4-(B2+B3)"]]},
        ]})
    assert out["sheets"] == ["Assumptions", "Budget"] and not out["formula_errors"], out
    model = T._model(saved["wb"].doc)
    names = [s["name"] for s in model.get_worksheets_properties()]
    assert names == ["Assumptions", "Budget"]
    assert str(model.get_formatted_cell_value(1, 3, 2)).replace(",", "") == "1020"
    assert str(model.get_formatted_cell_value(1, 5, 2)) == "0"  # the check reconciles
