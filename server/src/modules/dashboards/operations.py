"""Dashboard share, embed, export, and filter operations (canonical /api/dashboards)."""

from __future__ import annotations

import logging
import os
import time
import uuid as uuid_lib
import asyncio
import copy
import hashlib
import json
import re
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Set
from uuid import UUID

from fastapi import HTTPException, Request
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from src.modules.embed.limits import cap_rows
from src.modules.charts.services.v2.dashboard_chart_service import DashboardChartService
from src.modules.charts.services.v2.dashboard_service import DashboardService
from src.modules.charts.services.v2.chart_service import ChartService
from src.modules.dashboards.chart_data_validation import validate_chart_data
from src.modules.dashboards.models import Dashboard, DashboardShare, PLAN_LIMITS, DashboardChart
from src.modules.data.services.query_identity import QueryAccess

logger = logging.getLogger(__name__)

_OPERATOR_ALIASES = {
    "eq": "=",
    "equals": "=",
    "contains": "like",
    "search": "like",
}


def viewer_chart_error(raw: Any, anonymous: bool) -> str:
    """What a chart's failure says. Editors get the engine's reason (the card shows it under "Show details");
    an embed or anonymous viewer gets only its kind, never table or column names from the database."""
    text_ = str(raw or "").strip()[:300] or "Chart execution failed"
    if not anonymous:
        return text_
    lower = text_.lower()
    if any(p in lower for p in ("timeout", "timed out", "deadline")):
        return "Query timed out"
    if any(p in lower for p in ("403", "forbidden", "permission", "access denied", "not authorized")):
        return "No access"
    return "Chart execution failed"


_ISO_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _upper_bound(field: Any, op: str, val: Any, ftype: Any) -> dict:
    """"<= a day" keeps that whole day: on a column with a time, "<= 2026-03-31" would stop at midnight."""
    if op == "<=" and isinstance(val, str) and _ISO_DAY.match(val):
        try:
            next_day = (date.fromisoformat(val) + timedelta(days=1)).isoformat()
            return {"field": field, "operator": "<", "value": next_day, "type": ftype}
        except ValueError:
            pass
    return {"field": field, "operator": op, "value": val, "type": ftype}


def _normalize_filter_entry(rf: dict) -> List[dict]:
    """Normalize one runtime filter; may expand date ranges into two filters."""
    if not isinstance(rf, dict) or not rf.get("field"):
        return []
    field = rf["field"]
    raw_op = str(rf.get("operator") or "eq").lower()
    val = rf.get("value")
    ftype = rf.get("type")

    if raw_op == "between" and isinstance(val, (list, tuple)) and len(val) >= 2:
        out: List[dict] = []
        if val[0] not in (None, ""):
            out.append({"field": field, "operator": ">=", "value": val[0], "type": ftype or "date"})
        if val[1] not in (None, ""):
            out.append(_upper_bound(field, "<=", val[1], ftype or "date"))
        return out

    op = _OPERATOR_ALIASES.get(raw_op, rf.get("operator") or "=")
    if op == "like" and val is not None:
        s = str(val)
        if s and "%" not in s:
            val = f"%{s}%"
    return [_upper_bound(field, op, val, ftype)]


def _safe_sql_ident(name: str) -> str:
    """Allow simple column/table identifiers only."""
    if not name or not isinstance(name, str):
        return ""
    cleaned = name.replace('"', "").replace("'", "").replace(";", "")
    if not cleaned.replace(".", "").replace("_", "").isalnum():
        return ""
    return cleaned


def _ds_execution_dict(ds: Any, schema_info: dict) -> dict:
    """Full data-source dict for the query engine.

    Must include user_id/project_id/file_path so the engine can fetch a
    multi-sheet file from storage and register every sheet table — without them
    only the primary sheet loads and joins/filters on dimension tables fail with
    "table ... does not exist". Mirrors the chart execution path.
    """
    return {
        "id": str(ds.id),
        "type": ds.type,
        "db_type": getattr(ds, "db_type", None),
        "format": ds.format,
        "schema": schema_info,
        "connection_config": ds.connection_config,
        "project_id": str(ds.project_id) if getattr(ds, "project_id", None) else None,
        "user_id": str(ds.user_id) if getattr(ds, "user_id", None) else None,
        "file_path": getattr(ds, "file_path", None),
    }


def _resolve_table_for_field(
    schema_info: dict,
    field: str,
    table_name: Optional[str] = None,
) -> str:
    """Pick table containing ``field`` from schema; fall back to first table or ``data``."""
    if table_name:
        return table_name
    tables = schema_info.get("tables") or []
    safe_field = _safe_sql_ident(field)
    if safe_field:
        for t in tables:
            if not isinstance(t, dict):
                continue
            tname = str(t.get("name") or "data")
            for col in t.get("columns") or []:
                col_name = col if isinstance(col, str) else (col.get("name") if isinstance(col, dict) else None)
                if col_name and _safe_sql_ident(str(col_name)) == safe_field:
                    return tname
    if tables and isinstance(tables[0], dict):
        return str(tables[0].get("name") or "data")
    return "data"


def _table_column_names(schema_info: dict, table_name: Optional[str]) -> set[str]:
    """Return safe column identifiers for a schema table."""
    if not table_name:
        return set()
    target = _safe_sql_ident(str(table_name).split(".")[-1])
    names: set[str] = set()
    for table in schema_info.get("tables") or []:
        if not isinstance(table, dict):
            continue
        raw_name = str(table.get("name") or "")
        safe_name = _safe_sql_ident(raw_name)
        bare_name = _safe_sql_ident(raw_name.split(".")[-1])
        if safe_name != _safe_sql_ident(str(table_name)) and bare_name != target:
            continue
        for col in table.get("columns") or []:
            col_name = col if isinstance(col, str) else (col.get("name") if isinstance(col, dict) else None)
            safe_col = _safe_sql_ident(str(col_name or ""))
            if safe_col:
                names.add(safe_col)
        break
    return names


def _runtime_filters_for_table(runtime_filters: Optional[List[dict]], allowed_fields: set[str]) -> List[dict]:
    """Keep only cascade filters that can be applied to the target table."""
    if not runtime_filters or not allowed_fields:
        return []
    kept: List[dict] = []
    for rf in runtime_filters:
        if not isinstance(rf, dict):
            continue
        safe_field = _safe_sql_ident(str(rf.get("field") or ""))
        if safe_field in allowed_fields:
            kept.append(rf)
    return kept


def _build_cascade_where_for_options(
    runtime_filters: Optional[List[dict]], exclude_field: Optional[str]
) -> str:
    """Cascade for distinct-value queries — omit search/like filters so text search does not empty dropdowns."""
    if not runtime_filters:
        return ""
    trimmed = []
    for rf in runtime_filters:
        if not isinstance(rf, dict):
            continue
        op = str(rf.get("operator") or "=").lower()
        if op in ("like", "like_case", "search", "contains"):
            continue
        trimmed.append(rf)
    return _build_cascade_where(trimmed, exclude_field)


def _build_cascade_where(runtime_filters: Optional[List[dict]], exclude_field: Optional[str]) -> str:
    """Build AND clauses for cascading filter-options (excludes the target field)."""
    if not runtime_filters:
        return ""
    clauses: List[str] = []
    for rf in runtime_filters:
        if not isinstance(rf, dict):
            continue
        field = _safe_sql_ident(str(rf.get("field") or ""))
        if not field or field == _safe_sql_ident(exclude_field or ""):
            continue
        for entry in _normalize_filter_entry(rf):
            ef = _safe_sql_ident(str(entry.get("field") or ""))
            if not ef or ef == _safe_sql_ident(exclude_field or ""):
                continue
            op = str(entry.get("operator") or "=").lower()
            val = entry.get("value")
            if val is None or val == "":
                continue
            if op in ("=", "!=", ">", ">=", "<", "<="):
                if isinstance(val, (int, float)):
                    clauses.append(f'"{ef}" {op} {val}')
                else:
                    safe_v = str(val).replace("'", "''")
                    clauses.append(f'"{ef}" {op} \'{safe_v}\'')
            elif op in ("like", "like_case"):
                s = str(val).replace("'", "''")
                pattern = s if (s.startswith("%") or s.endswith("%")) else f"%{s}%"
                clauses.append(f'"{ef}" ILIKE \'{pattern}\'' if op == "like" else f'"{ef}" LIKE \'{pattern}\'')
            elif op in ("in", "not_in"):
                vals = val if isinstance(val, list) else [v.strip() for v in str(val).split(",")]
                formatted = []
                for v in vals:
                    if isinstance(v, (int, float)):
                        formatted.append(str(v))
                    else:
                        formatted.append(f"'{str(v).replace(chr(39), chr(39)+chr(39))}'")
                if formatted:
                    op_sql = "IN" if op == "in" else "NOT IN"
                    clauses.append(f'"{ef}" {op_sql} ({", ".join(formatted)})')
    return " AND ".join(clauses)


def merge_runtime_filters(
    chart_query: dict, runtime_filters: Optional[List[dict]], *, narrow_only: bool = False
) -> dict:
    """Merge dashboard-level runtime filters into chart_query.filters.

    Runtime filters *replace* any existing filter on the same field — regardless
    of operator — so a dashboard-level date filter always wins over the chart's
    default.  The normalisation step (operator aliases, type coercion) is applied
    before de-duplication so the operator comparison is always apples-to-apples.
    """
    if not runtime_filters:
        return chart_query
    merged = dict(chart_query or {})
    runtime_entries: List[dict] = []
    for rf in runtime_filters:
        for entry in _normalize_filter_entry(rf):
            # The same field + operator twice: the later one wins. Different operators on one
            # field are one filter: a date range arrives as ">= from" and "<= to", and both
            # bounds must apply (keeping only the last left every range open at the start).
            runtime_entries = [
                e for e in runtime_entries
                if not (e.get("field") == entry["field"] and e.get("operator") == entry.get("operator"))
            ]
            runtime_entries.append(entry)
    # The widget's own saved filters on those fields are replaced, whatever their operator:
    # "region" on the dashboard supersedes the widget's saved "region". An embed visitor's
    # filters only narrow (narrow_only): the saved ones all stay, so a filter sent from an
    # iframe can't undo a restriction the author built into the chart.
    runtime_fields = {e["field"] for e in runtime_entries}
    existing = [
        f for f in (merged.get("filters") or []) if narrow_only or f.get("field") not in runtime_fields
    ]
    merged["filters"] = existing + runtime_entries
    return merged


def _column_of(field: Any) -> str:
    return str(field or "").strip().split(".")[-1].strip('"`[]').lower()


def exposed_filter_columns(dashboard: Any, pages: Optional[List[Any]] = None) -> set:
    """Columns a dashboard lets viewers filter on: its global filters and its pages' filters."""
    config = dashboard.config if isinstance(getattr(dashboard, "config", None), dict) else {}
    filters = list(config.get("global_filters") or [])
    for page in pages or []:
        page_filters = getattr(page, "filters", None)
        if isinstance(page_filters, list):
            filters.extend(page_filters)
    columns = {_column_of(f.get("field")) for f in filters if isinstance(f, dict) and f.get("field")}
    # Filters the desktop app saved on a column (the web shows them too).
    for f in config.get("sql_filters") or []:
        column = f.get("column") if isinstance(f, dict) and not f.get("hidden") else None
        if isinstance(column, dict) and column.get("name"):
            columns.add(_column_of(column.get("name")))
    return columns


def restrict_to_exposed(runtime_filters: Optional[List[dict]], allowed: set) -> Optional[List[dict]]:
    """An embed visitor's filters, minus any on a column the dashboard doesn't expose as a filter."""
    if not runtime_filters:
        return runtime_filters
    kept = [f for f in runtime_filters if isinstance(f, dict) and _column_of(f.get("field")) in allowed]
    return kept or None


async def embed_filter_columns(db: AsyncSession, dashboard: Any) -> set:
    """exposed_filter_columns, loading the dashboard's pages."""
    from src.modules.dashboards.models import DashboardPage

    pages = (
        await db.execute(select(DashboardPage).where(DashboardPage.dashboard_id == dashboard.id))
    ).scalars().all()
    return exposed_filter_columns(dashboard, list(pages))


def detect_filter_overrides(chart_query: dict, runtime_filters: Optional[List[dict]]) -> List[str]:
    """Human-readable warnings when a runtime filter is about to replace a
    widget's own saved filter on the same field (see merge_runtime_filters'
    docstring for why replace, not AND-combine, is the correct default here:
    AND-combining two filters on the same field can produce a contradictory,
    silently-empty result — e.g. a widget saved with region='US' AND'd
    against a dashboard filter for region='EU' returns nothing, with no
    signal why. Replace avoids that trap, but was itself silent — a widget
    built to always show one region could have that assumption invisibly
    overridden by an unrelated global filter. This surfaces it, following
    the same at-the-API-boundary warning pattern as
    detect_unsupported_runtime_filters, without changing the merge itself.
    """
    if not runtime_filters:
        return []
    existing_fields = {
        str(f.get("field")) for f in (chart_query or {}).get("filters") or [] if f.get("field")
    }
    if not existing_fields:
        return []
    warnings: List[str] = []
    seen: Set[str] = set()
    for rf in runtime_filters:
        if not isinstance(rf, dict):
            continue
        field = str(rf.get("field") or "").strip()
        if field and field in existing_fields and field not in seen:
            seen.add(field)
            warnings.append(
                f"Dashboard filter on '{field}' replaced this widget's own saved filter on the same field."
            )
    return warnings


def detect_unsupported_runtime_filters(runtime_filters: Optional[List[dict]]) -> List[str]:
    """Human-readable warnings for runtime filters that will be silently
    dropped downstream (ChartService._apply_filters_db) rather than applied.

    RELIABILITY: type='sql' runtime filters are a deliberate security control
    (see chart_service.py's _apply_filters_db comment) -- a client-supplied
    raw-SQL filter clause is never spliced into the generated query, since
    that would let a caller with only chart:edit permission UNION-SELECT
    arbitrary tables the data source's DB credential can see. That control is
    correct and untouched here. But the drop itself was silent: a user (or an
    integration) configuring a raw-SQL filter got no signal it was ignored,
    just a chart that quietly rendered as if the filter didn't exist. This
    check runs at the API boundary, before the filter reaches that deep
    enforcement point, purely to surface a warning in the response -- it is
    not itself a security boundary and must never be treated as one; the
    actual enforcement stays exactly where it was.
    """
    if not runtime_filters:
        return []
    warnings: List[str] = []
    for rf in runtime_filters:
        if not isinstance(rf, dict):
            continue
        if str(rf.get("type") or "").strip().lower() == "sql":
            field = str(rf.get("field") or "").strip() or "unknown field"
            warnings.append(
                f"Raw-SQL filter on '{field}' was not applied (not supported for security reasons)."
            )
    return warnings


def apply_drill_context(chart_query: dict, drill_context: Optional[dict], *, narrow_only: bool = False) -> dict:
    """Apply hierarchical drill-down: override x dimension and merge drill filters.

    narrow_only (embed visitors): only the chart's own saved drill path counts — a path sent in
    the request could group by any column of the table — drill filters must be on that path's
    columns, and they only narrow the saved filters."""
    if not drill_context:
        return chart_query
    merged = dict(chart_query or {})
    saved_path = merged.get("drillPath") or []
    drill_path = saved_path if narrow_only else (drill_context.get("drill_path") or saved_path)
    if not drill_path:
        return merged
    level = int(drill_context.get("level") or 0)
    if level < 0:
        level = 0
    if level >= len(drill_path):
        level = len(drill_path) - 1
    merged["x"] = drill_path[level]
    drill_filters = drill_context.get("drill_filters")
    if drill_filters and narrow_only:
        on_path = {_column_of(c) for c in drill_path}
        drill_filters = restrict_to_exposed(drill_filters, on_path)
    if drill_filters:
        merged = merge_runtime_filters(merged, drill_filters, narrow_only=narrow_only)
    return merged


async def verify_dashboard_read_access(
    db: AsyncSession,
    dashboard_id: UUID,
    *,
    current_user: Optional[dict] = None,
    embed_token: Optional[str] = None,
) -> Dashboard:
    """Allow access when user has RBAC, valid embed JWT, or dashboard is published public."""
    dash_svc = DashboardService(db)
    dashboard = await dash_svc.get_by_id(dashboard_id)
    if not dashboard:
        raise HTTPException(status_code=404, detail="Dashboard not found")

    config = dashboard.config if isinstance(dashboard.config, dict) else {}
    if config.get("is_public"):
        return dashboard

    if embed_token:
        if embed_token.startswith("eyJ"):
            try:
                from src.modules.embed import service as embed_service

                verified = await embed_service.verify_embed_token(
                    embed_token, required_scope="dashboard"
                )
                # SECURITY: `resource_id` is optional at token-creation time (see
                # embed/service.py::create_embed_token), so a dashboard-scope token
                # minted with no resource_id used to fall through to `"" in ("",
                # str(dashboard_id))`, which is always True — granting that token
                # read access to *every* dashboard in the system, not just the one
                # it was meant for. A token must now name the exact dashboard it
                # grants access to; no wildcard fallback.
                token_resource_id = verified.get("resource_id") if verified else None
                if verified and token_resource_id and str(token_resource_id) == str(dashboard_id):
                    # Defense in depth: also confirm the token's own org actually
                    # owns this dashboard, in case a resource_id is ever reused
                    # across orgs or a dashboard's project is later reassigned.
                    token_org_id = verified.get("org_id")
                    project_id = getattr(dashboard, "project_id", None)
                    if token_org_id and project_id:
                        from src.modules.project.models import Project

                        org_result = await db.execute(
                            select(Project.organization_id).where(Project.id == project_id)
                        )
                        dashboard_org_id = org_result.scalar_one_or_none()
                        if dashboard_org_id and str(dashboard_org_id) != str(token_org_id):
                            raise HTTPException(
                                status_code=403,
                                detail="Embed token is not authorized for this dashboard",
                            )
                    return dashboard
            except HTTPException:
                raise
            except Exception as exc:
                logger.debug("Embed JWT verification failed: %s", exc)
        else:
            from src.modules.dashboards.models import DashboardEmbed

            res = await db.execute(
                select(DashboardEmbed).where(
                    DashboardEmbed.dashboard_id == dashboard_id,
                    DashboardEmbed.embed_token == embed_token,
                    DashboardEmbed.is_active.is_(True),
                )
            )
            if res.scalar_one_or_none():
                return dashboard

    if current_user:
        from src.shared.access_control import check_dashboard_access

        await check_dashboard_access(current_user, str(dashboard_id))
        return dashboard

    raise HTTPException(status_code=401, detail="Authentication or embed token required")


async def build_embed_payload(
    db: AsyncSession,
    dashboard_id: UUID,
    page_id: Optional[str] = None,
    runtime_filters: Optional[List[dict]] = None,
    identity: QueryAccess = None,
    row_cap: Optional[int] = None,
    anonymous: bool = False,
    parameters: Optional[Dict[str, Any]] = None,
    fixed_parameters_only: Optional[bool] = None,
) -> Dict[str, Any]:
    """Build embed/share payload from dashboard_charts + saved layout. ``row_cap`` limits what
    an anonymous viewer receives (embed/limits.py); an anonymous viewer's filters only narrow,
    and only on columns the dashboard exposes as filters (see refresh_dashboard_charts)."""
    import copy

    dash_svc = DashboardService(db)
    dashboard = await dash_svc.get_by_id(dashboard_id)
    if not dashboard:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    if anonymous and runtime_filters:
        runtime_filters = restrict_to_exposed(runtime_filters, await embed_filter_columns(db, dashboard))

    config = dashboard.config if isinstance(dashboard.config, dict) else {}
    chart_svc = DashboardChartService(db)
    charts_with_layout = await chart_svc.list_charts_with_layout(dashboard_id)
    windows = await source_windows(db, dashboard_id)

    widgets: List[Dict[str, Any]] = []
    layouts: List[Dict[str, Any]] = []

    for chart, layout in charts_with_layout:
        layout_dict = layout if isinstance(layout, dict) else {}
        if page_id and str(layout_dict.get("page_id") or "") != str(page_id):
            continue
        chart_data = None
        exec_error: Optional[str] = None
        try:
            exec_chart = copy.deepcopy(chart)
            if runtime_filters:
                exec_chart.chart_query = merge_runtime_filters(
                    copy.deepcopy(chart.chart_query or {}), runtime_filters, narrow_only=anonymous
                )
            exec_chart = with_parameters(
                exec_chart, config, parameters,
                fixed_only=anonymous if fixed_parameters_only is None else fixed_parameters_only, windows=windows,
            )
            chart_data = cap_rows(
                await chart_svc.chart_service.execute(exec_chart, identity=identity), row_cap
            )
        except Exception as exec_err:
            exec_error = viewer_chart_error(exec_err, anonymous)
            logger.warning("Embed chart execute failed for %s: %s", chart.id, exec_err)

        chart_type = chart.chart_type or "bar"
        is_data_widget = chart_type not in ("text", "slicer", "filter") and chart.data_source_id
        if is_data_widget and not exec_error:
            validation = validate_chart_data(
                chart_type,
                chart_data,
                chart_query=chart.chart_query if isinstance(chart.chart_query, dict) else None,
            )
            if not validation.valid:
                exec_error = validation.reason or "Chart returned invalid data"

        option = chart.chart_options if isinstance(chart.chart_options, dict) else {}
        if chart_data and not exec_error:
            option = {**option, **(chart_data if isinstance(chart_data, dict) else {})}

        widgets.append(
            {
                "id": str(chart.id),
                "title": chart.title,
                "type": chart_type,
                "chart_option": option,
                "echarts_option": option,
                "dataSourceId": str(chart.data_source_id) if chart.data_source_id else None,
                "chartQuery": chart.chart_query,
                "error": exec_error,
                "success": exec_error is None,
            }
        )
        grid = {
            "i": str(chart.id),
            "x": int(layout_dict.get("x", 0)),
            "y": int(layout_dict.get("y", 0)),
            "w": int(layout_dict.get("w", 4)),
            "h": int(layout_dict.get("h", 5)),
        }
        if layout_dict.get("page_id"):
            grid["page_id"] = str(layout_dict.get("page_id"))
        layouts.append(grid)

    return {
        "id": str(dashboard.id),
        "name": dashboard.name,
        "title": dashboard.name,
        "description": dashboard.description,
        "theme": config.get("theme", "light"),
        "global_filters": config.get("global_filters") or [],
        "parameters": parameters_payload(config),
        "default_page_id": config.get("default_page_id"),
        "widgets": widgets,
        "layout": layouts,
        "config": config,
    }


def parameters_payload(config: Any) -> List[Dict[str, Any]]:
    """The parameters a viewer sees (checked; a query for choices is named, not sent)."""
    from src.modules.dashboards import parameters as P

    return [{k: v for k, v in p.items() if k != "options_sql"} | ({"options_from_data": True} if p.get("options_sql") else {})
            for p in P.read(config)]


def with_parameters(chart: Any, config: Any, picked: Optional[Dict[str, Any]], *, fixed_only: bool = False,
                    windows: Optional[Dict[str, Any]] = None) -> Any:
    """The chart as it runs with the dashboard's parameters: its marked SQL filled with the picked values (defaults
    for the rest). ``windows``: refresh settings by data source (source_windows), for the window marks. A chart
    without marks is returned as it is."""
    from src.modules.dashboards import parameters as P
    from src.modules.data.refresh_schedule import run_values

    options = getattr(chart, "chart_options", None)
    row = (windows or {}).get(str(getattr(chart, "data_source_id", "") or ""))
    sql = P.sql_for(options, config, picked, fixed_only=fixed_only, extra=run_values(row))
    if not sql or not isinstance(options, dict) or sql == options.get("sample_sql"):
        return chart
    out = copy.deepcopy(chart)
    out.chart_options = {**options, "sample_sql": sql}
    return out


async def dashboard_source_ids(db: AsyncSession, dashboard_id: UUID) -> List[str]:
    """The data sources a dashboard's widgets read."""
    from sqlalchemy import text as sql_text

    try:
        async with db.begin_nested():
            rows = (await db.execute(sql_text(
                "SELECT DISTINCT c.data_source_id::text FROM dashboard_charts dc JOIN charts c ON c.id = dc.chart_id "
                "WHERE dc.dashboard_id = :d AND c.data_source_id IS NOT NULL"), {"d": str(dashboard_id)})).scalars().all()
    except Exception:  # noqa: BLE001 - widgets still run, without a window
        logger.debug("dashboard sources read skipped", exc_info=True)
        return []
    return [str(r) for r in rows if r]


async def source_windows(db: AsyncSession, dashboard_id: UUID) -> Dict[str, Any]:
    """Refresh settings for a dashboard's data sources (their moving date windows), by source id."""
    from src.modules.data.refresh_schedule import rows_for

    return await rows_for(db, await dashboard_source_ids(db, dashboard_id))


async def dashboard_config(db: AsyncSession, dashboard_id: UUID) -> Dict[str, Any]:
    try:
        dashboard = await DashboardService(db).get_by_id(dashboard_id)
    except Exception:  # noqa: BLE001 - charts still run with their saved SQL
        return {}
    config = getattr(dashboard, "config", None)
    return config if isinstance(config, dict) else {}


DASHBOARD_REFRESH_CONCURRENCY = int(os.getenv("DASHBOARD_REFRESH_CONCURRENCY", "4"))


async def refresh_dashboard_charts(
    db: AsyncSession,
    dashboard_id: UUID,
    chart_requests: List[Dict[str, Any]],
    identity: QueryAccess = None,
    row_cap: Optional[int] = None,
    embed_columns: Optional[set] = None,
    parameters: Optional[Dict[str, Any]] = None,
    fixed_parameters_only: Optional[bool] = None,
) -> Dict[str, Any]:
    """Execute multiple dashboard charts in one request (pooled connections, server-side concurrency cap).

    embed_columns (anonymous/embed viewers): the columns the dashboard exposes as filters —
    other filters are dropped and the rest only narrow each chart (see merge_runtime_filters).
    parameters: the dashboard parameters' picked values ({id: value or [values]}); a request can carry its own.
    An anonymous viewer only picks among a parameter's fixed choices (parameters.values_for)."""
    narrow_only = embed_columns is not None
    fixed_only = narrow_only if fixed_parameters_only is None else fixed_parameters_only
    if not chart_requests:
        return {"results": [], "ok": 0, "failed": 0, "total": 0}
    dash_config = await dashboard_config(db, dashboard_id)
    windows = await source_windows(db, dashboard_id)

    chart_svc = DashboardChartService(db)
    sem = asyncio.Semaphore(DASHBOARD_REFRESH_CONCURRENCY)
    dedupe_cache: Dict[str, Dict[str, Any]] = {}

    async def _execute_one(req: Dict[str, Any]) -> Dict[str, Any]:
        chart_id = str(req.get("chart_id") or "").strip()
        widget_id = req.get("widget_id")
        runtime_filters = req.get("runtime_filters")
        drill_context = req.get("drill_context")
        if narrow_only:
            runtime_filters = restrict_to_exposed(runtime_filters, embed_columns)
        if not chart_id:
            return {
                "chart_id": chart_id,
                "widget_id": widget_id,
                "success": False,
                "error": "chart_id required",
            }

        picked = req.get("parameters") if isinstance(req.get("parameters"), dict) else parameters
        dedupe_key = f"{chart_id}:{hashlib.md5(json.dumps({'rf': runtime_filters or [], 'drill': drill_context or {}, 'p': picked or {}}, sort_keys=True, default=str).encode()).hexdigest()}"
        if dedupe_key in dedupe_cache:
            cached = dict(dedupe_cache[dedupe_key])
            cached["widget_id"] = widget_id
            cached["chart_id"] = chart_id
            return cached

        async with sem:
            try:
                chart = await chart_svc.get_chart(dashboard_id, UUID(chart_id))
                if not chart:
                    result: Dict[str, Any] = {
                        "chart_id": chart_id,
                        "widget_id": widget_id,
                        "success": False,
                        "error": "Chart not found",
                    }
                else:
                    exec_chart = chart
                    filter_warnings: List[str] = []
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
                    exec_chart = with_parameters(exec_chart, dash_config, picked, fixed_only=fixed_only, windows=windows)
                    from src.modules.charts.services.v2.chart_service import track_unapplied_filters

                    unapplied = track_unapplied_filters()
                    data = cap_rows(
                        await chart_svc.chart_service.execute(exec_chart, identity=identity), row_cap
                    )

                    validation = validate_chart_data(
                        chart.chart_type,
                        data,
                        chart_query=getattr(exec_chart, "chart_query", None),
                    )
                    if validation.valid:
                        result = {
                            "chart_id": chart_id,
                            "widget_id": widget_id,
                            "success": True,
                            "data": data,
                        }
                        if filter_warnings:
                            result["filter_warnings"] = filter_warnings
                        if unapplied:
                            # Structured so the card can say, translated, which filter it ignores.
                            result["unapplied_filters"] = list(unapplied)
                    else:
                        result = {
                            "chart_id": chart_id,
                            "widget_id": widget_id,
                            "success": False,
                            "error": viewer_chart_error(validation.reason or "Chart returned invalid data", narrow_only),
                        }
            except Exception as exc:
                logger.warning("Batch refresh failed for chart %s: %s", chart_id, exc)
                result = {
                    "chart_id": chart_id,
                    "widget_id": widget_id,
                    "success": False,
                    "error": viewer_chart_error(exc, narrow_only),
                }

        dedupe_cache[dedupe_key] = result
        return result

    results = list(await asyncio.gather(*[_execute_one(req) for req in chart_requests]))
    ok = sum(1 for r in results if r.get("success"))
    failed = len(results) - ok
    _signal_charts(identity, chart_requests, results)
    return {"results": results, "ok": ok, "failed": failed, "total": len(results)}


def _signal_charts(identity: Any, requests: List[Dict[str, Any]], results: List[Dict[str, Any]]) -> None:
    """A saved chart whose own query can't work (table or column gone, broken SQL) opens an incident; charts that
    load close theirs. Only unfiltered runs count (a viewer's filter or access isn't the chart's fault). In the
    background, so the dashboard never waits on it."""
    from src.core.ops_signals import report_failure, report_recovered_many, structural_error

    org = getattr(identity, "organization_id", None)
    if not org:
        return
    plain = {str(r.get("chart_id")) for r in requests if not r.get("runtime_filters") and not r.get("drill_context")}
    broken = [r for r in results if not r.get("success") and str(r.get("chart_id")) in plain and structural_error(r.get("error"))]
    fine = [str(r.get("chart_id")) for r in results if r.get("success") and str(r.get("chart_id")) in plain]

    async def _go() -> None:
        about: Dict[str, Any] = {}
        if broken:
            from sqlalchemy import text as _text

            from src.db.session import async_session

            async with async_session() as db:
                rows = (await db.execute(_text(
                    "SELECT id::text AS id, COALESCE(NULLIF(title, ''), 'A chart') AS title, user_id::text AS owner, "
                    "project_id::text AS project FROM charts WHERE id::text = ANY(:ids)"),
                    {"ids": [str(r.get("chart_id")) for r in broken]})).mappings().all()
            about = {r["id"]: r for r in rows}
        for r in broken:
            cid = str(r.get("chart_id"))
            info = about.get(cid) or {}
            await report_failure(org, "chart_broken", cid, name=str(info.get("title") or "A chart"),
                                 error=str(r.get("error") or ""), href=f"/chart-designer?chart={cid}",
                                 owner_user_id=info.get("owner"), project_id=info.get("project"))
        await report_recovered_many(org, "chart_broken", fine)

    if broken or fine:
        try:
            asyncio.get_running_loop().create_task(_go())
        except RuntimeError:
            pass


async def get_filter_options(
    db: AsyncSession,
    dashboard_id: UUID,
    field: str,
    data_source_id: str,
    limit: int = 100,
    table_name: Optional[str] = None,
    runtime_filters: Optional[List[dict]] = None,
    exclude_field: Optional[str] = None,
    identity: QueryAccess = None,
) -> List[Any]:
    """Distinct values for slicer / global filter dropdowns, with optional cascade."""
    if not field or not data_source_id:
        return []
    from src.modules.data.models import DataSource

    ds = await db.get(DataSource, data_source_id)
    if not ds:
        return []

    safe_field = _safe_sql_ident(field)
    if not safe_field:
        return []

    schema_info = ds.schema if isinstance(ds.schema, dict) else {}
    table = _resolve_table_for_field(schema_info, field, table_name)
    safe_table = _safe_sql_ident(str(table))
    if not safe_table:
        return []

    table_fields = _table_column_names(schema_info, table)
    if table_fields and safe_field not in table_fields:
        logger.info(
            "Skipping filter-options query: field %s is not present on table %s",
            safe_field,
            table,
        )
        return []

    cascade_filters = _runtime_filters_for_table(runtime_filters, table_fields)
    cascade = _build_cascade_where_for_options(cascade_filters, exclude_field or field)
    where_parts = [f'"{safe_field}" IS NOT NULL']
    if cascade:
        where_parts.append(f"({cascade})")
    where_sql = " AND ".join(where_parts)

    query = (
        f'SELECT DISTINCT "{safe_field}" AS v FROM "{safe_table}" '
        f"WHERE {where_sql} ORDER BY v LIMIT {int(limit)}"
    )
    try:
        ds_dict = _ds_execution_dict(ds, schema_info)
        from src.modules.data.services.multi_engine_query_service import get_multi_engine_query_service

        engine = get_multi_engine_query_service()
        result = await engine.execute_query(query, ds_dict, {}, identity=identity)
        rows = result.get("data") or result.get("rows") or []
        if isinstance(rows, list):
            return [r.get("v") if isinstance(r, dict) else r for r in rows]
    except Exception as e:
        # Was a one-line warning with no traceback — every failure reason
        # (RLS/column-security refusing a missing/insufficient identity, a
        # real connection error, a genuine data-source outage) collapsed
        # into the same frontend message ("No values found — check
        # table/column"), which sends whoever's debugging straight to the
        # wrong place when the real cause is upstream of the query entirely.
        logger.error(
            "filter-options query failed for field=%s table=%s data_source_id=%s: %s",
            field, table, data_source_id, e, exc_info=True,
        )
    return []


async def get_filter_field_stats(
    db: AsyncSession,
    dashboard_id: UUID,
    field: str,
    data_source_id: str,
    table_name: Optional[str] = None,
    runtime_filters: Optional[List[dict]] = None,
    identity: QueryAccess = None,
) -> dict:
    """Min/max numeric bounds for slider filters and numeric slicers."""
    if not field or not data_source_id:
        return {"min": None, "max": None}
    from src.modules.data.models import DataSource

    ds = await db.get(DataSource, data_source_id)
    if not ds:
        return {"min": None, "max": None}

    safe_field = _safe_sql_ident(field)
    if not safe_field:
        return {"min": None, "max": None}

    schema_info = ds.schema if isinstance(ds.schema, dict) else {}
    table = _resolve_table_for_field(schema_info, field, table_name)
    safe_table = _safe_sql_ident(str(table))
    if not safe_table:
        return {"min": None, "max": None}

    table_fields = _table_column_names(schema_info, table)
    if table_fields and safe_field not in table_fields:
        logger.info(
            "Skipping filter-field-stats query: field %s is not present on table %s",
            safe_field,
            table,
        )
        return {"min": None, "max": None}

    cascade_filters = _runtime_filters_for_table(runtime_filters, table_fields)
    cascade = _build_cascade_where_for_options(cascade_filters, field)
    where_parts = [f'"{safe_field}" IS NOT NULL']
    if cascade:
        where_parts.append(f"({cascade})")
    where_sql = " AND ".join(where_parts)

    query = (
        f'SELECT MIN("{safe_field}") AS mn, MAX("{safe_field}") AS mx '
        f'FROM "{safe_table}" WHERE {where_sql}'
    )

    def _serialize_stat_value(value: Any) -> Any:
        if value is None:
            return None
        if isinstance(value, (int, float)):
            return float(value)
        if hasattr(value, "isoformat"):
            return value.isoformat()
        try:
            return float(value)
        except (TypeError, ValueError):
            return str(value)

    try:
        ds_dict = _ds_execution_dict(ds, schema_info)
        from src.modules.data.services.multi_engine_query_service import get_multi_engine_query_service

        engine = get_multi_engine_query_service()
        result = await engine.execute_query(query, ds_dict, {}, identity=identity)
        rows = result.get("data") or result.get("rows") or []
        if isinstance(rows, list) and rows:
            row = rows[0] if isinstance(rows[0], dict) else {}
            mn = row.get("mn")
            mx = row.get("mx")
            if mn is None and mx is None:
                return {"min": None, "max": None}
            return {"min": _serialize_stat_value(mn), "max": _serialize_stat_value(mx)}
    except Exception as e:
        logger.warning("filter-field-stats query failed: %s", e)
    return {"min": None, "max": None}


async def share_dashboard(
    db: AsyncSession,
    dashboard_id: UUID,
    shared_by: str,
    shared_with: Optional[str],
    permission: str = "view",
) -> dict:
    share = DashboardShare(
        id=uuid_lib.uuid4(),
        dashboard_id=dashboard_id,
        shared_by=UUID(shared_by) if _is_uuid(shared_by) else shared_by,
        shared_with=UUID(shared_with) if shared_with and _is_uuid(shared_with) else shared_with,
        permission=permission,
        share_token=f"share_{uuid_lib.uuid4().hex[:16]}",
        is_active=True,
    )
    db.add(share)
    await db.commit()
    await db.refresh(share)
    return {
        "id": str(share.id),
        "dashboard_id": str(dashboard_id),
        "share_token": share.share_token,
        "permission": share.permission,
    }


async def publish_dashboard(db: AsyncSession, dashboard_id: UUID, make_public: bool) -> dict:
    dash_svc = DashboardService(db)
    dashboard = await dash_svc.get_by_id(dashboard_id)
    if not dashboard:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    config = dict(dashboard.config or {})
    config["is_public"] = bool(make_public)
    await dash_svc.update(dashboard, {"config": config})
    return {"success": True, "dashboard_id": str(dashboard_id), "is_public": make_public}


async def request_public_access(db: AsyncSession, dashboard_id: UUID, current_user: Any) -> dict:
    """Publish as public without sign-in. It opens now or on approval, per the organization's policy."""
    from src.modules.authentication.helpers import extract_user_payload
    from src.modules.feed.schemas import AssetType, FeedVisibility, PublicationStatus, PublishAssetRequest
    from src.modules.feed.service import FeedService

    dashboard = await DashboardService(db).get_by_id(dashboard_id)
    if not dashboard:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    result = await FeedService(db).publish_asset(
        PublishAssetRequest(asset_type=AssetType.dashboard, asset_id=dashboard_id, title=dashboard.name, description=dashboard.description,
                            project_id=getattr(dashboard, "project_id", None), visibility=FeedVisibility.public, requires_login=False,
                            status=PublicationStatus.approved),
        current_user if isinstance(current_user, dict) else extract_user_payload(current_user),
    )
    state = getattr(result.status, "value", result.status)
    if state == PublicationStatus.approved.value:
        await publish_dashboard(db, dashboard_id, True)
    return {"success": True, "dashboard_id": str(dashboard_id), "is_public": state == PublicationStatus.approved.value, "status": state}


def get_plan_limits(plan: str = "free") -> dict:
    limits = PLAN_LIMITS.get(plan, PLAN_LIMITS["free"])
    return {"plan": plan, "limits": limits}


async def _resolve_plan_limits(user_id: str, db: AsyncSession) -> dict:
    """Resolve effective dashboard plan limits for the user's organization."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return PLAN_LIMITS["free"]

    try:
        from src.modules.billing.models import OrganizationSubscription, SubscriptionPlan
        from src.modules.pricing.usage_tracker import resolve_organization_id
        from src.modules.pricing.plans import PLAN_CONFIGS
        from sqlalchemy import select, and_, or_ as _or
        from datetime import datetime, timezone

        org_id = await resolve_organization_id(user_id, db)
        if not org_id:
            return PLAN_CONFIGS.get("free", PLAN_LIMITS["free"])

        now = datetime.now(timezone.utc)
        plan_stmt = (
            select(SubscriptionPlan.limits, SubscriptionPlan.slug)
            .join(OrganizationSubscription, OrganizationSubscription.plan_id == SubscriptionPlan.id)
            .where(
                and_(
                    OrganizationSubscription.organization_id == org_id,
                    _or(
                        OrganizationSubscription.status.in_(["active", "trialing"]),
                        and_(
                            OrganizationSubscription.status == "canceled",
                            OrganizationSubscription.current_period_end > now,
                        ),
                    ),
                )
            )
            .limit(1)
        )
        row = (await db.execute(plan_stmt)).first()
        if not row:
            return PLAN_CONFIGS.get("free", PLAN_LIMITS["free"])
        limits, slug = row
        base = PLAN_CONFIGS.get(slug, PLAN_LIMITS.get(slug, PLAN_LIMITS["free"]))
        if isinstance(limits, dict):
            return {**base, **limits}
        return base
    except Exception as exc:
        logger.debug("Plan limit resolution failed, using free defaults: %s", exc)
        return PLAN_LIMITS["free"]


async def enforce_dashboard_create_limit(db: AsyncSession, user_id: str, project_id: Optional[UUID] = None) -> None:
    """Raise 403 when org has reached max_dashboards for its plan."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return

    limits = await _resolve_plan_limits(user_id, db)
    max_dashboards = limits.get("max_dashboards", -1)
    if max_dashboards is None or max_dashboards < 0:
        return

    from sqlalchemy import func, select

    stmt = select(func.count()).select_from(Dashboard)
    if project_id:
        stmt = stmt.where(Dashboard.project_id == project_id)
    count = (await db.execute(stmt)).scalar() or 0
    if count >= max_dashboards:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "dashboard_limit_reached",
                "message": f"Reached your plan limit of {max_dashboards} dashboards",
                "limit": max_dashboards,
                "current": count,
            },
        )


async def enforce_widget_create_limit(db: AsyncSession, dashboard_id: UUID, user_id: str) -> None:
    """Raise 403 when dashboard has reached max_widgets_per_dashboard for its plan."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return

    limits = await _resolve_plan_limits(user_id, db)
    max_widgets = limits.get("max_widgets_per_dashboard", -1)
    if max_widgets is None or max_widgets < 0:
        return

    from sqlalchemy import func, select

    stmt = (
        select(func.count())
        .select_from(DashboardChart)
        .where(DashboardChart.dashboard_id == dashboard_id)
    )
    count = (await db.execute(stmt)).scalar() or 0
    if count >= max_widgets:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "widget_limit_reached",
                "message": f"Reached your plan limit of {max_widgets} widgets per dashboard",
                "limit": max_widgets,
                "current": count,
            },
        )


async def assert_widget_quota_for_batch(
    db: AsyncSession,
    dashboard_id: UUID,
    user_id: str,
    batch_size: int,
) -> None:
    """Raise 403 when the dashboard cannot accept `batch_size` more widgets."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled() or batch_size <= 0:
        return

    limits = await _resolve_plan_limits(user_id, db)
    max_widgets = limits.get("max_widgets_per_dashboard", -1)
    if max_widgets is None or max_widgets < 0:
        return

    from sqlalchemy import func, select

    stmt = (
        select(func.count())
        .select_from(DashboardChart)
        .where(DashboardChart.dashboard_id == dashboard_id)
    )
    count = (await db.execute(stmt)).scalar() or 0
    if count + batch_size > max_widgets:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "widget_limit_reached",
                "message": (
                    f"Cannot add {batch_size} widgets — plan limit is {max_widgets} "
                    f"({count} already on this dashboard)"
                ),
                "limit": max_widgets,
                "current": count,
                "requested": batch_size,
            },
        )


def _is_uuid(value: str) -> bool:
    try:
        UUID(str(value))
        return True
    except (ValueError, TypeError):
        return False


async def parameter_options(db: AsyncSession, dashboard: Any, param_id: str, identity: QueryAccess = None) -> List[Any]:
    """A parameter's choices read from its data (``options_sql``), as the viewer may see them: one read-only SELECT
    on the dashboard's own data source, its first column, distinct, checked against the parameter's type."""
    from src.modules.dashboards import parameters as P
    from src.modules.data.models import DataSource
    from src.modules.data.services.multi_engine_query_service import get_multi_engine_query_service

    config = dashboard.config if isinstance(getattr(dashboard, "config", None), dict) else {}
    param = next((p for p in P.read(config) if p["id"] == param_id), None)
    if not param:
        raise HTTPException(status_code=404, detail="Parameter not found")
    if not param.get("options_sql"):
        return list(param.get("options") or [])
    src = param["options_sql"]
    sql = _read_only_select(src["sql"])
    # Only a source this dashboard's own charts read: a parameter can't open another source.
    chart_sources = {str(c.data_source_id) for c, _ in await DashboardChartService(db).list_charts_with_layout(dashboard.id)
                     if getattr(c, "data_source_id", None)}
    if src["data_source_id"] not in chart_sources:
        raise HTTPException(status_code=422, detail="Choices can only come from a data source this dashboard uses.")
    ds = (await db.execute(select(DataSource).where(DataSource.id == src["data_source_id"]))).scalar_one_or_none()
    if not ds:
        raise HTTPException(status_code=404, detail="Data source not found")
    ds_dict = {"id": ds.id, "type": ds.type, "db_type": ds.db_type, "format": ds.format, "schema": ds.schema or {},
               "connection_config": ds.connection_config, "project_id": str(ds.project_id),
               "user_id": str(ds.user_id) if ds.user_id else None, "file_path": ds.file_path}
    res = await get_multi_engine_query_service().execute_query(
        f"SELECT * FROM ({sql}) AS _aicser_choices LIMIT {P.MAX_VALUES}", ds_dict, identity=identity)
    if not res.get("success"):
        raise HTTPException(status_code=422, detail="The choices couldn't be read from the data.")
    rows = res.get("data") or []
    first = [next(iter(r.values()), None) for r in rows if isinstance(r, dict) and r]
    return P.coerce({**param, "multi": True, "options_sql": None, "options": None}, first)


def _read_only_select(sql: str) -> str:
    import sqlglot

    text_ = (sql or "").strip().rstrip(";").strip()
    try:
        statements = [s for s in sqlglot.parse(text_) if s is not None]
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=422, detail="The choices query couldn't be read.") from exc
    if len(statements) != 1 or not isinstance(statements[0], (sqlglot.exp.Select, sqlglot.exp.Union)):
        raise HTTPException(status_code=422, detail="Choices come from one SELECT.")
    return text_
