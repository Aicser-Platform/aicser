"""OCR bench: how well each reader reads business documents, in English, Khmer and both, clean and degraded.

    python -m src.shared.ocr.bench [--engines local,vision] [--n 36] [--json out.json] [--markdown out.md] [--save-pages DIR]

Pages are rendered in headless Chromium (correct Khmer shaping, open-licence Google Fonts: Noto Sans Khmer,
Kantumruy Pro, Battambang, Noto Sans), so the exact text on each page is known. Six kinds of document a small
business reads (receipt, invoice with a table, letter, form, price list, notice) x English / Khmer / mixed x clean /
degraded (a slight tilt, blur and a low-quality JPEG, as from a phone). Each engine reads every page through the same
entry points the product uses (src/shared/ocr); the score is the character error rate (edit distance / reference
length, whitespace ignored), overall and for Khmer and Latin characters separately, plus seconds per page.

Seeded: the same pages every run, so engines (and a fine-tuned recogniser) are compared on equal terms.
"""

from __future__ import annotations

import argparse
import asyncio
import io
import json
import random
import time
from dataclasses import asdict, dataclass, field
from typing import Dict, List, Optional, Tuple

FONTS = ("https://fonts.googleapis.com/css2?family=Noto+Sans+Khmer:wght@400;700&family=Kantumruy+Pro:wght@400;700"
         "&family=Battambang:wght@400;700&family=Noto+Sans:wght@400;700&display=block")
KHMER_FONTS = ("Noto Sans Khmer", "Kantumruy Pro", "Battambang")
KINDS = ("receipt", "invoice", "letter", "form", "price_list", "notice")
LANGS = ("en", "km", "mixed")

ITEMS = {
    "en": ["Rice 5kg", "Fish sauce", "Palm sugar", "Green tea", "Coffee beans", "Cooking oil", "Eggs (10)", "Noodles",
           "Soap", "Water 1.5L", "Fresh milk", "Chicken"],
    "km": ["អង្ករ ៥គីឡូ", "ទឹកត្រី", "ស្ករត្នោត", "តែបៃតង", "គ្រាប់កាហ្វេ", "ប្រេងឆា", "ពងមាន់ ១០", "មី", "សាប៊ូ",
           "ទឹកសុទ្ធ ១.៥លីត្រ", "ទឹកដោះគោស្រស់", "សាច់មាន់"],
}
SHOPS = {"en": ["Riverside Mart", "Golden Rice Shop", "Mekong Fresh"], "km": ["ផ្សារទំនើបមាត់ទន្លេ", "ហាងអង្ករមាស", "មេគង្គស្រស់"]}
SENTENCES = {
    "en": ["Thank you for your order.", "Payment is due within 30 days of the invoice date.",
           "Please keep this receipt for returns.", "Our shop is open every day from 7am to 9pm.",
           "Deliveries to Siem Reap now take one day.", "Contact us if any item is missing or damaged."],
    "km": ["សូមអរគុណសម្រាប់ការបញ្ជាទិញរបស់អ្នក។", "ការទូទាត់ត្រូវធ្វើក្នុងរយៈពេល ៣០ ថ្ងៃ គិតពីថ្ងៃចេញវិក្កយបត្រ។",
           "សូមរក្សាបង្កាន់ដៃនេះទុកសម្រាប់ការប្តូរទំនិញ។", "ហាងយើងបើករៀងរាល់ថ្ងៃ ពីម៉ោង ៧ ព្រឹក ដល់ម៉ោង ៩ យប់។",
           "ការដឹកជញ្ជូនទៅសៀមរាប ឥឡូវចំណាយពេលមួយថ្ងៃ។", "សូមទាក់ទងមកយើង ប្រសិនបើទំនិញណាមួយបាត់ ឬខូច។"],
}
KM_DIGITS = str.maketrans("0123456789", "០១២៣៤៥៦៧៨៩")


@dataclass
class Page:
    id: str
    kind: str
    lang: str
    degraded: bool
    font: str
    html: str
    truth: str


@dataclass
class Reading:
    page: str
    engine: str
    cer: float
    cer_khmer: Optional[float]
    cer_latin: Optional[float]
    seconds: float
    error: Optional[str] = None


@dataclass
class EngineReport:
    engine: str
    pages: int
    cer: float
    cer_khmer: Optional[float]
    cer_latin: Optional[float]
    by_lang: Dict[str, float] = field(default_factory=dict)
    by_condition: Dict[str, float] = field(default_factory=dict)
    seconds_per_page: float = 0.0
    failures: int = 0


def _pick(rng: random.Random, lang: str, pool: Dict[str, List[str]], k: int) -> List[str]:
    if lang == "mixed":
        return [rng.choice(pool["km" if i % 2 else "en"]) for i in range(k)]
    return rng.sample(pool[lang], k)


def _num(rng: random.Random, lang: str, value: float) -> str:
    text = f"{value:,.2f}"
    return text.translate(KM_DIGITS) if lang == "km" and rng.random() < 0.5 else text


def _doc(kind: str, lang: str, rng: random.Random) -> Tuple[List[str], str]:
    """(lines of truth, inner HTML)."""
    shop = rng.choice(SHOPS["km" if lang == "km" else "en"])
    lines: List[str] = []
    html: List[str] = []

    def line(text: str, tag: str = "div", style: str = "") -> None:
        lines.append(text)
        html.append(f'<{tag} style="{style}">{text}</{tag}>')

    if kind in ("receipt", "invoice", "price_list"):
        line(shop, "h2", "margin:0 0 6px")
        if kind == "invoice":
            line(("វិក្កយបត្រ" if lang == "km" else "INVOICE") + f" #{rng.randint(1000, 9999)}", "div", "font-weight:700")
        line(f"2026-{rng.randint(1, 12):02d}-{rng.randint(1, 28):02d}")
        total = 0.0
        rows = []
        for item in _pick(rng, lang, ITEMS, rng.randint(4, 7)):
            qty, price = rng.randint(1, 9), rng.choice([0.5, 1.25, 2.0, 3.75, 4.5, 12.0, 25.0])
            total += qty * price
            cells = [item, str(qty), _num(rng, lang, price)] if kind != "price_list" else [item, _num(rng, lang, price)]
            lines.append(" ".join(cells))
            rows.append("<tr>" + "".join(f"<td>{c}</td>" for c in cells) + "</tr>")
        border = "border-collapse:collapse;width:100%" + (";border:1px solid #333" if kind == "invoice" else "")
        cell = "td{padding:3px 8px;" + ("border:1px solid #333" if kind == "invoice" else "") + "}"
        html.append(f"<style>{cell}</style><table style='{border}'>{''.join(rows)}</table>")
        if kind != "price_list":
            line(("សរុប" if lang == "km" else "Total") + " " + _num(rng, lang, total), "div", "font-weight:700;margin-top:6px")
        line(rng.choice(SENTENCES["km" if lang == "km" else "en"]), "p", "margin-top:8px")
    elif kind in ("letter", "notice"):
        line(shop if kind == "letter" else ("សេចក្តីជូនដំណឹង" if lang == "km" else "NOTICE"), "h2", "margin:0 0 8px")
        for s in _pick(rng, lang, SENTENCES, 4):
            line(s, "p", "margin:4px 0")
    else:  # form
        line("ពាក្យស្នើសុំ" if lang == "km" else "Application form", "h2", "margin:0 0 8px")
        labels = {"en": ["Name", "Phone", "Province", "Date"], "km": ["ឈ្មោះ", "ទូរស័ព្ទ", "ខេត្ត", "កាលបរិច្ឆេទ"]}
        values = {"en": ["Sokha Chan", "012 345 678", "Battambang", "2026-11-24"],
                  "km": ["ចាន់ សុខា", "០១២ ៣៤៥ ៦៧៨", "បាត់ដំបង", "២៤ វិច្ឆិកា ២០២៦"]}
        for i in range(4):
            lab_lang = "km" if lang == "km" or (lang == "mixed" and i % 2) else "en"
            val_lang = "km" if lang == "km" or (lang == "mixed" and not i % 2) else "en"
            line(f"{labels[lab_lang][i]}: {values[val_lang][i]}", "div", "border-bottom:1px solid #999;padding:6px 0")
    return lines, "".join(html)


def pages(n: int = 36, seed: int = 7) -> List[Page]:
    rng = random.Random(seed)
    out: List[Page] = []
    combos = [(k, l, d) for d in (False, True) for l in LANGS for k in KINDS]
    for i in range(n):
        kind, lang, degraded = combos[i % len(combos)]
        font = rng.choice(KHMER_FONTS) if lang != "en" else "Noto Sans"
        lines, inner = _doc(kind, lang, rng)
        width = 340 if kind == "receipt" else 720
        html = (f"<!doctype html><html><head><meta charset='utf-8'><link rel='stylesheet' href='{FONTS}'>"
                f"<style>body{{margin:0;background:#fff}}#page{{width:{width}px;padding:24px;font:17px/1.5 '{font}',"
                f"'Noto Sans Khmer','Noto Sans',sans-serif;color:#111}}</style></head>"
                f"<body><div id='page'>{inner}</div></body></html>")
        out.append(Page(f"{i:02d}-{kind}-{lang}-{'degraded' if degraded else 'clean'}", kind, lang, degraded, font,
                        html, "\n".join(lines)))
    return out


async def render(items: List[Page]) -> Dict[str, bytes]:
    """PNG per page from headless Chromium (2x scale, like a phone photo's resolution)."""
    from playwright.async_api import async_playwright

    shots: Dict[str, bytes] = {}
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(args=["--no-sandbox"])
        try:
            page = await browser.new_page(device_scale_factor=2)
            for p in items:
                await page.set_content(p.html, wait_until="networkidle")
                await page.evaluate("document.fonts.ready")
                shots[p.id] = await page.locator("#page").screenshot(type="png")
        finally:
            await browser.close()
    return shots


def degrade(png: bytes, rng: random.Random) -> bytes:
    """A phone photo of a page: slightly turned, soft, greyer, saved as a low-quality JPEG (returned as PNG)."""
    from PIL import Image, ImageEnhance, ImageFilter

    img = Image.open(io.BytesIO(png)).convert("RGB")
    img = img.rotate(rng.uniform(-2.5, 2.5), expand=True, fillcolor=(245, 245, 240))
    img = img.filter(ImageFilter.GaussianBlur(rng.uniform(0.6, 1.2)))
    img = ImageEnhance.Contrast(img).enhance(rng.uniform(0.6, 0.8))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=rng.randint(30, 45))
    out = io.BytesIO()
    Image.open(io.BytesIO(buf.getvalue())).save(out, "PNG")
    return out.getvalue()


def _is_khmer(ch: str) -> bool:
    return "ក" <= ch <= "៿" or "᧠" <= ch <= "᧿"


def _distance(a: str, b: str) -> int:
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def _plain(text: str) -> str:
    """A reading without Markdown table and emphasis syntax (vision models write tables as Markdown): layout,
    not characters read."""
    import re

    text = re.sub(r"^\s*\|?\s*:?-{3,}.*$", "", text, flags=re.MULTILINE)
    return re.sub(r"[|*#]", " ", text)


def cer(truth: str, read: str, only: Optional[str] = None) -> Optional[float]:
    """Character error rate, whitespace ignored; only='khmer' | 'latin' compares just those characters."""
    def keep(s: str) -> str:
        s = "".join(s.split())
        if only == "khmer":
            return "".join(c for c in s if _is_khmer(c))
        if only == "latin":
            return "".join(c for c in s if not _is_khmer(c))
        return s

    t, r = keep(truth), keep(_plain(read or ""))
    if not t:
        return None
    return min(1.0, _distance(t, r) / len(t))


async def read(engine: str, png: bytes) -> str:
    from src.shared import ocr

    if engine == "local":
        page = await asyncio.to_thread(ocr._read_local_sync, png)
    elif engine == "vision":
        page = await ocr._read_vision(png)
    elif engine == "endpoint":
        import base64

        from src.shared.ocr_endpoint import read_page

        return await read_page(base64.b64encode(png).decode()) or ""
    else:
        raise ValueError(f"unknown engine {engine}")
    return page.text if page else ""


def _mean(xs: List[Optional[float]]) -> Optional[float]:
    vals = [x for x in xs if x is not None]
    return round(sum(vals) / len(vals), 4) if vals else None


def summarise(engine: str, readings: List[Reading], items: Dict[str, Page]) -> EngineReport:
    mine = [r for r in readings if r.engine == engine]
    return EngineReport(
        engine=engine, pages=len(mine), cer=_mean([r.cer for r in mine]) or 0.0,
        cer_khmer=_mean([r.cer_khmer for r in mine]), cer_latin=_mean([r.cer_latin for r in mine]),
        by_lang={l: _mean([r.cer for r in mine if items[r.page].lang == l]) for l in LANGS},
        by_condition={c: _mean([r.cer for r in mine if items[r.page].degraded == (c == "degraded")])
                      for c in ("clean", "degraded")},
        seconds_per_page=round(sum(r.seconds for r in mine) / max(1, len(mine)), 2),
        failures=sum(1 for r in mine if r.error),
    )


def markdown(reports: List[EngineReport]) -> str:
    pct = lambda v: "—" if v is None else f"{v * 100:.1f}%"  # noqa: E731
    rows = ["| Engine | Pages | CER | Khmer CER | Latin CER | English | Khmer | Mixed | Clean | Degraded | s/page |",
            "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for r in reports:
        rows.append(f"| {r.engine} | {r.pages} | {pct(r.cer)} | {pct(r.cer_khmer)} | {pct(r.cer_latin)} | "
                    f"{pct(r.by_lang.get('en'))} | {pct(r.by_lang.get('km'))} | {pct(r.by_lang.get('mixed'))} | "
                    f"{pct(r.by_condition.get('clean'))} | {pct(r.by_condition.get('degraded'))} | {r.seconds_per_page} |")
    return "Character error rate: lower is better (0% = every character right).\n\n" + "\n".join(rows) + "\n"


async def run(engines: List[str], n: int, save_pages: Optional[str] = None) -> Tuple[List[EngineReport], List[Reading]]:
    items = pages(n)
    shots = await render(items)
    rng = random.Random(11)
    images = {p.id: degrade(shots[p.id], rng) if p.degraded else shots[p.id] for p in items}
    if save_pages:
        import os

        os.makedirs(save_pages, exist_ok=True)
        for p in items:
            with open(os.path.join(save_pages, f"{p.id}.png"), "wb") as fh:
                fh.write(images[p.id])
            with open(os.path.join(save_pages, f"{p.id}.txt"), "w", encoding="utf-8") as fh:
                fh.write(p.truth)
    readings: List[Reading] = []
    for engine in engines:
        for p in items:
            started = time.perf_counter()
            try:
                text, error = await read(engine, images[p.id]), None
            except Exception as exc:  # noqa: BLE001 - a failed read scores as unread
                text, error = "", str(exc)[:200]
            readings.append(Reading(p.id, engine, cer(p.truth, text) or 0.0, cer(p.truth, text, "khmer"),
                                    cer(p.truth, text, "latin"), round(time.perf_counter() - started, 2), error))
            print(json.dumps(asdict(readings[-1]), ensure_ascii=False), flush=True)
    by_id = {p.id: p for p in items}
    return [summarise(e, readings, by_id) for e in engines], readings


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--engines", default="local")
    ap.add_argument("--n", type=int, default=36)
    ap.add_argument("--json")
    ap.add_argument("--markdown")
    ap.add_argument("--save-pages")
    a = ap.parse_args()
    reports, readings = asyncio.run(run([e for e in a.engines.split(",") if e], a.n, a.save_pages))
    md = markdown(reports)
    print(md)
    if a.json:
        with open(a.json, "w", encoding="utf-8") as fh:
            json.dump({"reports": [asdict(r) for r in reports], "readings": [asdict(r) for r in readings]}, fh,
                      ensure_ascii=False, indent=1)
    if a.markdown:
        with open(a.markdown, "w", encoding="utf-8") as fh:
            fh.write(md)


if __name__ == "__main__":
    main()
