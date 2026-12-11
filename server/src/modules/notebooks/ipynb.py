"""Convert between Aicser notebooks and Jupyter's .ipynb format (nbformat 4).

SQL cells become code cells starting with the ``%%sql`` magic (the convention of JupySQL and
ipython-sql), with the data source kept in the cell's metadata, so a notebook round-trips
through Jupyter without losing which data each query reads. Outputs are exported only when asked
for: they are snapshots of data the reader may not be allowed to see.
"""

from __future__ import annotations

import html as _html
import re
import uuid
from typing import Any, Dict, List, Optional

from src.modules.notebooks.schemas import MAX_CELLS, MAX_HTML_CHARS, MAX_IMAGE_CHARS, MAX_OUTPUT_ROWS, MAX_OUTPUT_TEXT, MAX_SOURCE

_PNG = "data:image/png;base64,"
_TABLE = "application/vnd.aicser.table+json"  # a result table, so it comes back as one
_ANSI = re.compile(r"\x1b\[[0-9;]*m")


def _text(source: Any) -> str:
    if isinstance(source, list):
        return "".join(str(s) for s in source)
    return str(source or "")


def _outputs(out: Optional[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """A cell's saved result as Jupyter outputs."""
    if not out:
        return []
    text = out.get("text") or ""
    if out.get("kind") == "error":
        lines = text.split("\n")
        name, _, value = lines[-1].partition(": ")
        return [{"output_type": "error", "ename": name or "Error", "evalue": value, "traceback": lines}]
    found: List[Dict[str, Any]] = []
    if text:
        found.append({"output_type": "stream", "name": "stdout", "text": text})

    def show(data: Dict[str, Any]) -> None:
        found.append({"output_type": "display_data", "metadata": {}, "data": data})

    if out.get("html"):
        show({"text/html": out["html"]})
    if out.get("kind") == "table" and out.get("columns"):
        cols, rows = out["columns"], out.get("rows") or []

        def line(tag: str, values: List[Any]) -> str:
            return "<tr>" + "".join(f"<{tag}>{_html.escape('' if v is None else str(v))}</{tag}>" for v in values) + "</tr>"

        show({
            "text/html": f"<table><thead>{line('th', cols)}</thead><tbody>{''.join(line('td', r) for r in rows)}</tbody></table>",
            "text/plain": f"{out.get('row_count') or len(rows)} rows × {len(cols)} columns",
            _TABLE: {"columns": cols, "rows": rows, "row_count": out.get("row_count")},
        })
    if str(out.get("image") or "").startswith(_PNG):
        show({"image/png": out["image"][len(_PNG):]})
    return found


def _read_outputs(raw: Any) -> Optional[Dict[str, Any]]:
    """Jupyter outputs as one saved result: its text, rich output, first picture, table or error."""
    text: List[str] = []
    rich: List[str] = []
    got: Dict[str, Any] = {}
    for o in raw if isinstance(raw, list) else []:
        if not isinstance(o, dict):
            continue
        kind = o.get("output_type")
        if kind == "stream":
            text.append(_text(o.get("text")))
        elif kind == "error":
            lines = o.get("traceback") if isinstance(o.get("traceback"), list) else []
            said = _ANSI.sub("", "\n".join(str(x) for x in lines)) or f"{o.get('ename')}: {o.get('evalue')}"
            return {"kind": "error", "text": said[-MAX_OUTPUT_TEXT:]}
        elif kind in ("display_data", "execute_result"):
            data = o.get("data") if isinstance(o.get("data"), dict) else {}
            table = data.get(_TABLE)
            png = _text(data.get("image/png")).replace("\n", "")
            if isinstance(table, dict) and isinstance(table.get("columns"), list) and isinstance(table.get("rows"), list):
                count = table.get("row_count")
                got.update(kind="table", columns=[str(c) for c in table["columns"][:500]],
                           rows=[r for r in table["rows"] if isinstance(r, list)][:MAX_OUTPUT_ROWS],
                           row_count=count if isinstance(count, int) else None)
            elif png and "image" not in got and len(png) + len(_PNG) <= MAX_IMAGE_CHARS:
                got["image"] = _PNG + png
            elif data.get("text/html"):
                rich.append(_text(data["text/html"]))
            elif data.get("text/plain") and not png:
                text.append(_text(data["text/plain"]))
    said = "\n".join(t.rstrip("\n") for t in text if t.strip())[:MAX_OUTPUT_TEXT]
    if said:
        got["text"] = said
    shown = "\n".join(rich)
    if shown and len(shown) <= MAX_HTML_CHARS:
        got["html"] = shown
    if not got:
        return None
    got.setdefault("kind", "image" if got.get("image") else "text")
    return got


def to_ipynb(title: str, cells: List[Dict[str, Any]], *, outputs: bool = False) -> Dict[str, Any]:
    out = []
    for c in cells:
        kind = c.get("type")
        src = c.get("source") or ""
        meta: Dict[str, Any] = {"aicser": {"id": c.get("id"), "type": kind}}
        if c.get("name"):
            meta["aicser"]["name"] = c["name"]
        if kind == "markdown":
            out.append({"cell_type": "markdown", "metadata": meta, "source": src})
            continue
        if kind == "sql":
            meta["aicser"]["data_source_id"] = c.get("data_source_id")
            head = f"%%sql {c['name']} <<\n" if c.get("name") else "%%sql\n"
            src = head + src
        elif kind in ("chart", "pivot"):
            meta["aicser"]["chart"] = c.get("chart") or {}
            what = "Pivot table" if kind == "pivot" else "Chart"
            src = f"# {what} of {(c.get('chart') or {}).get('from') or 'a result'} (made in Aicser)"
        out.append({"cell_type": "code", "metadata": meta, "source": src,
                    "outputs": _outputs(c.get("output")) if outputs else [], "execution_count": None})
    return {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "title": title,
            "kernelspec": {"name": "python3", "display_name": "Python 3", "language": "python"},
            "language_info": {"name": "python"},
        },
        "cells": out,
    }


def from_ipynb(nb: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Cells of an .ipynb document, as Aicser cells with their saved results."""
    if not isinstance(nb, dict) or not isinstance(nb.get("cells"), list):
        raise ValueError("This isn't a Jupyter notebook (.ipynb) file.")
    cells: List[Dict[str, Any]] = []
    for raw in nb["cells"][:MAX_CELLS]:
        if not isinstance(raw, dict):
            continue
        src = _text(raw.get("source"))[:MAX_SOURCE]
        meta = (raw.get("metadata") or {}).get("aicser") or {}
        cell: Dict[str, Any] = {"id": uuid.uuid4().hex[:12]}
        if raw.get("cell_type") == "markdown":
            cell.update(type="markdown", source=src)
        elif raw.get("cell_type") == "code":
            first, _, rest = src.partition("\n")
            if first.strip().startswith("%%sql"):
                parts = first.split()
                name = parts[1] if len(parts) >= 3 and parts[2] == "<<" else meta.get("name")
                cell.update(type="sql", source=rest, name=name, data_source_id=meta.get("data_source_id"))
            elif meta.get("type") in ("chart", "pivot"):
                cell.update(type=meta["type"], source="", chart=meta.get("chart") or {})
            else:
                cell.update(type="python", source=src, name=meta.get("name"))
        else:
            continue  # raw cells carry nothing we can run or show
        if cell["type"] in ("sql", "python"):
            result = _read_outputs(raw.get("outputs"))
            if result:
                cell["output"] = result
        cells.append(cell)
    return cells
