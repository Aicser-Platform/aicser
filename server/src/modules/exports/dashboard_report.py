"""A dashboard as a paginated PDF report (cover, KPIs, one chart per page, page numbers), rendered
as a given user. Used by "Share → PDF report" and by scheduled report emails, which attach it.

Access is checked for that user every time (a schedule whose owner lost access stops attaching
the report), and the render credential is a single-use embed token revoked right after."""

from __future__ import annotations

import logging
from typing import Optional
from urllib.parse import quote
from uuid import UUID

logger = logging.getLogger(__name__)


async def render_dashboard_report(
    db,
    dashboard_id: str,
    *,
    user_payload: dict,
    org_id: Optional[str] = None,
    view_state: Optional[dict] = None,
) -> tuple[bytes, str, str]:
    """Return (pdf bytes, mime type, dashboard name). Raises HTTPException 404/403 when the user
    can't see the dashboard."""
    from fastapi import HTTPException

    from src.modules.dashboards.operations import verify_dashboard_read_access
    from src.modules.embed import service as embed_service
    from src.modules.exports.playwright_export_service import default_pagination_pdf_options, render_page_export

    try:
        dashboard_uuid = UUID(str(dashboard_id))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Dashboard not found") from exc
    dashboard = await verify_dashboard_read_access(db, dashboard_uuid, current_user=user_payload)
    name = str(getattr(dashboard, "name", None) or getattr(dashboard, "title", None) or "Dashboard")
    user_id = str(user_payload.get("id") or user_payload.get("user_id") or user_payload.get("sub") or "")
    token_record = await embed_service.create_embed_token(
        user_id=user_id,
        org_id=str(org_id) if org_id else None,
        name=f"[export] dashboard report {dashboard_id}",
        scopes=["dashboard"],
        resource_id=str(dashboard_id),
        expires_in_hours=1,
        kind="export",
        view_state=view_state,
    )
    try:
        data, mime = await render_page_export(
            embed_path=f"/embed/dashboard/{dashboard_id}?layout=report"
            + (f"&page={quote(str(view_state['page_id']))}" if view_state and view_state.get("page_id") else ""),
            token=token_record["token"],
            export_format="pdf",
            viewport={"width": 900, "height": 1200},
            pdf_options=default_pagination_pdf_options(org_name=name),
            content_selector='[data-report-ready="true"]',
        )
    finally:
        try:
            await embed_service.revoke_embed_token(user_id, token_record["id"])
        except Exception:
            logger.warning("Failed to revoke short-lived report token %s", token_record.get("id"))
    return data, mime, name


async def render_dashboard_picture(dashboard_id: str, *, user_id: str, org_id: Optional[str] = None) -> Optional[bytes]:
    """The dashboard as the person sees it, as one PNG (for an AI to look at its own work). None when they can't see
    it or the browser isn't available; never raises."""
    from src.db.session import async_session
    from src.modules.dashboards.operations import verify_dashboard_read_access
    from src.modules.embed import service as embed_service
    from src.modules.exports.playwright_export_service import render_page_export

    try:
        async with async_session() as db:
            await verify_dashboard_read_access(db, UUID(str(dashboard_id)),
                                               current_user={"id": user_id, "organization_id": org_id})
        token = await embed_service.create_embed_token(
            user_id=user_id, org_id=str(org_id) if org_id else None, name=f"[review] dashboard {dashboard_id}",
            scopes=["dashboard"], resource_id=str(dashboard_id), expires_in_hours=1, kind="export")
    except Exception as exc:  # noqa: BLE001 - no access, no picture
        logger.info("Dashboard %s not drawn for review: %s", dashboard_id, exc)
        return None
    try:
        data, _ = await render_page_export(embed_path=f"/embed/dashboard/{dashboard_id}", token=token["token"],
                                           export_format="png", viewport={"width": 1440, "height": 900},
                                           device_scale_factor=1.0)
        return data
    except Exception as exc:  # noqa: BLE001
        logger.info("Dashboard %s not drawn for review: %s", dashboard_id, exc)
        return None
    finally:
        try:
            await embed_service.revoke_embed_token(user_id, token["id"])
        except Exception:  # noqa: BLE001
            logger.warning("Failed to revoke review token %s", token.get("id"))
