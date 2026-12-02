"""Slide pictures exactly as Slides draws them, for reviewing a deck by eye.

One headless Chromium opens the chrome-free `/embed/slide-render` page — which holds no data and needs no token —
hands it the presentation and screenshots each slide at its real size (960 × 540). Same component, theme, fonts
and text wrapping as the app, so what the review sees is what people will see.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from src.core.config import settings

logger = logging.getLogger(__name__)

MAX_SLIDES = 30


async def render_slide_images(body: Dict[str, Any], *, max_slides: int = MAX_SLIDES,
                              quality: int = 70) -> List[Optional[bytes]]:
    """A JPEG per slide (None where one couldn't be drawn; [] when the browser isn't available). Never raises."""
    slides = list((body or {}).get("slides") or [])[:max_slides]
    if not slides:
        return []
    payload = {**body, "slides": slides}
    base = (settings.INTERNAL_FRONTEND_URL or settings.FRONTEND_URL or "http://localhost:3000").rstrip("/")
    out: List[Optional[bytes]] = [None] * len(slides)
    try:
        from playwright.async_api import async_playwright  # type: ignore

        from src.shared.browser import guard, launch_chromium

        from src.modules.exports.playwright_export_service import browser_slot

        async with browser_slot(), async_playwright() as pw:
            browser = await launch_chromium(pw)
            try:
                page = await browser.new_page(viewport={"width": 960, "height": 540}, device_scale_factor=1)
                await guard(page)
                await page.goto(f"{base}/embed/slide-render", wait_until="load", timeout=30000)
                await page.wait_for_function("() => typeof window.__renderSlides === 'function'", timeout=20000)
                drawn = await page.evaluate("(b) => window.__renderSlides(b)", payload)
                for i in range(min(int(drawn or 0), len(slides))):
                    try:
                        out[i] = await page.locator(f"[data-slide='{i + 1}']").screenshot(type="jpeg", quality=quality)
                    except Exception as exc:  # one slide doesn't sink the rest
                        logger.info("slide image %s skipped: %s", i + 1, exc)
            finally:
                await browser.close()
    except Exception as exc:
        logger.info("Slide images unavailable (%s); the deck is reviewed from its text", exc)
        return []
    return out
