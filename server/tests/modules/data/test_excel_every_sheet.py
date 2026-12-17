"""An Excel upload keeps every sheet, not only the first."""

import pandas as pd
import pytest

from src.modules.data.services.data_connectivity_service import DataConnectivityService


@pytest.mark.asyncio
async def test_every_sheet_of_a_workbook_becomes_a_table(tmp_path):
    path = tmp_path / "shop.xlsx"
    with pd.ExcelWriter(path, engine="openpyxl") as book:
        for name, rows in (("customers", 3), ("order items", 5), ("products", 2)):
            pd.DataFrame({"id": range(rows), "name": [f"{name} {i}" for i in range(rows)]}).to_excel(
                book, sheet_name=name, index=False)

    service = DataConnectivityService.__new__(DataConnectivityService)
    _, schema = await service._process_excel_file(str(path))

    assert {t["name"]: t["row_count"] for t in schema["tables"]} == {"customers": 3, "order items": 5, "products": 2}
    assert schema["total_rows"] == 10
