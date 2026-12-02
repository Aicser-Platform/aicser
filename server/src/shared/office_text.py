"""Text from Office files without extra packages: PowerPoint slides (their XML) and Excel sheets
(openpyxl, already a dependency), for search and reading by the AI."""

from __future__ import annotations

import re
import zipfile
from typing import List, Tuple

from defusedxml import ElementTree as ET

from src.shared.safe_archive import check_archive

_A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
MAX_ROWS_PER_SHEET = 2000
MAX_COLS = 40


def _slide_number(name: str) -> int:
    m = re.search(r"(\d+)\.xml$", name)
    return int(m.group(1)) if m else 0


def _paragraphs(xml: bytes) -> List[str]:
    root = ET.fromstring(xml)
    out = []
    for p in root.iter(f"{_A}p"):
        text = "".join(t.text or "" for t in p.iter(f"{_A}t")).strip()
        if text:
            out.append(text)
    return out


def pptx_slides(path: str) -> List[Tuple[int, str]]:
    """(slide number, text) in slide order: the slide's paragraphs, then its speaker notes."""
    check_archive(path)
    with zipfile.ZipFile(path) as z:
        names = sorted((n for n in z.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)), key=_slide_number)
        notes = {_slide_number(n): n for n in z.namelist() if re.fullmatch(r"ppt/notesSlides/notesSlide\d+\.xml", n)}
        out = []
        for name in names:
            n = _slide_number(name)
            body = _paragraphs(z.read(name))
            text = "\n".join(body)
            if n in notes:
                extra = [p for p in _paragraphs(z.read(notes[n])) if not p.isdigit()]
                if extra:
                    text += "\n\nNotes: " + " ".join(extra)
            out.append((n, text))
        return out


def _cell(v) -> str:
    if v is None:
        return ""
    return str(v).replace("|", "\\|").replace("\n", " ").strip()


def xlsx_sheets(path: str) -> List[Tuple[str, str]]:
    """(sheet name, Markdown table) for each sheet; empty rows and columns dropped."""
    from openpyxl import load_workbook

    check_archive(path)
    wb = load_workbook(path, read_only=True, data_only=True)
    out = []
    try:
        for ws in wb.worksheets:
            rows = []
            for row in ws.iter_rows(values_only=True):
                cells = [_cell(v) for v in row[:MAX_COLS]]
                if any(cells):
                    rows.append(cells)
                if len(rows) >= MAX_ROWS_PER_SHEET:
                    break
            if not rows:
                continue
            width = max(len(r) for r in rows)
            keep = [i for i in range(width) if any(i < len(r) and r[i] for r in rows)]
            rows = [[r[i] if i < len(r) else "" for i in keep] for r in rows]
            lines = ["| " + " | ".join(rows[0]) + " |", "|" + "---|" * len(keep)]
            lines += ["| " + " | ".join(r) + " |" for r in rows[1:]]
            out.append((ws.title, "\n".join(lines)))
    finally:
        wb.close()
    return out
