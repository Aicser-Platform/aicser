from fastapi import APIRouter, Depends, HTTPException, Query, Body
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Any, Dict, Optional
from uuid import UUID
import json
import logging

logger = logging.getLogger(__name__)

from src.modules.embed.limits import embed_row_cap
from src.db.session import get_async_session
from src.core.edition import is_ee_enabled
from src.modules.charts.services.v2.dashboard_service import DashboardService
from src.modules.dashboards.dashboard_schema import (
    DashboardCreateRequest,
    DashboardUpdateRequest,
    DashboardResponse,
    DashboardListResponse,
)
from src.modules.dashboards.services.dashboard_library_service import DashboardLibraryService
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.authentication.helpers import extract_user_payload
from src.modules.authentication.rbac.guard import require_permission, user_id_from_payload
from src.modules.dashboards.permissions import enforce_publish_owner_edit
from src.modules.dashboards.pages_router import router as pages_router
from src.modules.dashboards.versions_router import router as versions_router
from src.modules.dashboards.comments_router import router as comments_router
from src.modules.dashboards.views_router import router as views_router
from src.modules.dashboards import operations as dash_ops
from src.modules.data.services.query_identity import QueryIdentity



def merge_config_changes(config: Any, changes: Dict[str, Any]) -> Dict[str, Any]:
    """The stored config with these keys set (None removes a key)."""
    merged = dict(config) if isinstance(config, dict) else {}
    for key, value in changes.items():
        if value is None:
            merged.pop(key, None)
        else:
            merged[key] = value
    return merged

router = APIRouter()

router.include_router(pages_router, prefix="/{dashboard_id}/pages", tags=["dashboard-pages"])
router.include_router(versions_router, prefix="/{dashboard_id}/versions", tags=["dashboard-versions"])
router.include_router(comments_router, prefix="/{dashboard_id}/comments", tags=["dashboard-comments"])
router.include_router(views_router, prefix="/{dashboard_id}/views", tags=["dashboard-views"])


def _normalize_dashboard_config(config: Any) -> dict[str, Any]:
    if isinstance(config, dict):
        return config
    if isinstance(config, list):
        merged: dict[str, Any] = {}
        for item in config:
            if isinstance(item, dict):
                merged.update(item)
        return merged
    return {}


def _parse_optional_uuid(value: Optional[str], field_name: str) -> Optional[UUID]:
    if not value:
        return None
    try:
        return UUID(str(value))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"Invalid {field_name}")


def _user_uuid(uid: Optional[str]) -> Optional[UUID]:
    if not uid:
        return None
    try:
        return UUID(str(uid))
    except (TypeError, ValueError):
        return None


def _query_identity_from_current_user(
    current_user: Optional[dict],
    *,
    project_id: Optional[str] = None,
) -> Optional[QueryIdentity]:
    payload = extract_user_payload(current_user) if current_user else {}
    user_id = user_id_from_payload(payload) if payload else None
    if not user_id and current_user:
        user_id = current_user.get("id") or current_user.get("user_id") or current_user.get("sub")
    if not user_id:
        return None
    organization_id = (
        payload.get("organization_id")
        or payload.get("org_id")
        or payload.get("tenant_id")
    )
    return QueryIdentity(
        user_id=str(user_id),
        organization_id=str(organization_id) if organization_id else None,
        project_id=str(project_id) if project_id else None,
        token_payload=payload,
    )


def _embed_query_identity(embed_token: Optional[str], dashboard: Any) -> Optional[QueryIdentity]:
    """An embedded view (no signed-in viewer): the token's creator, in the dashboard's project,
    carrying the token's locked filters so every query is pinned to the host's end customer.
    The token was already verified by verify_dashboard_read_access."""
    if not embed_token:
        return None
    from types import MappingProxyType

    from src.modules.embed.service import decode_embed_token

    try:
        payload = decode_embed_token(embed_token)
    except Exception:
        return None
    if not payload.get("sub"):
        return None
    project_id = getattr(dashboard, "project_id", None)
    return QueryIdentity(
        user_id=str(payload["sub"]),
        organization_id=str(payload["org_id"]) if payload.get("org_id") else None,
        project_id=str(project_id) if project_id else None,
        token_payload=MappingProxyType({"embed_locked_filters": list(payload.get("locked_filters") or [])}),
    )


def _dashboard_query_identity(
    current_user: Optional[dict],
    dashboard: Any,
    embed_token: Optional[str] = None,
) -> Optional[QueryIdentity]:
    """The viewer's identity, scoped to the project the dashboard lives in.

    Data-source row filters are granted per project, so a read that cannot name
    a project matches no grant and comes back unfiltered. The token carries no
    project; the dashboard is where that context lives.
    """
    if not current_user and embed_token:
        return _embed_query_identity(embed_token, dashboard)
    project_id = getattr(dashboard, "project_id", None)
    return _query_identity_from_current_user(
        current_user,
        project_id=str(project_id) if project_id else None,
    )


def _serialize_dashboard(dashboard: Any, *, lib: Optional[DashboardLibraryService] = None) -> dict[str, Any]:
    if lib is not None:
        return DashboardLibraryService.serialize_dashboard(dashboard, detail="full")
    return {
        "id": getattr(dashboard, "id", None),
        "project_id": getattr(dashboard, "project_id", None),
        "title": getattr(dashboard, "title", None) or getattr(dashboard, "name", None),
        "description": getattr(dashboard, "description", None),
        "config": _normalize_dashboard_config(getattr(dashboard, "config", None)),
        "collectionId": str(dashboard.collection_id) if getattr(dashboard, "collection_id", None) else None,
        "isFavorite": bool(getattr(dashboard, "is_favorite", False)),
        "lastOpenedAt": getattr(dashboard, "last_opened_at", None),
        "tags": getattr(dashboard, "tags", None) or [],
        "created_at": getattr(dashboard, "created_at", None),
        "updated_at": getattr(dashboard, "updated_at", None),
    }


@router.get("/collections")
async def list_dashboard_collections(
    project_id: Optional[UUID] = None,
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    uid = user_id_from_payload(extract_user_payload(current_user) if current_user else {})
    await require_permission(uid, "dashboard:view", project_id=str(project_id) if project_id else None)
    lib = DashboardLibraryService(db)
    rows = await lib.list_collections(
        user_id=_user_uuid(uid),
        project_id=project_id if is_ee_enabled() else None,
    )
    return {"collections": [DashboardLibraryService.serialize_collection(r) for r in rows]}


@router.post("/collections", status_code=201)
async def create_dashboard_collection(
    payload: dict = Body(...),
    project_id: Optional[UUID] = None,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    uid = user_id_from_payload(extract_user_payload(current_user))
    await require_permission(uid, "dashboard:create", project_id=str(project_id) if project_id else None)
    lib = DashboardLibraryService(db)
    parent = _parse_optional_uuid(payload.get("parentId") or payload.get("parent_id"), "parentId")
    row = await lib.create_collection(
        name=str(payload.get("name") or ""),
        user_id=_user_uuid(uid),
        project_id=project_id if is_ee_enabled() else None,
        parent_id=parent,
        sort_order=int(payload.get("sortOrder") or payload.get("sort_order") or 0),
    )
    return DashboardLibraryService.serialize_collection(row)


@router.put("/collections/{collection_id}")
async def update_dashboard_collection(
    collection_id: UUID,
    payload: dict = Body(...),
    project_id: Optional[UUID] = None,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    uid = user_id_from_payload(extract_user_payload(current_user))
    lib = DashboardLibraryService(db)
    row = await lib.get_collection(collection_id)
    if not row:
        raise HTTPException(status_code=404, detail="Collection not found")
    # SECURITY: the permission check used to run against the client-supplied
    # `project_id` query param instead of the collection's own project (or,
    # if omitted, RBAC's "no context" branch checks permission in ANY org) --
    # letting any authenticated caller who satisfies dashboard:edit for SOME
    # project of their own edit any other org's collection. Now checked
    # against the collection's real scope.
    if row.project_id is not None:
        await require_permission(uid, "dashboard:edit", project_id=str(row.project_id))
    elif str(row.user_id) != str(uid):
        raise HTTPException(status_code=403, detail="Not authorized")
    clear_parent = payload.get("parentId", "__omit__") is None or payload.get("parent_id", "__omit__") is None
    parent = None
    if "parentId" in payload or "parent_id" in payload:
        raw = payload.get("parentId", payload.get("parent_id"))
        parent = _parse_optional_uuid(raw, "parentId") if raw else None
    updated = await lib.update_collection(
        row,
        name=payload.get("name"),
        parent_id=parent,
        sort_order=payload.get("sortOrder", payload.get("sort_order")),
        clear_parent=clear_parent and parent is None and ("parentId" in payload or "parent_id" in payload),
    )
    return DashboardLibraryService.serialize_collection(updated)


@router.delete("/collections/{collection_id}", status_code=204)
async def delete_dashboard_collection(
    collection_id: UUID,
    project_id: Optional[UUID] = None,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    uid = user_id_from_payload(extract_user_payload(current_user))
    lib = DashboardLibraryService(db)
    row = await lib.get_collection(collection_id)
    if not row:
        raise HTTPException(status_code=404, detail="Collection not found")
    # SECURITY: see update_dashboard_collection above -- check against the
    # collection's real scope, not the client-supplied project_id param.
    if row.project_id is not None:
        await require_permission(uid, "dashboard:delete", project_id=str(row.project_id))
    elif str(row.user_id) != str(uid):
        raise HTTPException(status_code=403, detail="Not authorized")
    await lib.delete_collection(row)


@router.get(
    "/",
    response_model=None,
)
async def list_dashboards(
    project_id: Optional[UUID] = None,
    q: Optional[str] = Query(None),
    facet: str = Query("all"),
    collection_id: Optional[UUID] = Query(None),
    limit: Optional[int] = Query(None, ge=1, le=200),
    offset: int = Query(0, ge=0),
    detail: str = Query("summary"),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """Paginated dashboard library (default). Pass limit to page; omit for first page of 100."""
    uid = user_id_from_payload(extract_user_payload(current_user) if current_user else {})
    await require_permission(uid, "dashboard:view", project_id=str(project_id) if project_id else None)
    lib = DashboardLibraryService(db)
    page_limit = int(limit) if limit is not None else 100
    return await lib.list_library(
        user_id=_user_uuid(uid),
        project_id=project_id if is_ee_enabled() else None,
        q=q,
        facet=facet,
        collection_id=collection_id,
        limit=page_limit,
        offset=offset,
        detail=detail,
    )

@router.post(
    "/",
    response_model=DashboardResponse,
    status_code=201,
)
async def create_dashboard(
    payload: DashboardCreateRequest,
    project_id: Optional[UUID] = None,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    uid = user_id_from_payload(extract_user_payload(current_user))
    await require_permission(uid, "dashboard:create", project_id=str(project_id) if project_id else None)
    service = DashboardService(db)
    created_by = None
    try:
        created_by = UUID(str(uid)) if uid else None
    except ValueError:
        created_by = None
    dashboard = await service.create({
        "project_id": project_id if is_ee_enabled() else None,
        "title": payload.title,
        "config": payload.config,
        "created_by": created_by,
    })
    return _serialize_dashboard(dashboard)


@router.get(
    "/{dashboard_id}",
    response_model=DashboardResponse,
)
async def get_dashboard(
    dashboard_id: UUID,
    token: Optional[str] = Query(None),
    touch: bool = Query(False),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    await dash_ops.verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )
    service = DashboardService(db)
    dashboard = await service.get_by_id(dashboard_id)
    if not dashboard:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    if touch:
        lib = DashboardLibraryService(db)
        dashboard = await lib.touch(dashboard)
    return _serialize_dashboard(dashboard)


@router.get("/{dashboard_id}/branding")
async def dashboard_branding(
    dashboard_id: UUID,
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """The owner organization's name and logo, so shared links and embeds read as its own app.
    Same access as reading the dashboard; nothing when the organization set no branding."""
    await dash_ops.verify_dashboard_read_access(db, dashboard_id, current_user=current_user, embed_token=token)
    from sqlalchemy import text as sql_text

    row = (await db.execute(
        sql_text(
            "SELECT CAST(p.organization_id AS TEXT) "
            "FROM dashboards d JOIN projects p ON p.id = d.project_id WHERE d.id = :id"
        ),
        {"id": str(dashboard_id)},
    )).first()
    org_id = row[0] if row else None
    if not org_id:
        return {"name": None, "logo_url": None}
    try:  # Branding is an Enterprise setting; Community shares keep the Aicser mark.
        from src.modules.organizations.branding import resolve_report_branding
        from src.modules.organizations.router import _display_logo_url
    except ImportError:
        return {"name": None, "logo_url": None}
    branding = await resolve_report_branding(org_id)
    return {"name": branding.get("name"), "logo_url": await _display_logo_url(branding.get("logo_url"))}


@router.post("/{dashboard_id}/touch")
async def touch_dashboard(
    dashboard_id: UUID,
    current_user: dict = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    service = DashboardService(db)
    dashboard = await service.get_by_id(dashboard_id)
    if not dashboard:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    uid = user_id_from_payload(extract_user_payload(current_user))
    project_id = getattr(dashboard, "project_id", None)
    await require_permission(uid, "dashboard:view", project_id=str(project_id) if project_id else None)
    lib = DashboardLibraryService(db)
    dashboard = await lib.touch(dashboard)
    return _serialize_dashboard(dashboard)


@router.post("/{dashboard_id}/favorite")
async def favorite_dashboard(
    dashboard_id: UUID,
    payload: dict = Body(...),
    current_user: dict = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    service = DashboardService(db)
    dashboard = await service.get_by_id(dashboard_id)
    if not dashboard:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    uid = user_id_from_payload(extract_user_payload(current_user))
    project_id = getattr(dashboard, "project_id", None)
    await require_permission(uid, "dashboard:edit", project_id=str(project_id) if project_id else None)
    lib = DashboardLibraryService(db)
    dashboard = await lib.set_favorite(
        dashboard,
        bool(payload.get("isFavorite", payload.get("is_favorite", True))),
    )
    return _serialize_dashboard(dashboard)

@router.put(
    "/{dashboard_id}",
    response_model=DashboardResponse,
)
async def update_dashboard(
    dashboard_id: UUID,
    payload: DashboardUpdateRequest,
    current_user: dict = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):

    service = DashboardService(db)
    dashboard = await service.get_by_id(dashboard_id)

    if not dashboard:
        raise HTTPException(status_code=404, detail="Dashboard not found")

    uid = user_id_from_payload(extract_user_payload(current_user))
    project_id = getattr(dashboard, "project_id", None)
    await require_permission(uid, "dashboard:edit", project_id=str(project_id) if project_id else None)
    await enforce_publish_owner_edit(db, dashboard_id, current_user, permission="dashboard:edit")

    data = payload.dict(exclude_unset=True)
    changes = data.pop("config_changes", None)
    if isinstance(changes, dict):
        # Merged into the config as stored now, with the row held until this edit is saved.
        await db.refresh(dashboard, attribute_names=["config"], with_for_update=True)
        # A whole `config` sent beside it is for servers without config_changes (older ones): not used here.
        data["config"] = merge_config_changes(dashboard.config, changes)
    # Public access only changes through POST /publish (policy, approval, audit), never as a config edit.
    if isinstance(data.get("config"), dict):
        data["config"] = {**data["config"], "is_public": bool((dashboard.config or {}).get("is_public"))}
        from src.modules.dashboards.parameters import validate_config

        problems = validate_config(data["config"])
        if problems:
            raise HTTPException(status_code=422, detail=" ".join(problems))
    updated = await service.update(dashboard, data)
    lib = DashboardLibraryService(db)
    if "collectionId" in data:
        updated = await lib.assign_collection(updated, data.get("collectionId"))
    if "isFavorite" in data and data.get("isFavorite") is not None:
        updated = await lib.set_favorite(updated, bool(data.get("isFavorite")))
    if "tags" in data and data.get("tags") is not None:
        updated = await lib.set_tags(updated, list(data.get("tags") or []))
    return _serialize_dashboard(updated)


@router.delete(
    "/{dashboard_id}",
    status_code=204,
)
async def delete_dashboard(
    dashboard_id: UUID,
    purge: bool = Query(False, description="Permanently delete instead of moving to trash"),
    current_user: dict = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    service = DashboardService(db)
    dashboard = await service.get_by_id(dashboard_id)

    if not dashboard:
        raise HTTPException(status_code=404, detail="Dashboard not found")

    uid = user_id_from_payload(extract_user_payload(current_user))
    project_id = getattr(dashboard, "project_id", None)
    await require_permission(uid, "dashboard:delete", project_id=str(project_id) if project_id else None)
    await enforce_publish_owner_edit(db, dashboard_id, current_user)

    if purge:
        await service.purge(dashboard)
    else:
        await service.delete(dashboard)


@router.post("/{dashboard_id}/restore")
async def restore_dashboard(
    dashboard_id: UUID,
    current_user: dict = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    service = DashboardService(db)
    dashboard = await service.get_by_id(dashboard_id)
    if not dashboard:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    uid = user_id_from_payload(extract_user_payload(current_user))
    project_id = getattr(dashboard, "project_id", None)
    await require_permission(uid, "dashboard:edit", project_id=str(project_id) if project_id else None)
    restored = await service.restore(dashboard)
    return _serialize_dashboard(restored)


@router.get("/{dashboard_id}/filter-options")
async def dashboard_filter_options(
    dashboard_id: UUID,
    field: str = Query(...),
    data_source_id: str = Query(...),
    table_name: Optional[str] = Query(None),
    runtime_filters: Optional[str] = Query(None),
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """Distinct values for global filters and slicers (supports cascading)."""
    dashboard = await dash_ops.verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )

    parsed_filters: list = []
    if runtime_filters:
        try:
            parsed = json.loads(runtime_filters)
            if isinstance(parsed, list):
                parsed_filters = parsed
        except json.JSONDecodeError:
            parsed_filters = []

    values = await dash_ops.get_filter_options(
        db,
        dashboard_id,
        field,
        data_source_id,
        table_name=table_name,
        runtime_filters=parsed_filters,
        exclude_field=field,
        identity=_dashboard_query_identity(current_user, dashboard, token),
    )
    return {"values": values if isinstance(values, list) else []}


@router.get("/{dashboard_id}/filter-field-stats")
async def dashboard_filter_field_stats(
    dashboard_id: UUID,
    field: str = Query(...),
    data_source_id: str = Query(...),
    table_name: Optional[str] = Query(None),
    runtime_filters: Optional[str] = Query(None),
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """Min/max numeric bounds for slider filters and numeric slicers."""
    dashboard = await dash_ops.verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )

    parsed_filters: list = []
    if runtime_filters:
        try:
            parsed = json.loads(runtime_filters)
            if isinstance(parsed, list):
                parsed_filters = parsed
        except json.JSONDecodeError:
            parsed_filters = []

    stats = await dash_ops.get_filter_field_stats(
        db,
        dashboard_id,
        field,
        data_source_id,
        table_name=table_name,
        runtime_filters=parsed_filters,
        identity=_dashboard_query_identity(current_user, dashboard, token),
    )
    return stats


@router.get("/{dashboard_id}/build-progress")
async def get_dashboard_build_progress(
    dashboard_id: UUID,
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """Live AI build progress for Studio polling (auth-gated, ephemeral Redis session)."""
    await dash_ops.verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )
    from src.modules.dashboards.build_session import get_build_session

    session = await get_build_session(str(dashboard_id))
    if not session:
        return {"active": False, "dashboard_id": str(dashboard_id)}
    return {"active": session.get("status") == "building", **session}


@router.get("/{dashboard_id}/build-progress/stream")
async def stream_dashboard_build_progress(
    dashboard_id: UUID,
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """SSE stream for live AI dashboard builds — same event types as chat analyze."""
    await dash_ops.verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )
    from src.modules.dashboards.build_session import iter_build_progress_sse

    return StreamingResponse(
        iter_build_progress_sse(str(dashboard_id)),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/{dashboard_id}/refresh")
async def refresh_dashboard(
    dashboard_id: UUID,
    payload: dict = Body(default_factory=dict),
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """Batch-execute chart queries for a dashboard (one HTTP round-trip, pooled DB connections)."""
    dashboard = await dash_ops.verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )

    charts = payload.get("charts") if isinstance(payload, dict) else None
    if charts is None:
        charts = []
    if not isinstance(charts, list):
        raise HTTPException(status_code=400, detail="charts must be a list")

    signed = _signed_view_state(token) if not current_user else None
    if signed:
        # Aicser's own render of a saved view (a scheduled report): its filters and parameters, as signed.
        charts = [{**c, "runtime_filters": signed.get("filters") or c.get("runtime_filters"),
                   "parameters": signed.get("parameters") or {}} for c in charts if isinstance(c, dict)]
    picked = payload.get("parameters") if isinstance(payload, dict) and isinstance(payload.get("parameters"), dict) else None
    return await dash_ops.refresh_dashboard_charts(
        db,
        dashboard_id,
        charts,
        identity=_dashboard_query_identity(current_user, dashboard, token),
        row_cap=None if current_user else embed_row_cap(),
        embed_columns=None if current_user or signed else await dash_ops.embed_filter_columns(db, dashboard),
        parameters=picked,
        fixed_parameters_only=False if current_user or signed else True,
    )


@router.get("/{dashboard_id}/embed")
async def get_dashboard_embed(
    dashboard_id: UUID,
    page_id: Optional[str] = Query(None),
    runtime_filters: Optional[str] = Query(None),
    parameters: Optional[str] = Query(None),
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """Embed/share payload with saved layout, optional page, runtime filters and parameter values (JSON)."""
    dashboard = await dash_ops.verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )

    parsed_filters: list = []
    if runtime_filters:
        try:
            parsed = json.loads(runtime_filters)
            if isinstance(parsed, list):
                parsed_filters = parsed
        except json.JSONDecodeError:
            try:
                from urllib.parse import unquote
                raw = unquote(runtime_filters)
                parsed = json.loads(raw)
                if isinstance(parsed, list):
                    parsed_filters = parsed
            except Exception:
                parsed_filters = []

    picked = _json_object(parameters)
    signed = _signed_view_state(token) if not current_user else None
    if signed:
        parsed_filters = signed.get("filters") or parsed_filters
        picked = signed.get("parameters") or {}
        page_id = page_id or signed.get("page_id")
    return await dash_ops.build_embed_payload(
        db,
        dashboard_id,
        page_id=page_id,
        runtime_filters=parsed_filters or None,
        identity=_dashboard_query_identity(current_user, dashboard, token),
        row_cap=None if current_user else embed_row_cap(),
        anonymous=current_user is None and not signed,
        parameters=picked,
        fixed_parameters_only=False if current_user or signed else True,
    )


def _json_object(raw: Optional[str]) -> Optional[dict]:
    if not raw or not isinstance(raw, str):
        return None
    try:
        from urllib.parse import unquote

        value = json.loads(raw if raw.lstrip().startswith("{") else unquote(raw))
    except (ValueError, TypeError):
        return None
    return value if isinstance(value, dict) else None


def _signed_view_state(token: Optional[str]) -> Optional[dict]:
    """The view a server-made render shows, from its signed token (never from the request)."""
    if not token or not token.startswith("eyJ"):
        return None
    try:
        from src.modules.embed.service import decode_embed_token

        state = decode_embed_token(token).get("view_state")
    except Exception:  # noqa: BLE001 - an unreadable token was already refused by the access check
        return None
    return state if isinstance(state, dict) else None


@router.get("/{dashboard_id}/parameters/{param_id}/options")
async def get_parameter_options(
    dashboard_id: UUID,
    param_id: str,
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """A parameter's choices: fixed, or read from the data as this viewer may see it."""
    dashboard = await dash_ops.verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )
    values = await dash_ops.parameter_options(
        db, dashboard, param_id, identity=_dashboard_query_identity(current_user, dashboard, token)
    )
    return {"options": values}


@router.get("/{dashboard_id}/freshness")
async def get_dashboard_freshness(
    dashboard_id: UUID,
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """How fresh the dashboard's data is: the oldest last refresh of its scheduled sources and whether any may be out
    of date. Signed-in viewers also get each source; a link viewer only the summary."""
    from src.modules.data.refresh_schedule import freshness

    await dash_ops.verify_dashboard_read_access(db, dashboard_id, current_user=current_user, embed_token=token)
    sources = await freshness(db, await dash_ops.dashboard_source_ids(db, dashboard_id))
    scheduled = [s for s in sources if s["scheduled"]]
    times = [s["last_success_at"] for s in scheduled if s["last_success_at"]]
    summary = {"scheduled": bool(scheduled), "last_refreshed_at": min(times) if times else None,
               "stale": any(s["stale"] for s in scheduled)}
    return {**summary, "sources": sources} if current_user else summary


@router.post("/{dashboard_id}/publish")
async def publish_dashboard(
    dashboard_id: UUID,
    payload: dict = Body(default_factory=dict),
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    """Toggle anonymous read access via config.is_public."""
    await enforce_publish_owner_edit(db, dashboard_id, current_user)
    make_public = bool(payload.get("is_public", True)) if isinstance(payload, dict) else True
    if make_public:
        # Open to anyone without sign-in is the widest publishing there is: it goes the same way as
        # publishing to public (the feed's policy, approval and audit), not around it.
        return await dash_ops.request_public_access(db, dashboard_id, current_user)
    return await dash_ops.publish_dashboard(db, dashboard_id, False)
