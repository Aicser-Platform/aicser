"""Values written to files people open in a spreadsheet program, as text.

A cell that starts with = + - @ (or a tab or line break) is read as a formula when the file is opened, so text someone
else typed — an app's public form, a customer name — could run one on the reader's computer. CSV cells get a leading
apostrophe, what spreadsheet programs themselves use for "this is text"; Excel files store the text as text.
Numbers, and text that only looks like one (-5, +12%, +855 12 345 678), are left alone.
"""

from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List

_HARMLESS = re.compile(r"[+-]?[\d\s.,()%/-]+")


def is_formula(value: Any) -> bool:
    return isinstance(value, str) and len(value) > 1 and value[0] in "=+-@\t\r\n" and not _HARMLESS.fullmatch(value)


def csv_cell(value: Any) -> Any:
    return f"'{value}" if is_formula(value) else value


def csv_row(values: Iterable[Any]) -> List[Any]:
    return [csv_cell(v) for v in values]


def csv_record(record: Dict[Any, Any]) -> Dict[Any, Any]:
    return {k: csv_cell(v) for k, v in record.items()}


def sheet_row(sheet: Any, values: Iterable[Any]) -> List[Any]:
    """Values for ``sheet.append``: text that looks like a formula becomes a text cell (openpyxl writes it as a formula)."""
    from openpyxl.cell import WriteOnlyCell

    out: List[Any] = []
    for v in values:
        if isinstance(v, str) and v.startswith("="):
            cell = WriteOnlyCell(sheet, value=v)
            cell.data_type = "s"
            out.append(cell)
        else:
            out.append(v)
    return out


def formulas_as_text(workbook: Any) -> None:
    """Every formula cell of a workbook made from data becomes the text it was made from."""
    for sheet in workbook.worksheets:
        for row in sheet.iter_rows():
            for cell in row:
                if cell.data_type == "f":
                    cell.data_type = "s"
