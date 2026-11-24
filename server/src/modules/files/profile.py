"""What an uploaded table file looks like inside, in a few plain facts, for the AI to plan with.

Upload never fails because a file is untidy: the file is kept and loaded as well as the loader can. This
describes what it found — each sheet's size, whether it reads as one table (a header row over rows of the
same width) or a report laid out in cells (title rows, blocks, blank or repeated headers), how many tables a
sheet holds — so Auto can send work that needs cleaning to the Agent (sheet and Prepare tools) and every
answer knows what it's looking at. Facts only: what to do about them is the model's decision.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

MAX_ROWS = 120
MAX_SHEETS = 12


def _blocks(rows: List[List[Any]]) -> int:
    """Tables separated by blank rows (a sheet holding several)."""
    blocks, inside = 0, False
    for r in rows:
        filled = any(c not in (None, "") for c in r)
        if filled and not inside:
            blocks += 1
        inside = filled
    return blocks


def _grid(rows: List[List[Any]]) -> Dict[str, Any]:
    nonblank = [r for r in rows if any(c not in (None, "") for c in r)]
    if not nonblank:
        return {"empty": True}
    widths = [sum(1 for c in r if c not in (None, "")) for r in nonblank]
    width = max(widths)
    # The header: the first row filled almost across the widest row, with text labels.
    header_at = next((i for i, r in enumerate(nonblank)
                      if widths[i] >= max(2, width * 0.8) and sum(isinstance(c, str) for c in r if c not in (None, "")) >= widths[i] * 0.7), None)
    facts: Dict[str, Any] = {"rows_seen": len(nonblank), "columns": width, "tables": _blocks(rows)}
    if header_at is None:
        facts["header"] = "none found"
        return facts
    header = [c for c in nonblank[header_at] if c not in (None, "")]
    facts["title_rows_above_header"] = header_at
    facts["header"] = [str(c)[:40] for c in header[:12]]
    facts["duplicate_or_blank_headers"] = (len(nonblank[header_at]) - len({str(c).strip().lower() for c in nonblank[header_at]
                                                                          if c not in (None, "")})
                                            if len(nonblank[header_at]) else 0)
    body = nonblank[header_at + 1:]
    steady = sum(1 for r in body if sum(1 for c in r if c not in (None, "")) >= max(1, width * 0.5))
    facts["steady_rows_share"] = round(steady / len(body), 2) if body else 0
    return facts


def _is_table(f: Dict[str, Any]) -> bool:
    return (isinstance(f.get("header"), list) and f.get("title_rows_above_header", 1) == 0 and f.get("tables", 2) == 1
            and f.get("steady_rows_share", 0) >= 0.8 and not f.get("duplicate_or_blank_headers"))


def describe(path: str, name: str) -> Optional[Dict[str, Any]]:
    """{"clean": bool, "summary": str, "sheets": [...]}, or None for files this doesn't read."""
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    sheets: List[Dict[str, Any]] = []
    try:
        if ext in ("xlsx", "xlsm"):
            from openpyxl import load_workbook

            wb = load_workbook(path, read_only=True, data_only=True)
            try:
                for ws in wb.worksheets[:MAX_SHEETS]:
                    rows = [list(r) for r in ws.iter_rows(max_row=MAX_ROWS, values_only=True)]
                    sheets.append({"sheet": ws.title, **_grid(rows)})
            finally:
                wb.close()
        elif ext in ("csv", "tsv", "txt"):
            import csv

            with open(path, newline="", encoding="utf-8", errors="replace") as fh:
                sample = fh.read(65536)
            try:
                dialect = csv.Sniffer().sniff(sample.split("\n", 1)[0] + "\n" + "\n".join(sample.splitlines()[1:20]))
            except csv.Error:
                dialect = csv.excel_tab if ext == "tsv" else csv.excel
            rows = [list(r) for r in csv.reader(sample.splitlines()[:MAX_ROWS], dialect)]
            sheets.append({"sheet": name, **_grid(rows)})
        else:
            return None
    except Exception as exc:  # noqa: BLE001 - unreadable here: say so, the loader decides the rest
        return {"clean": False, "summary": f"{name}: its layout couldn't be read ({str(exc)[:80]}).", "sheets": []}
    sheets = [s for s in sheets if not s.get("empty")]
    untidy = [s for s in sheets if not _is_table(s)]
    parts = []
    for s in sheets:
        if _is_table(s):
            parts.append(f"'{s['sheet']}' is one table ({s['columns']} columns)")
            continue
        bits = []
        if s.get("header") == "none found":
            bits.append("no header row")
        if s.get("title_rows_above_header"):
            bits.append(f"{s['title_rows_above_header']} title row(s) above the header")
        if (s.get("tables") or 0) > 1:
            bits.append(f"{s['tables']} separate blocks")
        if s.get("duplicate_or_blank_headers"):
            bits.append("blank or repeated column names")
        if s.get("steady_rows_share", 1) < 0.8:
            bits.append("uneven rows (a report or form layout)")
        parts.append(f"'{s['sheet']}' is laid out as a report: " + ", ".join(bits))
    summary = f"{name} ({len(sheets)} sheet{'s' if len(sheets) != 1 else ''}): " + "; ".join(parts) + "." if parts else f"{name}: empty."
    return {"clean": not untidy and bool(sheets), "summary": summary[:1200], "sheets": sheets}


async def save_profile(data_source_id: str, profile: Dict[str, Any]) -> None:
    """Keep the description with the uploaded file's data source (connection_config.file_profile)."""
    from sqlalchemy import select
    from sqlalchemy.orm.attributes import flag_modified

    from src.db.session import async_session
    from src.modules.data.models import DataSource

    async with async_session() as db:
        source = (await db.execute(select(DataSource).where(DataSource.id == data_source_id))).scalar_one_or_none()
        if source is None:
            return
        config = dict(source.connection_config or {})
        config["file_profile"] = {"clean": profile.get("clean"), "summary": profile.get("summary")}
        source.connection_config = config
        flag_modified(source, "connection_config")
        await db.commit()


async def note_for(data_source_id: Optional[str]) -> str:
    """The stored description of an uploaded file's layout, when it isn't one clean table ("" otherwise)."""
    if not data_source_id:
        return ""
    from sqlalchemy import select

    from src.db.session import async_session
    from src.modules.data.models import DataSource

    try:
        async with async_session() as db:
            config = (await db.execute(select(DataSource.connection_config).where(DataSource.id == str(data_source_id)))).scalar()
    except Exception:  # noqa: BLE001
        return ""
    prof = (config or {}).get("file_profile") if isinstance(config, dict) else None
    if not isinstance(prof, dict) or prof.get("clean") is not False:
        return ""
    return str(prof.get("summary") or "")
