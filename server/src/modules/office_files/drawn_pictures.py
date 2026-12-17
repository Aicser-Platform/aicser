"""Pictures Aicser draws itself: the organization's own AI model writes an SVG, it is cleaned, and the browser
turns it into a picture. Needs no image provider, so illustrations, icons, simple scenes, infographics and
diagrams are always available; the picture is vector-sharp and costs one ordinary model call.

The SVG is the model's output, so it is treated as untrusted: only drawing elements and attributes are kept (no
scripts, event handlers, foreign HTML, outside links or external styles), and it is drawn in the sandboxed export
browser, which loads nothing from outside.
"""

from __future__ import annotations

import base64
import logging
import os
import re
from typing import Any, Dict, Optional

from src.core.tool_registry import ToolCaller

logger = logging.getLogger(__name__)

SIZES = {"landscape": (1600, 900), "portrait": (900, 1200), "square": (1000, 1000)}
MAX_SVG = 200_000
ELEMENTS = frozenset({
    "svg", "g", "defs", "title", "desc", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text",
    "tspan", "textPath", "linearGradient", "radialGradient", "stop", "clipPath", "mask", "pattern", "use", "symbol",
    "marker", "style", "filter", "feGaussianBlur", "feOffset", "feBlend", "feMerge", "feMergeNode", "feColorMatrix",
    "feFlood", "feComposite", "feDropShadow", "feMorphology", "feTurbulence", "feDisplacementMap",
})
_URL = re.compile(r"url\(\s*(?!['\"]?#)[^)]*\)", re.I)
_SYSTEM = (
    "You are an illustrator who draws in SVG. Draw what is asked as one self-contained SVG: flat, clean, modern "
    "business illustration style unless another style is asked (for hand-drawn, sketch, editorial paper-grain, or "
    "artistic print styles, use SVG <filter> with feTurbulence/feDisplacementMap and diagonal <pattern> hatching); "
    "a coherent colour palette (use the brand colours when given); clear shapes; no photographs. Use only SVG drawing "
    "elements (paths, shapes, gradients, filters, patterns, text). No scripts, no <foreignObject>, no <image>, no "
    "links or fonts from outside. Keep words out of the picture unless the request needs a label; when it does, use "
    "short labels in a sans-serif or editorial serif font. Answer with the SVG only, from <svg to </svg>."
)


def clean_svg(raw: str) -> Optional[str]:
    """Only drawing: elements outside ELEMENTS, event handlers, outside links and external styles removed. None when
    it isn't an SVG."""
    match = re.search(r"<svg[\s\S]*</svg>", raw or "", re.I)
    if not match or len(match.group(0)) > MAX_SVG:
        return None
    from defusedxml import ElementTree as DET
    from xml.etree import ElementTree as ET

    try:
        root = DET.fromstring(match.group(0))
    except Exception:  # noqa: BLE001 - not well-formed: no picture
        return None

    def local(tag: str) -> str:
        return tag.split("}", 1)[-1]

    if local(root.tag) != "svg":
        return None

    def scrub(el: Any) -> None:
        for child in list(el):
            if not isinstance(child.tag, str) or local(child.tag) not in ELEMENTS:
                el.remove(child)
                continue
            scrub(child)
        for name in list(el.attrib):
            value = el.attrib[name]
            bare = local(name).lower()
            if bare.startswith("on") or "javascript:" in value.lower():
                del el.attrib[name]
            elif bare == "href" and not value.startswith("#"):
                del el.attrib[name]
            elif "url(" in value.lower() and _URL.search(value):
                el.attrib[name] = _URL.sub("none", value)
        if local(el.tag) == "style" and el.text:
            el.text = _URL.sub("none", re.sub(r"@import[^;]*;?", "", el.text, flags=re.I))

    scrub(root)
    ET.register_namespace("", "http://www.w3.org/2000/svg")
    ET.register_namespace("xlink", "http://www.w3.org/1999/xlink")
    return ET.tostring(root, encoding="unicode")


async def svg_to_png(svg: str, width: int, height: int) -> Optional[bytes]:
    """The SVG drawn at its size in the sandboxed export browser. None when the browser isn't available."""
    try:
        from playwright.async_api import async_playwright  # type: ignore

        from src.modules.exports.playwright_export_service import browser_slot
        from src.shared.browser import guard, launch_chromium

        async with browser_slot(), async_playwright() as pw:
            browser = await launch_chromium(pw)
            try:
                page = await browser.new_page(viewport={"width": width, "height": height}, java_script_enabled=False)
                await guard(page)
                await page.set_content(
                    "<!doctype html><html><body style='margin:0;background:transparent'>"
                    f"<div id='art' style='width:{width}px;height:{height}px'>{svg}</div>"
                    f"<style>#art svg{{width:{width}px;height:{height}px;display:block}}</style></body></html>")
                return await page.locator("#art").screenshot(type="png", omit_background=True)
            finally:
                await browser.close()
    except Exception as exc:  # noqa: BLE001
        logger.info("Drawn picture not rendered: %s", exc)
        return None


async def draw_svg(caller: ToolCaller, brief: str, orientation: str = "landscape", palette: Optional[str] = None) -> Optional[str]:
    """The cleaned SVG for ``brief``, written by the organization's model; None when no model answers."""
    width, height = SIZES.get(orientation, SIZES["landscape"])
    try:
        from src.modules.ai.services.litellm_service import get_litellm_service
    except Exception:  # noqa: BLE001 - Community: no AI model here
        return None
    ask = (f"Draw: {brief.strip()[:600]}\nCanvas: viewBox=\"0 0 {width} {height}\", width=\"{width}\" "
           f"height=\"{height}\".")
    if palette:
        ask += f"\nBrand colours: {palette}."
    service = get_litellm_service()
    # A model made for drawing in code (an SVG model, when one is served) when the installation names one; else the
    # organization's usual model.
    chosen = os.getenv("AISER_SVG_MODEL", "").strip()
    model_id = chosen if chosen and chosen in (getattr(service, "available_models", None) or {}) else None
    for _ in range(2):  # one retry when the first answer isn't a usable SVG
        res = await service.generate_completion(
            messages=[{"role": "system", "content": _SYSTEM}, {"role": "user", "content": ask}],
            max_tokens=8000, temperature=0.4, node_name="draw_picture", timeout=120, reasoning_effort="low",
            **({"model_id": model_id} if model_id else {}))
        if isinstance(res, dict) and res.get("success", True):
            svg = clean_svg(str(res.get("content") or ""))
            if svg:
                return svg
    return None


async def drawn_picture(caller: ToolCaller, brief: str, orientation: str = "landscape") -> Optional[Dict[str, str]]:
    """{"src": PNG data URI, "credit"} for a picture source request {"draw": …}."""
    width, height = SIZES.get(orientation, SIZES["landscape"])
    svg = await draw_svg(caller, brief, orientation)
    if not svg:
        return None
    png = await svg_to_png(svg, width, height)
    if not png:
        return None
    return {"src": "data:image/png;base64," + base64.b64encode(png).decode(), "credit": "Drawn by Aicser"}


async def diagram_png(source: str, theme: str = "light") -> Optional[bytes]:
    """A Mermaid diagram (flowchart, sequence, timeline, mind map…) drawn by the app's own page, as a PNG."""
    source = (source or "").strip()[:20_000]
    if not source:
        return None
    try:
        from playwright.async_api import async_playwright  # type: ignore

        from src.core.config import settings
        from src.modules.exports.playwright_export_service import browser_slot
        from src.shared.browser import guard, launch_chromium

        base = (settings.INTERNAL_FRONTEND_URL or settings.FRONTEND_URL or "http://localhost:3000").rstrip("/")
        async with browser_slot(), async_playwright() as pw:
            browser = await launch_chromium(pw)
            try:
                page = await browser.new_page(viewport={"width": 1600, "height": 1000}, device_scale_factor=2)
                await guard(page)
                await page.goto(f"{base}/embed/diagram-render?theme={'dark' if theme == 'dark' else 'light'}",
                                wait_until="load", timeout=30000)
                await page.wait_for_function("() => typeof window.__renderDiagram === 'function'", timeout=20000)
                if not await page.evaluate("(s) => window.__renderDiagram(s)", source):
                    return None
                return await page.locator("#diagram").screenshot(type="png")
            finally:
                await browser.close()
    except Exception as exc:  # noqa: BLE001
        logger.info("Diagram not drawn: %s", exc)
        return None


async def diagram_picture(caller: ToolCaller, source: str, orientation: str = "landscape") -> Optional[Dict[str, str]]:
    png = await diagram_png(source)
    return {"src": "data:image/png;base64," + base64.b64encode(png).decode(), "credit": ""} if png else None
