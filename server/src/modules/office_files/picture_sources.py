"""Where a designed slide's pictures come from, resolved before the slide is laid out.

Content may ask for a picture instead of carrying one:

- ``{"search": "warehouse team at work"}`` — a photo from a free-licence library (registered by Enterprise:
  Openverse, and Pexels when a key is set); the credit goes in the slide's speaker notes.
- ``{"generate": "flat illustration of a delivery van"}`` — an image made by the organization's image model
  (Enterprise, only when one is configured).
- ``chart_id`` on a chart slide — the saved chart, drawn now in the deck's colours, kept linked so the editor's
  "Refresh chart" redraws it with today's data.

A picture that can't be found is left out rather than replaced by something unrelated. Everything ends up as an
inline data: image, so decks present and export the same without reaching outside.
"""

from __future__ import annotations

import base64
import logging
from typing import Any, Awaitable, Callable, Dict, List, Optional

from src.core.tool_registry import ToolCaller

logger = logging.getLogger(__name__)

# kind ("search" | "generate") → fn(caller, text, orientation) → {"src": data URI, "credit": str} or None
Resolver = Callable[[ToolCaller, str, str], Awaitable[Optional[Dict[str, str]]]]
_RESOLVERS: Dict[str, Resolver] = {}


def register(kind: str, fn: Resolver) -> None:
    _RESOLVERS[kind] = fn


def available() -> List[str]:
    return sorted(_RESOLVERS)


def _load_enterprise() -> None:
    """Enterprise picture sources register themselves when their module loads."""
    if _RESOLVERS:
        return
    try:
        import importlib

        importlib.import_module("src.enterprise.modules.office_media.pictures")
    except Exception as exc:  # noqa: BLE001 - Community: no outside pictures
        logger.debug("No outside picture sources: %s", exc)


async def chart_picture(caller: ToolCaller, chart_id: str, palette: Any) -> Optional[str]:
    """A saved chart this person may see, drawn in the deck's colours, as a PNG data URI."""
    import uuid

    from src.db.session import async_session

    try:
        cid = uuid.UUID(str(chart_id))
    except ValueError:
        return None
    try:
        from src.modules.charts.router import _enforce_standalone_chart_access
        from src.modules.charts.services.v2.chart_service import ChartService

        async with async_session() as db:
            chart = await ChartService(db).get(cid)
            if chart is None:
                return None
            await _enforce_standalone_chart_access(chart, caller.user_id, db, "chart:view")
            option = dict(chart.chart_options or {})
    except Exception as exc:  # noqa: BLE001 - no access or no chart: no picture
        logger.info("Chart %s not drawn for a slide: %s", chart_id, exc)
        return None
    if not option:
        return None
    if palette is not None:
        option["color"] = [palette.accent, palette.title, palette.muted, palette.shade(2, 4), palette.line]
    from src.modules.exports.chart_images import render_chart_images

    png = (await render_chart_images([option], width=1160, height=720, theme="dark" if getattr(palette, "dark", False) else "light"))[0]
    return ("data:image/png;base64," + base64.b64encode(png).decode()) if png else None


async def resolve_one(caller: ToolCaller, want: Dict[str, Any], orientation: str = "landscape") -> Optional[Dict[str, str]]:
    """One picture request ({"search": …} or {"generate": …}) → {"src", "credit"}, or None."""
    _load_enterprise()
    kind = "search" if want.get("search") else "generate" if want.get("generate") else None
    fn = _RESOLVERS.get(kind or "")
    if not fn:
        return None
    try:
        got = await fn(caller, str(want[kind])[:300], orientation)
    except Exception as exc:  # noqa: BLE001
        logger.info("Picture not found: %s", exc)
        return None
    return got if got and got.get("src") else None


def _orientation(holder: Dict[str, Any], key: str, design: str) -> str:
    if key == "photo":
        return "square"
    return "portrait" if design in ("title", "image_text", "quote") else "landscape"


async def resolve(specs: List[Dict[str, Any]], caller: ToolCaller, palette: Any) -> List[str]:
    """Replace picture requests in designed slide specs with pictures, in place. Returns what couldn't be found."""
    from src.modules.office_files import slide_designs as D

    _load_enterprise()
    missing: List[str] = []
    for spec in specs:
        if not isinstance(spec, dict) or not D.design_name(spec.get("design")):
            continue
        design = D.design_name(spec.get("design"))
        if design == "chart" and spec.get("chart_id") and not spec.get("chart_src"):
            src = await chart_picture(caller, str(spec["chart_id"]), palette)
            if src:
                spec["chart_src"] = src
            else:
                missing.append(f"chart {spec['chart_id']}")
        holders = [(spec, k) for k in ("image",)] + [(p, "photo") for p in spec.get("people") or [] if isinstance(p, dict)]
        for holder, key in holders:
            want = holder.get(key)
            if not isinstance(want, dict):
                if isinstance(want, str) and not want.startswith("data:image/"):
                    holder.pop(key, None)  # never a remote address: pictures are inline
                continue
            kind = "search" if want.get("search") else "generate" if want.get("generate") else None
            got = await resolve_one(caller, want, _orientation(holder, key, design))
            if got:
                holder[key] = got["src"]
                if got.get("credit"):
                    spec["notes"] = (str(spec.get("notes") or "") + f"\n\nPicture: {got['credit']}").strip()
            else:
                holder.pop(key, None)
                missing.append(f"{kind or 'picture'}: {str(want.get(kind or '') or '')[:60]}")
    return missing
