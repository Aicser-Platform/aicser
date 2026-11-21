"""Starting workbooks: common business sheets with their structure and working formulas, no data.

Each template is a list of sheets; each sheet is headers (label, width, number format) plus either
labelled rows (budgets, cash flow, P&L: a row per line, totals as formulas) or a table with a formula
per column filled down ``rows`` lines (trackers). Formulas keep empty rows blank (IF(x="","",…)), so a
new sheet shows no zeros and no made-up numbers. Built by the spreadsheet engine into a real workbook.
"""

from __future__ import annotations

from typing import Any, Callable, Dict, List, Optional

from src.modules.workbooks import engine

MONEY = "#,##0.00"
WHOLE = "#,##0"
PCT = "0.0%"
DATE = "yyyy-mm-dd"
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _col(n: int) -> str:
    """1 → A, 27 → AA."""
    s = ""
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


class _Sheet:
    def __init__(self, model: Any, index: int):
        self.m, self.i = model, index

    def put(self, row: int, col: int, value: Any, fmt: Optional[str] = None, bold: bool = False) -> None:
        if value is not None and value != "":
            self.m.set_user_input(self.i, row, col, str(value))
        if fmt or bold:
            st = self.m.get_cell_style(self.i, row, col)
            if fmt:
                st["num_fmt"] = fmt
            if bold:
                st["font"] = {**(st.get("font") or {}), "b": True}
            self.m.set_cell_style(self.i, row, col, st)

    def widths(self, widths: List[int]) -> None:
        for c, w in enumerate(widths, start=1):
            if w:
                self.m.set_column_width(self.i, c, w)


def _table(sh: _Sheet, columns: List[Dict[str, Any]], rows: int) -> None:
    """Headers in row 1 (frozen), then ``rows`` lines where formula columns are filled down."""
    for c, col in enumerate(columns, start=1):
        sh.put(1, c, col["label"], bold=True)
    sh.widths([col.get("width", 110) for col in columns])
    sh.m.set_frozen_rows_count(sh.i, 1)
    for r in range(2, rows + 2):
        for c, col in enumerate(columns, start=1):
            formula = col.get("formula")
            sh.put(r, c, formula.replace("{r}", str(r)) if formula else None, fmt=col.get("fmt"))


def _lines(sh: _Sheet, periods: List[str], layout: List[Dict[str, Any]], total: bool = True) -> None:
    """A row per line and a column per period. Line kinds: label (a heading), input (blank to fill),
    sum (of the inputs since the last label), formula ("{c}" is the column letter, "{row:key}" another
    line's row)."""
    sh.put(1, 1, "", bold=True)
    for c, p in enumerate(periods, start=2):
        sh.put(1, c, p, bold=True)
    if total:
        sh.put(1, len(periods) + 2, "Total", bold=True)
    sh.widths([200] + [90] * (len(periods) + (1 if total else 0)))
    sh.m.set_frozen_rows_count(sh.i, 1)
    sh.m.set_frozen_columns_count(sh.i, 1)
    rows: Dict[str, int] = {}
    block_start = 2
    for r, line in enumerate(layout, start=2):
        if line.get("key"):
            rows[line["key"]] = r
        kind = line.get("kind", "input")
        sh.put(r, 1, line["label"], bold=kind in ("label", "sum", "formula") and line.get("bold", True))
        if kind == "label":
            block_start = r + 1
            continue
        for c in range(2, len(periods) + 2):
            letter = _col(c)
            if kind == "sum":
                value = f"=SUM({letter}{block_start}:{letter}{r - 1})"
            elif kind == "formula":
                value = line["formula"].replace("{c}", letter).replace("{prev}", _col(c - 1))
                for key, row in rows.items():
                    value = value.replace("{row:" + key + "}", str(row))
                if c == 2 and line.get("first"):
                    value = line["first"]
            else:
                value = None
            sh.put(r, c, value, fmt=line.get("fmt", MONEY))
        if total and line.get("total", kind != "label"):
            last = _col(len(periods) + 1)
            sh.put(r, len(periods) + 2, line.get("total_formula", f"=SUM(B{r}:{last}{r})").replace("{r}", str(r)),
                   fmt=line.get("fmt", MONEY), bold=True)


def _budget(m: Any) -> None:
    sh = _Sheet(m, 0)
    m.rename_sheet(0, "Budget")
    layout = [{"label": "Income", "kind": "label"}] + [{"label": "", "kind": "input"} for _ in range(4)] + [
        {"label": "Total income", "kind": "sum", "key": "income"},
        {"label": "Expenses", "kind": "label"}] + [{"label": "", "kind": "input"} for _ in range(10)] + [
        {"label": "Total expenses", "kind": "sum", "key": "expenses"},
        {"label": "Net", "kind": "formula", "formula": "={c}{row:income}-{c}{row:expenses}"}]
    _lines(sh, MONTHS, layout)


def _cash_flow(m: Any) -> None:
    sh = _Sheet(m, 0)
    m.rename_sheet(0, "Cash flow")
    weeks = [f"Week {n}" for n in range(1, 14)]
    layout = [
        # Opening balance: typed for week 1; each later week opens with the week before's closing (set below).
        {"label": "Opening balance", "kind": "input", "key": "open", "total": False},
        {"label": "Cash in", "kind": "label"},
        {"label": "Customer receipts", "kind": "input"}, {"label": "Other receipts", "kind": "input"},
        {"label": "Total in", "kind": "sum", "key": "in"},
        {"label": "Cash out", "kind": "label"},
        {"label": "Payroll", "kind": "input"}, {"label": "Suppliers", "kind": "input"}, {"label": "Rent", "kind": "input"},
        {"label": "Tax", "kind": "input"}, {"label": "Loan repayments", "kind": "input"}, {"label": "Other", "kind": "input"},
        {"label": "Total out", "kind": "sum", "key": "out"},
        {"label": "Net cash flow", "kind": "formula", "key": "net", "formula": "={c}{row:in}-{c}{row:out}"},
        {"label": "Closing balance", "kind": "formula", "key": "close", "formula": "={c}{row:open}+{c}{row:net}", "total": False},
    ]
    _lines(sh, weeks, layout)
    close_row = 2 + len(layout) - 1
    for c in range(3, len(weeks) + 2):
        sh.put(2, c, f"={_col(c - 1)}{close_row}", fmt=MONEY)
    sh.put(2, 2, "", fmt=MONEY)


def _pnl(m: Any) -> None:
    sh = _Sheet(m, 0)
    m.rename_sheet(0, "Profit and loss")
    layout = [
        {"label": "Revenue", "kind": "input", "key": "rev", "bold": True},
        {"label": "Cost of sales", "kind": "input", "key": "cogs"},
        {"label": "Gross profit", "kind": "formula", "key": "gp", "formula": "={c}{row:rev}-{c}{row:cogs}"},
        {"label": "Gross margin", "kind": "formula", "fmt": PCT, "formula": '=IF({c}{row:rev}=0,"",{c}{row:gp}/{c}{row:rev})',
         "total_formula": '=IF(N{row:rev}=0,"",N{row:gp}/N{row:rev})'},
        {"label": "Operating expenses", "kind": "label"},
        {"label": "Salaries", "kind": "input"}, {"label": "Rent", "kind": "input"}, {"label": "Marketing", "kind": "input"},
        {"label": "Software", "kind": "input"}, {"label": "Other", "kind": "input"},
        {"label": "Total operating expenses", "kind": "sum", "key": "opex"},
        {"label": "Operating profit", "kind": "formula", "key": "op", "formula": "={c}{row:gp}-{c}{row:opex}"},
        {"label": "Operating margin", "kind": "formula", "fmt": PCT, "formula": '=IF({c}{row:rev}=0,"",{c}{row:op}/{c}{row:rev})',
         "total_formula": '=IF(N{row:rev}=0,"",N{row:op}/N{row:rev})'},
    ]
    rows = {}
    for r, line in enumerate(layout, start=2):
        if line.get("key"):
            rows[line["key"]] = r
    for line in layout:
        if "total_formula" in line:
            for key, row in rows.items():
                line["total_formula"] = line["total_formula"].replace("{row:" + key + "}", str(row))
    _lines(sh, MONTHS, layout)


def _summary(m: Any, name: str, lines: List[List[Any]]) -> None:
    m.new_sheet()
    idx = len(m.get_worksheets_properties()) - 1
    m.rename_sheet(idx, name)
    sh = _Sheet(m, idx)
    sh.widths([220, 140])
    for r, (label, formula, fmt) in enumerate(lines, start=1):
        sh.put(r, 1, label, bold=True)
        sh.put(r, 2, formula, fmt=fmt)


def _invoices(m: Any) -> None:
    m.rename_sheet(0, "Invoices")
    _table(_Sheet(m, 0), [
        {"label": "Invoice no.", "width": 110}, {"label": "Customer", "width": 180},
        {"label": "Issued", "fmt": DATE}, {"label": "Due", "fmt": DATE},
        {"label": "Amount", "fmt": MONEY}, {"label": "Paid", "fmt": MONEY},
        {"label": "Balance", "fmt": MONEY, "formula": '=IF(E{r}="","",E{r}-F{r})'},
        {"label": "Days overdue", "fmt": WHOLE, "formula": '=IF(OR(G{r}="",D{r}=""),"",IF(G{r}<=0,"",MAX(0,TODAY()-D{r})))'},
        {"label": "Status", "formula": '=IF(E{r}="","",IF(G{r}<=0,"Paid",IF(AND(D{r}<>"",TODAY()>D{r}),"Overdue","Open")))'},
    ], rows=200)
    _summary(m, "Summary", [
        ["Outstanding", "=SUM(Invoices!G2:G201)", MONEY],
        ["Overdue", '=SUMIF(Invoices!I2:I201,"Overdue",Invoices!G2:G201)', MONEY],
        ["Open invoices", '=COUNTIF(Invoices!I2:I201,"Open")+COUNTIF(Invoices!I2:I201,"Overdue")', WHOLE],
        ["Average days overdue", '=IFERROR(AVERAGE(Invoices!H2:H201),"")', "0.0"],
    ])


def _pipeline(m: Any) -> None:
    m.rename_sheet(0, "Deals")
    _table(_Sheet(m, 0), [
        {"label": "Deal", "width": 180}, {"label": "Account", "width": 160}, {"label": "Stage", "width": 110},
        {"label": "Amount", "fmt": MONEY}, {"label": "Probability", "fmt": PCT},
        {"label": "Weighted", "fmt": MONEY, "formula": '=IF(OR(D{r}="",E{r}=""),"",D{r}*E{r})'},
        {"label": "Expected close", "fmt": DATE}, {"label": "Owner", "width": 140}, {"label": "Next step", "width": 220},
    ], rows=200)
    stages = ["Lead", "Qualified", "Proposal", "Negotiation", "Won", "Lost"]
    _summary(m, "Summary", [["Pipeline (open)", '=SUM(Deals!D2:D201)-SUMIF(Deals!C2:C201,"Won",Deals!D2:D201)-SUMIF(Deals!C2:C201,"Lost",Deals!D2:D201)', MONEY],
                            ["Weighted", "=SUM(Deals!F2:F201)", MONEY]] + [
        [f"{s}: deals", f'=COUNTIF(Deals!C2:C201,"{s}")', WHOLE] for s in stages] + [
        ["Win rate", '=IFERROR(COUNTIF(Deals!C2:C201,"Won")/(COUNTIF(Deals!C2:C201,"Won")+COUNTIF(Deals!C2:C201,"Lost")),"")', PCT]])


def _timesheet(m: Any) -> None:
    m.rename_sheet(0, "Hours")
    _table(_Sheet(m, 0), [
        {"label": "Date", "fmt": DATE}, {"label": "Person", "width": 140}, {"label": "Project", "width": 160},
        {"label": "Task", "width": 200}, {"label": "Hours", "fmt": "0.00"}, {"label": "Billable (Yes/No)"},
        {"label": "Rate", "fmt": MONEY},
        {"label": "Amount", "fmt": MONEY, "formula": '=IF(OR(E{r}="",F{r}<>"Yes",G{r}=""),"",E{r}*G{r})'},
    ], rows=300)
    _summary(m, "Summary", [["Hours", "=SUM(Hours!E2:E301)", "0.00"],
                            ["Billable hours", '=SUMIF(Hours!F2:F301,"Yes",Hours!E2:E301)', "0.00"],
                            ["Billable share", '=IFERROR(B2/B1,"")', PCT], ["Billable amount", "=SUM(Hours!H2:H301)", MONEY]])


def _projects(m: Any) -> None:
    m.rename_sheet(0, "Tasks")
    _table(_Sheet(m, 0), [
        {"label": "Task", "width": 220}, {"label": "Owner", "width": 140}, {"label": "Start", "fmt": DATE},
        {"label": "Due", "fmt": DATE}, {"label": "Status (To do/Doing/Done)", "width": 170}, {"label": "% done", "fmt": PCT},
        {"label": "Days left", "fmt": WHOLE, "formula": '=IF(OR(D{r}="",E{r}="Done"),"",D{r}-TODAY())'},
        {"label": "Late", "formula": '=IF(G{r}="","",IF(G{r}<0,"Late",""))'},
    ], rows=200)


def _inventory(m: Any) -> None:
    m.rename_sheet(0, "Stock")
    _table(_Sheet(m, 0), [
        {"label": "SKU", "width": 110}, {"label": "Item", "width": 200}, {"label": "On hand", "fmt": WHOLE},
        {"label": "Reorder level", "fmt": WHOLE},
        {"label": "Reorder?", "formula": '=IF(C{r}="","",IF(C{r}<=D{r},"Yes","No"))'},
        {"label": "Unit cost", "fmt": MONEY},
        {"label": "Stock value", "fmt": MONEY, "formula": '=IF(OR(C{r}="",F{r}=""),"",C{r}*F{r})'},
    ], rows=300)
    _summary(m, "Summary", [["Stock value", "=SUM(Stock!G2:G301)", MONEY],
                            ["Items to reorder", '=COUNTIF(Stock!E2:E301,"Yes")', WHOLE]])


TEMPLATES: Dict[str, Dict[str, Any]] = {
    "budget": {"name": "Monthly budget", "group": "Finance", "description": "Income and expenses by month, totals and net",
               "build": _budget},
    "cash_flow": {"name": "13-week cash flow", "group": "Finance",
                  "description": "Opening balance, cash in and out by week, closing balance", "build": _cash_flow},
    "pnl": {"name": "Profit and loss", "group": "Finance", "description": "Revenue, cost of sales, margins and operating profit by month",
            "build": _pnl},
    "invoices": {"name": "Invoice tracker", "group": "Finance",
                 "description": "Balances, days overdue and status, with what's outstanding", "build": _invoices},
    "pipeline": {"name": "Sales pipeline", "group": "Sales", "description": "Deals by stage, weighted value and win rate",
                 "build": _pipeline},
    "timesheet": {"name": "Timesheet", "group": "Operations", "description": "Hours by person and project, billable amount",
                  "build": _timesheet},
    "projects": {"name": "Project tracker", "group": "Operations", "description": "Tasks, owners, due dates, days left and what's late",
                 "build": _projects},
    "inventory": {"name": "Inventory", "group": "Operations", "description": "Stock on hand, what to reorder and stock value",
                  "build": _inventory},
}


def catalog() -> List[Dict[str, str]]:
    return [{"key": k, "name": v["name"], "group": v["group"], "description": v["description"]} for k, v in TEMPLATES.items()]


def build(key: str, title: str, locale: str, tz: str) -> bytes:
    """A new workbook from a template (raises KeyError for an unknown one)."""
    spec = TEMPLATES[key]
    m = engine._ic().create(title[:120] or spec["name"], engine.locale_for(locale), engine.timezone_for(tz), engine.LANGUAGE)
    build_fn: Callable[[Any], None] = spec["build"]
    build_fn(m)
    m.evaluate()
    return bytes(m.to_bytes())
