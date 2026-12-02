"""The organization's look (Settings › Branding) as a Slides theme, saved into the file.

Mirrors client/src/lib/slides/brand.ts: title in the primary colour, the accent, the brand fonts and
the logo as a data: image (so the deck presents and exports the same without reaching storage).
Enterprise branding only; without it there is nothing to apply.
"""

from __future__ import annotations

import base64
import logging
import re
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
_IMAGE_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp"}
MAX_LOGO_BYTES = 290_000


def _pick(value: Any, fallback: str) -> str:
    return value if isinstance(value, str) and _HEX.match(value) else fallback


async def _logo_data(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    if url.startswith("data:image/"):
        return url if len(url) <= 400_000 else None
    try:
        try:  # private storage links are signed for a short read (Enterprise)
            from src.modules.organizations.router import _display_logo_url

            url = await _display_logo_url(url) or url
        except ImportError:
            pass
        if not url.startswith(("https://", "http://")):
            return None
        import httpx

        from src.shared.datasource_target import private_targets_allowed
        from src.shared.outbound import safe_destination

        # No redirects: one could point inward after the check.
        if not private_targets_allowed() and not await safe_destination(url):
            return None
        async with httpx.AsyncClient(timeout=8.0, follow_redirects=False) as client:
            res = await client.get(url)
        ctype = (res.headers.get("content-type") or "").split(";")[0].strip()
        if res.status_code != 200 or ctype not in _IMAGE_TYPES or len(res.content) > MAX_LOGO_BYTES:
            return None
        return f"data:{ctype};base64,{base64.b64encode(res.content).decode()}"
    except Exception as exc:  # a logo that can't be read leaves the theme without it
        logger.info("Brand logo not embedded: %s", exc)
        return None


async def brand_theme(user_id: Optional[str], organization_id: Optional[str]) -> Optional[Dict[str, Any]]:
    """The brand theme for this person's organization, or None when no brand is set up."""
    try:
        from src.modules.ai.services.brand_config_service import BrandConfig
    except ImportError:
        return None
    try:
        cfg = (await BrandConfig.load(user_id=user_id, org_id=organization_id)).to_dict()
    except Exception as exc:
        logger.info("Brand config unavailable: %s", exc)
        return None
    primary = _pick(cfg.get("primary"), "#1971c2")
    name = str(cfg.get("org_name") or "Your brand")[:80]
    return {
        "name": name,
        "background": _pick(cfg.get("light_bg"), "#ffffff"),
        "title": primary,
        "text": "#1f2937",
        "accent": _pick(cfg.get("accent"), primary),
        "headingFont": str(cfg.get("font_family_heading") or cfg.get("font_family") or "Calibri")[:80],
        "bodyFont": str(cfg.get("font_family") or "Calibri")[:80],
        "logo": await _logo_data(cfg.get("logo_url")),
    }
