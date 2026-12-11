"""The organization's slide template: a presentation chosen in Settings › Branding (often an imported PowerPoint).

New branded decks take the template's look: its colours and fonts (the template's theme), its slide backgrounds and
its decoration (bars, bands, corner marks, background pictures: elements with no text), one set from its title
slide for title, section and closing slides and one from its first content slide for the rest. The slide designs
still lay out the content, so a deck in the company template stays aligned and editable.
"""

from __future__ import annotations

import copy
import logging
import uuid
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

TITLE_DESIGNS = {"title", "section", "closing"}
_MAX_DECOR = 12


def _decor(slide: Dict[str, Any]) -> Dict[str, Any]:
    els = [e for e in slide.get("elements") or [] if isinstance(e, dict) and e.get("kind") in ("image", "shape")
           and not str(e.get("text") or "").strip() and not e.get("placeholder") and not e.get("chartId")]
    return {"background": slide.get("background"), "elements": els[:_MAX_DECOR]}


def template_look(body: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """{theme_id, brand, title, content} from a template presentation; None when it has no slides."""
    slides = [s for s in (body or {}).get("slides") or [] if isinstance(s, dict)]
    if not slides:
        return None
    title = next((s for s in slides if s.get("layout") == "title"), slides[0])
    content = next((s for s in slides if s is not title and s.get("layout") not in ("title", "section")), None)
    return {"theme_id": body.get("themeId") or "office",
            "brand": body.get("brand") if body.get("themeId") == "brand" else None,
            "title": _decor(title), "content": _decor(content) if content else {"background": None, "elements": []}}


def dress(slide: Dict[str, Any], look: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """A designed slide in the template's look: its background and decoration behind the content."""
    if not look or not slide.get("design"):
        return slide
    part = look["title" if slide["design"] in TITLE_DESIGNS else "content"]
    decor = []
    for e in part.get("elements") or []:
        e = copy.deepcopy(e)
        e["id"] = str(uuid.uuid4())
        e["decor"] = True  # so slides added later in this deck get the same look (look_of_deck)
        e.pop("group", None)
        decor.append(e)
    slide["elements"] = decor + list(slide.get("elements") or [])
    if part.get("background") and not slide.get("background"):
        slide["background"] = part["background"]
    return slide


async def org_template(user_id: Optional[str], organization_id: Optional[str]) -> Optional[Dict[str, Any]]:
    """The look of the organization's slide template, or None when none is chosen (or it was deleted)."""
    if not organization_id:
        return None
    try:
        from src.modules.ai.services.brand_config_service import BrandConfig
    except ImportError:
        return None
    try:
        file_id = uuid.UUID(str(getattr(await BrandConfig.load(user_id=user_id, org_id=organization_id), "slides_template", "") or ""))
    except (ValueError, TypeError):
        return None
    except Exception as exc:  # noqa: BLE001
        logger.info("Brand unavailable for the slide template: %s", exc)
        return None
    from sqlalchemy import select

    from src.db.session import async_session
    from src.modules.office_files.models import OfficeFile

    async with async_session() as db:
        body = (await db.execute(select(OfficeFile.body).where(
            OfficeFile.id == file_id, OfficeFile.organization_id == uuid.UUID(str(organization_id)),
            OfficeFile.kind == "presentation", OfficeFile.is_deleted.is_not(True)))).scalar_one_or_none()
    return template_look(body) if body else None


def look_brand(look: Optional[Dict[str, Any]], brand: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Theme for a new deck: the template's own when there is one, else the organization's brand."""
    if look and look.get("brand"):
        return {"theme_id": "brand", "brand": look["brand"]}
    if look and not brand:
        return {"theme_id": look["theme_id"], "brand": None}
    return {"theme_id": "brand" if brand else "office", "brand": brand}


def look_of_deck(body: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """The template look a deck was made in (its decoration is marked), for slides added to it later."""
    parts: Dict[str, Optional[Dict[str, Any]]] = {"title": None, "content": None}
    for s in (body or {}).get("slides") or []:
        if not isinstance(s, dict):
            continue
        marked = [e for e in s.get("elements") or [] if isinstance(e, dict) and e.get("decor")]
        kind = "title" if s.get("design") in TITLE_DESIGNS else "content"
        if marked and parts[kind] is None:
            parts[kind] = {"background": s.get("background"), "elements": marked}
    if not any(parts.values()):
        return None
    empty = {"background": None, "elements": []}
    return {"title": parts["title"] or empty, "content": parts["content"] or empty}
