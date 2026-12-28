from uuid import UUID
from typing import List, Dict, Any, Optional
import copy
from fastapi import APIRouter, Depends, HTTPException, Body, status, Path, Request, Query
from sqlalchemy.ext.asyncio import AsyncSession

from src.modules.embed.limits import cap_rows, embed_row_cap
from src.db.session import get_async_session
from src.modules.charts.services.v2.dashboard_chart_service import DashboardChartService
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.authentication.helpers import extract_user_payload
from src.modules.authentication.rbac.guard import require_permission, user_id_from_payload
from src.modules.dashboards.permissions import enforce_publish_owner_edit
from src.modules.charts.permissions import enforce_publish_owner_chart_edit
from src.modules.dashboards.chart_data_validation import validate_chart_data
from src.modules.dashboards.chart_data_cache import (
    build_chart_data_cache_key,
    chart_data_cache_ttl,
    get_cached_chart_data,
    set_cached_chart_data,
)
from src.modules.dashboards.operations import (
    merge_runtime_filters,
    apply_drill_context,
    verify_dashboard_read_access,
    detect_unsupported_runtime_filters,
    detect_filter_overrides,
    embed_filter_columns,
    restrict_to_exposed,
    viewer_chart_error,
    with_parameters,
    dashboard_config,
)
from src.modules.data.services.query_identity import QueryIdentity

router = APIRouter()


# -------------------------
# Helpers
# -------------------------
def normalize_chart_payload(payload: dict) -> tuple[dict, dict | None]:
    """Returns (chart_payload, layout)"""
    chart_query = payload.get("chartQuery") or {}

    chart_type = payload.get("chartType")
    is_text = chart_type == 'text'

    chart_payload = {
        "data_source_id": payload.get("dataSourceId"),
        "chart_type": chart_type,
        "title": payload.get("title"),
        "chart_query": {} if is_text else {
            # Keep unknown AI / Studio keys (xGrain, compiled_semantic_sql, …)
            # so a round-trip save does not strip re-executable bindings.
            **{k: v for k, v in chart_query.items() if v is not None},
            "tableName": chart_query.get("tableName"),
            "x": chart_query.get("x") or chart_query.get("xField"),
            "xGrain": chart_query.get("xGrain"),
            "aggregate": chart_query.get("aggregate", "count"),
            "yMetric": chart_query.get("yMetric"),
            "xMetrics": chart_query.get("xMetrics", []),
            "yMetrics": chart_query.get("yMetrics", []),
            "yMetricsSecondary": chart_query.get("yMetricsSecondary", []),
            "y": chart_query.get("y"),
            "legend": chart_query.get("legend"),
            "sortBy": chart_query.get("sortBy"),
            "sortOrder": chart_query.get("sortOrder"),  # asc or desc
            "filters": chart_query.get("filters", []),
            "metricFilters": chart_query.get("metricFilters", []),
            "limit": chart_query.get("limit"),
            "seriesLimit": chart_query.get("seriesLimit"),
            "joins": chart_query.get("joins") or [],
            "saved_query_id": chart_query.get("saved_query_id"),
            "query_snapshot_id": chart_query.get("query_snapshot_id") or chart_query.get("snapshot_id"),
            "compiled_semantic_sql": chart_query.get("compiled_semantic_sql"),
            "groupField": chart_query.get("groupField") or chart_query.get("legend"),
            "semantic_metric_id": chart_query.get("semantic_metric_id"),
            "semantic_dimension_ids": chart_query.get("semantic_dimension_ids") or [],
            "drillPath": chart_query.get("drillPath") or [],
            "interactionMode": chart_query.get("interactionMode"),
            "drillThrough": chart_query.get("drillThrough"),
            # Map points: the columns holding each row's position.
            "latitude": chart_query.get("latitude"),
            "longitude": chart_query.get("longitude"),
            # The pie's automatic largest-first sort, undone when the chart leaves pie.
            "sortAuto": chart_query.get("sortAuto"),
            # Scatter: one dot per value of this column. Histogram: number of bins (None = auto).
            "detail": chart_query.get("detail"),
            "bins": chart_query.get("bins"),
        },
        "chart_options": payload.get("chartOptions"),
    }
    
    # Extract layout (x, y, w, h) if provided
    layout = payload.get("layout")
    
    return chart_payload, layout


def serialize_chart(chart) -> dict:
    return {
        "id": str(chart.id),
        "dataSourceId": chart.data_source_id,
        "chartType": chart.chart_type,
        "title": chart.title,
        "chartQuery": chart.chart_query,
        "chartOptions": chart.chart_options,
    }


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

    Row filters are granted per project, so a widget read that cannot name one
    matches no grant and comes back unfiltered. Taken from the dashboard rather
    than the chart row, whose project_id is nullable.
    """
    if not current_user and embed_token:
        return _embed_query_identity(embed_token, dashboard)
    project_id = getattr(dashboard, "project_id", None)
    return _query_identity_from_current_user(
        current_user,
        project_id=str(project_id) if project_id else None,
    )


# -------------------------
# CREATE CHART
# -------------------------

@router.post("", status_code=status.HTTP_201_CREATED)
async def create_chart(
    request: Request,
    dashboard_id: UUID = Path(..., description="Dashboard ID (from path)"),
    payload: dict = Body(...),
    db: AsyncSession = Depends(get_async_session),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
):
    user_id = current_user.get("id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    uid = user_id_from_payload(extract_user_payload(current_user))
    await require_permission(uid, "chart:edit")
    await enforce_publish_owner_edit(db, dashboard_id, current_user)

    chart_payload, layout = normalize_chart_payload(payload)
    # Ensure dashboard_id is set in the chart payload for DB integrity
    chart_payload["dashboard_id"] = str(dashboard_id)

    service = DashboardChartService(db)
    chart = await service.create(dashboard_id, chart_payload, layout, user_id=uid)
    return serialize_chart(chart)


# -------------------------
# LINK EXISTING LIBRARY CHART (no copy)
# -------------------------
@router.post("/link", status_code=status.HTTP_201_CREATED)
async def link_chart(
    dashboard_id: UUID = Path(..., description="Dashboard ID"),
    payload: dict = Body(...),
    db: AsyncSession = Depends(get_async_session),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
):
    """Place an existing chart definition on this dashboard (shared instance)."""
    user_id = current_user.get("id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    uid = user_id_from_payload(extract_user_payload(current_user))
    await require_permission(uid, "chart:edit")
    await enforce_publish_owner_edit(db, dashboard_id, current_user)

    raw_id = payload.get("chartId") or payload.get("chart_id")
    if not raw_id:
        raise HTTPException(status_code=400, detail="chartId is required")
    try:
        chart_id = UUID(str(raw_id))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Invalid chartId")

    layout = payload.get("layout")
    mode = str(payload.get("mode") or "link").strip().lower()
    service = DashboardChartService(db)

    if mode == "copy":
        source = await service.chart_service.get(chart_id)
        if not source:
            raise HTTPException(status_code=404, detail="Chart not found")
        chart = await service.copy_chart_to_dashboard(dashboard_id, source, layout)
        return {**serialize_chart(chart), "linked": False, "copied": True}

    from src.modules.data.services.project_scope import CrossProjectSourceError

    try:
        chart, created = await service.link_existing(dashboard_id, chart_id, layout)
    except CrossProjectSourceError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except ValueError:
        raise HTTPException(status_code=404, detail="Chart not found")
    return {**serialize_chart(chart), "linked": True, "created": created}


@router.delete("/{chart_id}/link", status_code=status.HTTP_204_NO_CONTENT)
async def unlink_chart(
    dashboard_id: UUID,
    chart_id: UUID,
    db: AsyncSession = Depends(get_async_session),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
):
    """Remove placement from dashboard without deleting the library chart."""
    user_id = current_user.get("id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")
    uid = user_id_from_payload(extract_user_payload(current_user))
    await require_permission(uid, "chart:edit")
    await enforce_publish_owner_edit(db, dashboard_id, current_user)
    service = DashboardChartService(db)
    ok = await service.detach(dashboard_id, chart_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Chart placement not found")


# -------------------------
# LIST CHARTS IN DASHBOARD
# -------------------------
@router.get("")
async def list_charts(
    dashboard_id: UUID,
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    await verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )
    uid = user_id_from_payload(extract_user_payload(current_user) if current_user else {})
    await require_permission(uid, "chart:view")
    service = DashboardChartService(db)
    charts_with_layout = await service.list_charts_with_layout(dashboard_id)
    return [
        {
            **serialize_chart(chart),
            "layout": layout,
        }
        for chart, layout in charts_with_layout
    ]


# -------------------------
# GET SINGLE CHART
# -------------------------
@router.get("/{chart_id}")
async def get_chart(
    dashboard_id: UUID,
    chart_id: UUID,
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    await verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )
    uid = user_id_from_payload(extract_user_payload(current_user) if current_user else {})
    await require_permission(uid, "chart:view")
    service = DashboardChartService(db)
    chart = await service.get_chart(dashboard_id, chart_id)
    if not chart:
        raise HTTPException(status_code=404, detail="Chart not found")
    return serialize_chart(chart)


# -------------------------
# UPDATE CHART LAYOUT (Must come before /{chart_id} PUT)
# -------------------------
@router.get("/{chart_id}/layout", status_code=status.HTTP_200_OK)
async def get_chart_layout(
    dashboard_id: UUID,
    chart_id: UUID,
    token: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """Get the layout (x, y, w, h) for a chart in the dashboard."""
    await verify_dashboard_read_access(db, dashboard_id, current_user=current_user, embed_token=token)
    service = DashboardChartService(db)
    dashboard_chart = await service.get_dashboard_chart(dashboard_id, chart_id)

    if not dashboard_chart:
        raise HTTPException(status_code=404, detail="Chart not found in dashboard")

    return dashboard_chart.layout or {}


@router.put("/{chart_id}/layout", status_code=status.HTTP_200_OK)
async def update_chart_layout(
    dashboard_id: UUID,
    chart_id: UUID,
    layout: dict = Body(...),
    db: AsyncSession = Depends(get_async_session),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
):
    """Update the layout (x, y, w, h) for a chart in the dashboard"""
    user_id = current_user.get("id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    uid = user_id_from_payload(extract_user_payload(current_user))
    await require_permission(uid, "chart:edit")
    await enforce_publish_owner_edit(db, dashboard_id, current_user)

    service = DashboardChartService(db)
    success = await service.update_layout(dashboard_id, chart_id, layout)
    
    if not success:
        raise HTTPException(status_code=404, detail="Chart not found in dashboard")
    
    return {"success": True}


# -------------------------
# EXECUTE CHART (Must come before /{chart_id} GET conflicts)
# -------------------------
async def _execute_chart_data(
    dashboard_id: UUID,
    chart_id: UUID,
    db: AsyncSession,
    runtime_filters: Optional[List[dict]] = None,
    drill_context: Optional[dict] = None,
    identity: Optional[QueryIdentity] = None,
    row_cap: Optional[int] = None,
    embed_columns: Optional[set] = None,
    refresh: bool = False,
    parameters: Optional[Dict[str, Any]] = None,
    fixed_parameters_only: Optional[bool] = None,
) -> dict:
    """embed_columns (anonymous/embed viewers): see refresh_dashboard_charts.
    parameters: the dashboard parameters' picked values (see refresh_dashboard_charts).

    refresh=True skips the per-viewer chart data cache (see chart_data_cache)."""
    narrow_only = embed_columns is not None
    if narrow_only:
        runtime_filters = restrict_to_exposed(runtime_filters, embed_columns)
    service = DashboardChartService(db)
    chart = await service.get_chart(dashboard_id, chart_id)
    if not chart:
        raise HTTPException(status_code=404, detail="Chart not found")
    if identity and not identity.project_id and getattr(chart, "project_id", None):
        identity = QueryIdentity(
            user_id=identity.user_id,
            organization_id=identity.organization_id,
            project_id=str(chart.project_id),
            token_payload=identity.token_payload,
        )

    filter_warnings: List[str] = []
    exec_chart = chart
    if runtime_filters or drill_context:
        exec_chart = copy.deepcopy(chart)
        base_query = copy.deepcopy(chart.chart_query or {})
        if runtime_filters:
            filter_warnings.extend(detect_unsupported_runtime_filters(runtime_filters))
            if not narrow_only:
                filter_warnings.extend(detect_filter_overrides(base_query, runtime_filters))
            base_query = merge_runtime_filters(base_query, runtime_filters, narrow_only=narrow_only)
        if drill_context:
            filter_warnings.extend(
                detect_unsupported_runtime_filters(drill_context.get("drill_filters"))
            )
            base_query = apply_drill_context(base_query, drill_context, narrow_only=narrow_only)
        exec_chart.chart_query = base_query
    dash_config = await dashboard_config(db, dashboard_id)
    from src.modules.data.refresh_schedule import rows_for, stamp

    windows = await rows_for(db, [chart.data_source_id])
    source_refresh = windows.get(str(chart.data_source_id or ""))
    if dash_config.get("parameters") or dash_config.get("sql_filters") or source_refresh is not None:
        fixed_only = narrow_only if fixed_parameters_only is None else fixed_parameters_only
        exec_chart = with_parameters(exec_chart, dash_config, parameters, fixed_only=fixed_only, windows=windows)
    run_sql = (getattr(exec_chart, "chart_options", None) or {}).get("sample_sql") if exec_chart is not chart else None

    cache_ttl = chart_data_cache_ttl()
    cache_key = None
    if cache_ttl > 0 and chart.chart_type != "text":
        cache_key = build_chart_data_cache_key(
            dashboard_id=dashboard_id,
            chart=chart,
            chart_query=exec_chart.chart_query,
            identity=identity,
            row_cap=row_cap,
            narrow_only=narrow_only,
            sql=run_sql,
            refreshed=stamp(source_refresh),
        )
        if not refresh:
            cached = get_cached_chart_data(cache_key)
            if cached is not None:
                return cached

    from src.modules.charts.services.v2.chart_service import track_unapplied_filters

    unapplied = track_unapplied_filters()
    try:
        data = cap_rows(await service.chart_service.execute(exec_chart, identity=identity), row_cap)
    except ValueError as exc:
        message = str(exc).strip() or "Chart execution failed"
        if "data source not found" in message.lower():
            raise HTTPException(status_code=404, detail="Data source not found") from exc
        raise HTTPException(status_code=400, detail=viewer_chart_error(message, narrow_only)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Chart execution failed") from exc

    validation = validate_chart_data(
        chart.chart_type,
        data,
        chart_query=getattr(exec_chart, "chart_query", None),
    )
    if not validation.valid:
        raise HTTPException(status_code=400, detail=validation.reason or "Chart returned invalid data")

    result: Dict[str, Any] = {
        "chart": serialize_chart(chart),
        "data": data,
    }
    if filter_warnings:
        result["filter_warnings"] = filter_warnings
    if unapplied:
        # Structured so the card can say, translated, which dashboard filter it ignores.
        result["unapplied_filters"] = list(unapplied)
    if cache_key:
        set_cached_chart_data(cache_key, result, cache_ttl)
    return result


@router.get("/{chart_id}/data")
async def execute_chart(
    dashboard_id: UUID,
    chart_id: UUID,
    token: Optional[str] = Query(None),
    refresh: bool = Query(False),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    dashboard = await verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )
    return await _execute_chart_data(
        dashboard_id,
        chart_id,
        db,
        identity=_dashboard_query_identity(current_user, dashboard, token),
        row_cap=None if current_user else embed_row_cap(),
        embed_columns=None if current_user else await embed_filter_columns(db, dashboard),
        refresh=refresh,
    )


@router.post("/{chart_id}/data")
async def execute_chart_with_filters(
    dashboard_id: UUID,
    chart_id: UUID,
    payload: dict = Body(default_factory=dict),
    token: Optional[str] = Query(None),
    refresh: bool = Query(False),
    db: AsyncSession = Depends(get_async_session),
    current_user: Optional[dict] = Depends(JWTCookieBearer(auto_error=False)),
):
    """Execute chart with dashboard runtime filters merged into chart_query.filters."""
    dashboard = await verify_dashboard_read_access(
        db, dashboard_id, current_user=current_user, embed_token=token
    )
    runtime_filters = payload.get("runtime_filters") if isinstance(payload, dict) else None
    if runtime_filters is not None and not isinstance(runtime_filters, list):
        raise HTTPException(status_code=400, detail="runtime_filters must be a list")
    drill_context = payload.get("drill_context") if isinstance(payload, dict) else None
    if drill_context is not None and not isinstance(drill_context, dict):
        raise HTTPException(status_code=400, detail="drill_context must be an object")
    picked = payload.get("parameters") if isinstance(payload, dict) else None
    return await _execute_chart_data(
        dashboard_id, chart_id, db,
        runtime_filters=runtime_filters or None,
        drill_context=drill_context,
        parameters=picked if isinstance(picked, dict) else None,
        fixed_parameters_only=current_user is None,
        identity=_dashboard_query_identity(current_user, dashboard, token),
        row_cap=None if current_user else embed_row_cap(),
        embed_columns=None if current_user else await embed_filter_columns(db, dashboard),
        refresh=refresh,
    )


# -------------------------
# UPDATE CHART
# -------------------------
@router.put("/{chart_id}", status_code=status.HTTP_200_OK)
async def update_chart(
    dashboard_id: UUID,
    chart_id: UUID,
    payload: dict = Body(...),
    db: AsyncSession = Depends(get_async_session),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
):
    """Update chart data (title, type, query, options)"""
    user_id = current_user.get("id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    uid = user_id_from_payload(extract_user_payload(current_user))
    await require_permission(uid, "chart:edit")
    await enforce_publish_owner_edit(db, dashboard_id, current_user)
    await enforce_publish_owner_chart_edit(db, chart_id, current_user)

    service = DashboardChartService(db)
    chart = await service.get_chart(dashboard_id, chart_id)
    if not chart:
        raise HTTPException(status_code=404, detail="Chart not found")

    chart_payload, _ = normalize_chart_payload(payload)
    
    # Remove None values from payload
    update_data = {k: v for k, v in chart_payload.items() if v is not None}
    
    updated_chart = await service.chart_service.update(chart, update_data)
    await service.db.commit()
    
    return serialize_chart(updated_chart)


# -------------------------
# DELETE CHART
# -------------------------
@router.delete("/{chart_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_chart(
    dashboard_id: UUID,
    chart_id: UUID,
    purge: bool = Query(
        False,
        description="If true, also delete the library chart when nothing else references it "
        "(default: unlink only — Metabase/Looker/Tableau 'remove from dashboard' semantics).",
    ),
    db: AsyncSession = Depends(get_async_session),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
):
    """Remove a chart from this dashboard.

    Default: detach placement only (keeps the shared library definition).
    Optional purge=true: delete the chart row when usage_count reaches 0.
    """
    from sqlalchemy import func, select

    from src.modules.dashboards.models import DashboardChart

    user_id = current_user.get("id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    uid = user_id_from_payload(extract_user_payload(current_user))
    await require_permission(uid, "chart:delete")
    await enforce_publish_owner_edit(db, dashboard_id, current_user)

    service = DashboardChartService(db)
    chart = await service.get_chart(dashboard_id, chart_id)
    if not chart:
        raise HTTPException(status_code=404, detail="Chart not found")

    await service.detach(dashboard_id, chart_id)

    if purge:
        remaining = await db.execute(
            select(func.count())
            .select_from(DashboardChart)
            .where(DashboardChart.chart_id == chart_id)
        )
        if int(remaining.scalar() or 0) == 0:
            await service.chart_service.delete(chart)
            await db.commit()
