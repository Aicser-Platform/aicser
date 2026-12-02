"""What an uploaded table file looks like inside: facts the AI plans with (files.profile)."""

from openpyxl import Workbook

from src.modules.files import profile


def test_a_clean_csv_is_one_table(tmp_path):
    path = tmp_path / "orders.csv"
    path.write_text("order_id,customer,total\n1,Ana,12.5\n2,Bo,8\n3,Chan,20\n", encoding="utf-8")
    out = profile.describe(str(path), "orders.csv")
    assert out["clean"] is True and "one table (3 columns)" in out["summary"]


def test_a_report_layout_and_two_tables_on_one_sheet_are_described(tmp_path):
    wb = Workbook()
    ws = wb.active
    ws.title = "P&L"
    ws.append(["Riverside Mart"])
    ws.append(["Profit and loss, Q3 2026"])
    ws.append([])
    ws.append(["Line", "Jul", "Aug", "Sep"])
    for row in (["Revenue", 100, 120, 130], ["Costs", 60, 70, 75], ["Profit", 40, 50, 55]):
        ws.append(row)
    ws.append([])
    ws.append(["Region", "Sales"])
    ws.append(["North", 10])
    ws2 = wb.create_sheet("Clean")
    ws2.append(["a", "b"])
    ws2.append([1, 2])
    ws2.append([3, 4])
    path = tmp_path / "report.xlsx"
    wb.save(path)
    out = profile.describe(str(path), "report.xlsx")
    assert out["clean"] is False
    pl = next(s for s in out["sheets"] if s["sheet"] == "P&L")
    assert pl["tables"] >= 2 and pl["title_rows_above_header"] >= 2
    assert "laid out as a report" in out["summary"] and "'Clean' is one table" in out["summary"]


def test_files_it_does_not_read_are_left_to_the_loader(tmp_path):
    assert profile.describe(str(tmp_path / "x.pdf"), "x.pdf") is None
