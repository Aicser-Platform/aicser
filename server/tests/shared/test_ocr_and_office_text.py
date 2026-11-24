"""CPU OCR's reading order and engine choice, and Office text without extra packages."""

import zipfile

import pytest

from src.shared import ocr
from src.shared.office_text import pptx_slides, xlsx_sheets


def box(text, x0, y0, x1, y1, score=0.95):
    return {"text": text, "box": [x0, y0, x1, y1], "score": score}


def test_lines_come_back_in_reading_order_with_columns_as_tabs():
    lines = [box("Total", 20, 200, 90, 220), box("1,240.50", 400, 202, 480, 222),
             box("INVOICE", 20, 20, 140, 45), box("No. INV-2041", 160, 22, 300, 44)]
    assert ocr.lines_to_text(lines) == "INVOICE No. INV-2041\nTotal\t1,240.50"


@pytest.mark.asyncio
async def test_unclear_local_pages_go_to_the_vision_model_unless_local_only(monkeypatch):
    monkeypatch.delenv("OCR_ENDPOINT_URL", raising=False)
    monkeypatch.setattr(ocr, "_read_local_sync", lambda png: ocr.OcrPage(text="T0taI 1,24O", confidence=0.6, engine="local"))

    async def vision(png):
        return ocr.OcrPage(text="Total 1,240", confidence=1.0, engine="vision")

    monkeypatch.setattr(ocr, "_read_vision", vision)
    assert (await ocr.read_image(b"png")).engine == "vision"
    monkeypatch.setenv("OCR_ENGINE", "local")
    assert (await ocr.read_image(b"png")).engine == "local"
    monkeypatch.setenv("OCR_ENGINE", "auto")
    monkeypatch.setattr(ocr, "_read_local_sync", lambda png: ocr.OcrPage(text="Total 1,240", confidence=0.97, engine="local"))
    assert (await ocr.read_image(b"png")).engine == "local"  # clear pages stay on the CPU


def test_powerpoint_slides_and_notes_in_order(tmp_path):
    a = "http://schemas.openxmlformats.org/drawingml/2006/main"
    slide = lambda *ps: (f'<p:sld xmlns:p="x" xmlns:a="{a}"><a:p><a:r><a:t>' + "</a:t></a:r></a:p><a:p><a:r><a:t>".join(ps)
                         + "</a:t></a:r></a:p></p:sld>")
    path = tmp_path / "deck.pptx"
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("ppt/slides/slide2.xml", slide("Revenue", "Up 12%"))
        z.writestr("ppt/slides/slide1.xml", slide("Q3 review"))
        z.writestr("ppt/notesSlides/notesSlide2.xml", slide("Say the number first", "2"))
    assert pptx_slides(str(path)) == [(1, "Q3 review"), (2, "Revenue\nUp 12%\n\nNotes: Say the number first")]


def test_workbook_sheets_become_markdown_tables(tmp_path):
    pytest.importorskip("openpyxl")
    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.title = "Prices"
    ws.append(["Item", None, "Price"])
    ws.append(["Tea | green", None, 2.5])
    path = tmp_path / "p.xlsx"
    wb.save(path)
    assert xlsx_sheets(str(path)) == [("Prices", "| Item | Price |\n|---|---|\n| Tea \\| green | 2.5 |")]


def _box(text, x0, y0, x1, y1, score=0.95):
    return {"text": text, "box": [x0, y0, x1, y1], "score": score}


def test_side_by_side_receipts_are_read_one_after_the_other():
    from src.shared import ocr

    left = [_box("ABA BANK", 100, 560, 330, 590), _box("APV:", 90, 820, 130, 840), _box("693906", 300, 820, 360, 840),
            _box("TRANSACTION AMOUNT:", 90, 935, 240, 955), _box("2.44 USD", 290, 935, 350, 955)]
    right = [_box("TotalEnergies", 550, 545, 655, 570), _box("COMMERCIAL INVOICE", 525, 860, 735, 885),
             _box("TOTAL AMOUNT", 430, 1140, 575, 1160), _box("2.44 $", 820, 1140, 870, 1160)]
    strip = [_box("ABAVABAVABA", 352, 520, 374, 900)]  # security text down the slip's edge
    text = ocr.lines_to_text(left + right + strip)
    first, second = text.split("\n\n")
    assert "APV:\t693906" in first and "TotalEnergies" not in first
    assert second.startswith("TotalEnergies") and "ABAVABA" not in text


def test_a_title_across_a_table_keeps_its_columns_together():
    from src.shared import ocr

    lines = [_box("TotalEnergies Marketing Cambodia Co., Ltd.", 100, 10, 700, 40)]
    for i in range(6):
        y = 60 + i * 30
        lines += [_box(f"Item {i}", 100, y, 300, y + 20), _box(f"{i}.00", 600, y, 700, y + 20)]
    text = ocr.lines_to_text(lines)
    assert "\n\n" not in text and "Item 0\t0.00" in text


def test_escalation_looks_past_a_good_average(monkeypatch):
    from src.shared import ocr

    good = [_box("x" * 40, 0, i * 20, 400, i * 20 + 15, 0.97) for i in range(10)]
    page = ocr.OcrPage(text="ok", confidence=0.93, engine="local", lines=good)
    monkeypatch.delenv("OCR_LANGUAGES", raising=False)
    assert not ocr.needs_better_reader(page)
    unclear = good + [_box("GBRSAUU ANABAVOV" * 4, 0, 300, 400, 315, 0.55)]
    assert ocr.needs_better_reader(ocr.OcrPage(text="ok", confidence=0.91, engine="local", lines=unclear))
    stray = ocr.OcrPage(text="Price 记 2.44", confidence=0.93, engine="local", lines=good)
    assert ocr.needs_better_reader(stray)
    monkeypatch.setenv("OCR_LANGUAGES", "en,km")  # Khmer documents: any unclear line escalates
    one_low = good + [_box("Anns", 0, 300, 40, 315, 0.53)]
    assert ocr.needs_better_reader(ocr.OcrPage(text="ok", confidence=0.93, engine="local", lines=one_low))


def test_a_price_list_keeps_each_item_with_its_price():
    """Live (OCR bench): a two-column price list came out as all names, then all prices."""
    names = ["Cooking oil", "Fish sauce", "Soap", "Fresh milk", "Rice 5kg", "Green tea"]
    lines = []
    for i, (name, price) in enumerate(zip(names, ["3.75", "3.75", "3.75", "2.00", "1.25", "៛4,500"])):
        y = 100 + i * 40
        lines.append({"text": name, "box": [20, y, 20 + 12 * len(name), y + 24], "score": 0.99})
        lines.append({"text": price, "box": [600, y, 660, y + 24], "score": 0.99})
    text = ocr.lines_to_text(lines)
    assert text.splitlines()[0] == "Cooking oil\t3.75" and "Green tea\t៛4,500" in text
