"""Slide pictures exactly as Slides draws them, for reviewing a deck by eye.

One headless Chromium opens the chrome-free `/embed/slide-render` page — which holds no data and needs no token —
hands it the presentation and screenshots each slide at its real size (960 × 540). Same component, theme, fonts
and text wrapping as the app, so what the review sees is what people will see. The same page also turns a
presentation into a .pptx with the editor's own PowerPoint export (``render_pptx``), so a deck built on the server
downloads exactly as it looks in Slides.
"""

from __future__ import annotations

import base64
import logging
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional

from src.core.config import settings

logger = logging.getLogger(__name__)

MAX_SLIDES = 30


@asynccontextmanager
async def _slide_page(scale: float = 1):
    """The slide-render page, open and ready, in the shared headless browser."""
    from playwright.async_api import async_playwright  # type: ignore

    from src.modules.exports.playwright_export_service import browser_slot
    from src.shared.browser import guard, launch_chromium

    base = (settings.INTERNAL_FRONTEND_URL or settings.FRONTEND_URL or "http://localhost:3000").rstrip("/")
    async with browser_slot(), async_playwright() as pw:
        browser = await launch_chromium(pw)
        try:
            page = await browser.new_page(viewport={"width": 960, "height": 540}, device_scale_factor=scale)
            await guard(page)
            await page.goto(f"{base}/embed/slide-render", wait_until="load", timeout=30000)
            await page.wait_for_function("() => typeof window.__renderSlides === 'function'", timeout=20000)
            yield page
        finally:
            await browser.close()


async def render_slide_images(body: Dict[str, Any], *, max_slides: int = MAX_SLIDES,
                              quality: int = 70, scale: float = 1) -> List[Optional[bytes]]:
    """A JPEG per slide (None where one couldn't be drawn; [] when the browser isn't available). Never raises."""
    slides = list((body or {}).get("slides") or [])[:max_slides]
    if not slides:
        return []
    payload = {**body, "slides": slides}
    out: List[Optional[bytes]] = [None] * len(slides)
    try:
        async with _slide_page(scale) as page:
            drawn = await page.evaluate("(b) => window.__renderSlides(b)", payload)
            for i in range(min(int(drawn or 0), len(slides))):
                try:
                    out[i] = await page.locator(f"[data-slide='{i + 1}']").screenshot(type="jpeg", quality=quality)
                except Exception as exc:  # one slide doesn't sink the rest
                    logger.info("slide image %s skipped: %s", i + 1, exc)
    except Exception as exc:
        logger.info("Slide images unavailable (%s); the deck is reviewed from its text", exc)
        return []
    return out


async def _office_export(hook: str, body: Dict[str, Any], title: str) -> Optional[bytes]:
    try:
        async with _slide_page() as page:
            await page.wait_for_function(f"() => typeof window.{hook} === 'function'", timeout=10000)
            data = await page.evaluate(f"([b, t]) => window.{hook}(b, t)", [body, str(title or "")[:200]])
    except Exception as exc:
        logger.info("Office export (%s) unavailable: %s", hook, exc)
        return None
    return base64.b64decode(data) if data else None


async def render_pptx(body: Dict[str, Any], title: str) -> Optional[bytes]:
    """The presentation as a .pptx, made by the Slides editor's own export; None when the browser isn't available."""
    if not (body or {}).get("slides"):
        return None
    return await _office_export("__toPptx", body, title or "Presentation")


async def render_docx(body: Dict[str, Any], title: str) -> Optional[bytes]:
    """The document as a .docx, made by the Docs editor's own export; None when the browser isn't available."""
    if not (body or {}).get("content"):
        return None
    return await _office_export("__toDocx", body, title or "Document")


def _escape(text: str) -> str:
    return (text or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


async def render_doc_pdf(body: Dict[str, Any], title: str) -> Optional[bytes]:
    """The document as a PDF: drawn by the Docs editor's own renderer and printed on its page size and margins, with
    its header and page numbers. None when the browser isn't available."""
    if not (body or {}).get("content"):
        return None
    try:
        async with _slide_page() as page:
            await page.wait_for_function("() => typeof window.__renderDoc === 'function'", timeout=10000)
            setup = await page.evaluate("(b) => window.__renderDoc(b)", body)
            if not setup:
                return None
            m = setup["margins"]
            small = 'style="font-size:8px;width:100%;padding:0 12mm;color:#64748b;font-family:sans-serif"'
            numbers = '<span class="pageNumber"></span> / <span class="totalPages"></span>'
            header = f'<div {small}>{_escape(setup.get("header") or "")}</div>'
            foot_text = _escape(setup.get("footer") or "")
            footer = (f'<div {small}><span>{foot_text}</span><span style="float:right">{numbers}</span></div>'
                      if setup.get("pageNumbers") == "footer" else f'<div {small}>{foot_text}</div>')
            return await page.pdf(
                width=f"{setup['widthMm']}mm", height=f"{setup['heightMm']}mm", print_background=True,
                margin={k: f"{m[k]}mm" for k in ("top", "right", "bottom", "left")},
                display_header_footer=True, header_template=header, footer_template=footer)
    except Exception as exc:
        logger.info("Document PDF unavailable: %s", exc)
        return None
