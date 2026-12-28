"""
Enhanced Chart Service with comprehensive Group By and Sorting functionality.

This service supports:

AGGREGATION:
- count: COUNT(*) - count records
- sum: SUM(field) - sum numeric field values  
- avg: AVG(field) - average of numeric field values
- max: MAX(field) - maximum field value
- min: MIN(field) - minimum field value

GROUPING:
- x (xField): Primary grouping field (required)
- groupField: Secondary grouping field (optional)

SORTING:
- sortBy: 'x' (field values), 'y' (aggregated values), 'record_order' (original)
- sortOrder: 'asc' (ascending), 'desc' (descending)
- groupSortBy: 'field' (by group field), 'order' (keep current order)
- groupOrder: 'asc' (ascending), 'desc' (descending)

EXAMPLES:
1. Count by region, sorted by region name ascending:
   { x: 'region', aggregate: 'count', sortBy: 'x', sortOrder: 'asc' }

2. Sum sales by region, sorted by total sales descending:
   { x: 'region', aggregate: 'sum', yMetric: 'sales', sortBy: 'y', sortOrder: 'desc' }

3. Multi-level grouping with sorting:
   { x: 'region', groupField: 'product', aggregate: 'sum', yMetric: 'amount', 
     sortBy: 'y', sortOrder: 'desc', groupSortBy: 'field', groupOrder: 'asc' }
"""

import uuid
import contextvars
import json
import hashlib
import os
import logging
import re
from contextlib import contextmanager
from typing import List, Optional, Dict, Any, Tuple
import math

logger = logging.getLogger(__name__)

# Point-and-click formulas (A ▢ B over two aggregated fields): ratio A÷B, change (A−B)÷B,
# difference A−B, sum A+B, product A×B. ×100 applies to ratio and change (percentages).
COMPUTED_OPERATIONS = ("ratio", "change", "difference", "sum", "product")

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from src.modules.charts.models import Chart
from src.modules.data.models import DataModelRelationship, DataSource
from src.modules.data.services.multi_engine_query_service import get_multi_engine_query_service
from src.modules.data.services.query_identity import (
    QueryAccess,
    RowSecurityDenied,
    RowSecurityIdentityRequired,
)


# The (open, close) pair each engine wraps an identifier in. A literal closing
# quote inside the name is escaped by doubling it, which holds for all three
# styles. ANSI double quotes are the default: PostgreSQL, DuckDB, Snowflake and
# the file engines all accept them. MySQL does not — it reads "user" as a string
# literal — and T-SQL only accepts them with QUOTED_IDENTIFIER ON.
_IDENTIFIER_QUOTES = {
    "mysql": ("`", "`"),
    "mariadb": ("`", "`"),
    "sqlserver": ("[", "]"),
    "mssql": ("[", "]"),
    "tsql": ("[", "]"),
    "bigquery": ("`", "`"),
    "databricks": ("`", "`"),
}
_DEFAULT_IDENTIFIER_QUOTE = ('"', '"')

# The schema to qualify a table with when neither the chart nor the source
# names one. MySQL's namespace is the database the connection already points
# at, so qualifying with anything invents a database that does not exist.
_DEFAULT_SCHEMA_BY_DIALECT: Dict[str, Optional[str]] = {
    "mysql": None,
    "mariadb": None,
    # Warehouses: the connection already names the schema / dataset / catalog, and a guessed
    # "public" is wrong there (Snowflake even treats a quoted "public" as a different name).
    "snowflake": None,
    "bigquery": None,
    "databricks": None,
    "oracle": None,
    "trino": None,
    "athena": None,
}
_DEFAULT_SCHEMA = "public"

# The dialect SQL is currently being built for. Ambient rather than threaded
# through every builder: quoting is a property of the whole statement, and
# every path that builds SQL already resolves the data source first. A
# ContextVar (not an attribute) so that dashboards rendering widgets
# concurrently on one ChartService cannot read each other's dialect.
_SQL_DIALECT: contextvars.ContextVar[str] = contextvars.ContextVar(
    "chart_sql_dialect", default="postgres"
)


def _resolve_chart_dialect(data_source: Any) -> str:
    """Normalize a data source's engine to a dialect key used for quoting."""
    if data_source is None:
        return "postgres"
    source_type = str(getattr(data_source, "type", "") or "").strip().lower()
    if source_type in ("file", "sample_duckdb"):
        return "duckdb"
    db_type = str(getattr(data_source, "db_type", "") or "").strip().lower()
    if db_type in _IDENTIFIER_QUOTES or db_type in _DEFAULT_SCHEMA_BY_DIALECT:
        return db_type
    config = getattr(data_source, "connection_config", None)
    if isinstance(config, dict):
        for key in ("db_type", "type", "dialect", "driver", "database_type"):
            candidate = str(config.get(key) or "").strip().lower()
            if candidate in _IDENTIFIER_QUOTES or candidate in _DEFAULT_SCHEMA_BY_DIALECT:
                return candidate
    return db_type or source_type or "postgres"



# Filters a SQL-bound chart couldn't apply (its SQL doesn't output that column), collected per
# execution so the dashboard can say which filter a chart ignores instead of failing silently.
_UNAPPLIED_FILTERS: "contextvars.ContextVar[Optional[List[str]]]" = contextvars.ContextVar(
    "aicser_unapplied_filters", default=None
)


def track_unapplied_filters() -> List[str]:
    """Start collecting, in the current task, the filter fields SQL-bound charts skip."""
    fields: List[str] = []
    _UNAPPLIED_FILTERS.set(fields)
    return fields

_AGGREGATE_WORDS = {"count", "sum", "avg", "mean", "min", "max", "none", "distinct_count", "count_distinct"}


def has_structured_mapping(chart_type: Optional[str], chart_query: Optional[Dict[str, Any]]) -> bool:
    """Whether a chart maps real fields (so it can run as a structured query and take dashboard
    filters). The editor stamps defaults like aggregate="count" / yMetric="count" on every query;
    those alone are not a mapping, or a chart built on compiled SQL would run as a meaningless
    structured query (one "Total" row per record) instead of its SQL. A KPI's bare count is a
    real mapping."""
    q = chart_query or {}
    if not q.get("tableName"):
        return False
    y_metric = q.get("yMetric")
    if (
        q.get("x")
        or q.get("xField")
        or (isinstance(q.get("yMetrics"), list) and len(q["yMetrics"]) > 0)
        or (isinstance(q.get("xMetrics"), list) and len(q["xMetrics"]) > 0)
        or (isinstance(y_metric, str) and y_metric and y_metric.lower() not in _AGGREGATE_WORDS)
    ):
        return True
    return str(chart_type or "").lower() in ("stat", "gauge", "kpi") and bool(q.get("aggregate") or y_metric)


def runs_own_sql(chart_type: Optional[str], chart_query: Optional[Dict[str, Any]], chart_options: Any = None) -> bool:
    """True when the chart executes its own SQL (saved query, query snapshot, compiled or template
    SQL) rather than a structured query, so dashboard filters can't be applied to it."""
    q = chart_query or {}
    if q.get("query_snapshot_id") or q.get("snapshot_id") or q.get("saved_query_id"):
        return True
    if has_structured_mapping(chart_type, q):
        return False
    return bool(str(q.get("compiled_semantic_sql") or "").strip() or own_sql(q, chart_options))


def own_sql(chart_query: Optional[Dict[str, Any]], chart_options: Any = None) -> str:
    """The SQL a chart carries itself. Charts the agent and chat saved kept it in chart_query.sql, which nothing ran:
    they drew one "Total" bar counting the table instead of their own result."""
    opts = chart_options if isinstance(chart_options, dict) else {}
    for sql in (opts.get("sample_sql"), (chart_query or {}).get("sql")):
        if isinstance(sql, str) and sql.strip():
            return sql
    return ""

class ChartService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # =========================================================
    # SQL DIALECT
    # =========================================================
    @staticmethod
    @contextmanager
    def _sql_dialect(dialect: str):
        """Build SQL for ``dialect`` for the duration of the block."""
        token = _SQL_DIALECT.set(str(dialect or "postgres").strip().lower())
        try:
            yield
        finally:
            _SQL_DIALECT.reset(token)

    @staticmethod
    def _current_dialect() -> str:
        return _SQL_DIALECT.get()

    @staticmethod
    def _bind_sql_dialect(data_source: Any) -> str:
        """Build SQL for ``data_source``'s engine from here on.

        Deliberately not scoped to a block: the builders are long and every one
        of them binds on entry, so there is no window in which a stale dialect
        can be read. A ContextVar set is confined to the running task — asyncio
        copies the context per task — so one request cannot change another's.
        """
        dialect = _resolve_chart_dialect(data_source)
        _SQL_DIALECT.set(dialect)
        return dialect

    @classmethod
    def _default_schema(cls) -> Optional[str]:
        """The fallback schema for the current dialect, or None if it has none."""
        return _DEFAULT_SCHEMA_BY_DIALECT.get(cls._current_dialect(), _DEFAULT_SCHEMA)

    @classmethod
    def _quote_raw_identifier(cls, part: str) -> str:
        """Quote one identifier part for the current dialect, escaping the quote.

        Takes the part as given: callers that need validation run it through
        `_is_valid_field_name` first. Escaping still happens here so this
        primitive is never the weak link if a caller forgets.
        """
        open_q, close_q = _IDENTIFIER_QUOTES.get(
            cls._current_dialect(), _DEFAULT_IDENTIFIER_QUOTE
        )
        return f"{open_q}{str(part).replace(close_q, close_q * 2)}{close_q}"

    @staticmethod
    def _sample_duckdb_file_available() -> bool:
        from src.shared.sample_data.generate_duckdb import resolve_sample_duckdb_path

        return resolve_sample_duckdb_path() is not None

    # =========================================================
    # CRUD
    # =========================================================
    async def create(self, data: dict, commit: bool = True) -> Chart:
        from src.modules.data.services.project_scope import dashboard_project, ensure_source_in_project

        # Data stays in its project: every creator (studio, library, AI build, remix) goes through here.
        project = data.get("project_id") or await dashboard_project(self.db, data.get("dashboard_id"))
        await ensure_source_in_project(self.db, data.get("data_source_id"), project)
        chart = Chart(**data)
        self.db.add(chart)
        await self.db.flush()
        await self.db.refresh(chart)
        if commit:
            await self.db.commit()
        return chart

    async def chart_project(self, chart: Chart) -> Optional[str]:
        """The project a chart belongs to: its own, else its dashboard's (a linked chart's first placement)."""
        from src.modules.data.services.project_scope import dashboard_project

        if getattr(chart, "project_id", None):
            return str(chart.project_id)
        dash = await dashboard_project(self.db, getattr(chart, "dashboard_id", None))
        if dash or getattr(chart, "id", None) is None:
            return dash
        row = (
            await self.db.execute(
                text(
                    "SELECT d.project_id FROM dashboard_charts dc JOIN dashboards d ON d.id = dc.dashboard_id "
                    "WHERE dc.chart_id = :cid AND d.project_id IS NOT NULL LIMIT 1"
                ),
                {"cid": str(chart.id)},
            )
        ).first()
        return str(row[0]) if row else None

    async def get(self, chart_id: uuid.UUID) -> Optional[Chart]:
        if not isinstance(chart_id, uuid.UUID):
            chart_id = uuid.UUID(str(chart_id))
        stmt = select(Chart).where(Chart.id == chart_id)
        res = await self.db.execute(stmt)
        return res.scalar_one_or_none()

    async def list(self) -> List[Chart]:
        stmt = select(Chart)
        res = await self.db.execute(stmt)
        return res.scalars().all()

    async def update(self, chart: Chart, data: dict) -> Chart:
        from src.shared.asset_revisions import CHART_FIELDS, keep

        await keep(self.db, "chart", chart.id, {f: getattr(chart, f, None) for f in CHART_FIELDS})
        if any(k in data for k in ("data_source_id", "project_id", "dashboard_id")):
            from src.modules.data.services.project_scope import ensure_source_in_project

            await ensure_source_in_project(
                self.db,
                data.get("data_source_id") or getattr(chart, "data_source_id", None),
                data.get("project_id") or await self.chart_project(chart),
            )
        for key, value in data.items():
            if not hasattr(chart, key):
                continue
            # Allow clearing nullable org fields (collection_id, tags overwrite, etc.)
            if value is None and key in ("collection_id", "dashboard_id", "last_opened_at"):
                setattr(chart, key, None)
            elif value is not None:
                setattr(chart, key, value)
        await self.db.flush()
        await self.db.refresh(chart)
        return chart

    async def delete(self, chart: Chart) -> None:
        """Soft-delete chart into trash (unlink dashboard placements; keep row)."""
        from datetime import datetime, timezone

        chart_id = getattr(chart, "id", None)
        if chart_id is not None:
            await self.db.execute(
                text("DELETE FROM dashboard_charts WHERE chart_id = :cid"),
                {"cid": str(chart_id)},
            )
        if hasattr(chart, "is_deleted"):
            chart.is_deleted = True
            if hasattr(chart, "deleted_at"):
                chart.deleted_at = datetime.now(timezone.utc).replace(tzinfo=None)  # the column has no time zone
            await self.db.flush()
            await self.db.commit()
            return
        await self.db.delete(chart)
        await self.db.flush()
        await self.db.commit()

    async def restore(self, chart: Chart) -> Chart:
        if hasattr(chart, "is_deleted"):
            chart.is_deleted = False
        if hasattr(chart, "deleted_at"):
            chart.deleted_at = None
        await self.db.flush()
        await self.db.commit()
        await self.db.refresh(chart)
        return chart

    async def purge(self, chart: Chart) -> None:
        """Permanently delete a chart row (and any leftover placements). Refused under legal hold."""
        from src.shared.legal_hold import refuse_if_held

        await refuse_if_held(self.db, getattr(chart, "project_id", None))
        chart_id = getattr(chart, "id", None)
        if chart_id is not None:
            await self.db.execute(
                text("DELETE FROM dashboard_charts WHERE chart_id = :cid"),
                {"cid": str(chart_id)},
            )
        await self.db.delete(chart)
        await self.db.flush()
        await self.db.commit()

    async def list_by_user_id_and_project_id(self, user_id: uuid.UUID, project_id: uuid.UUID) -> List[Chart]:
        if not isinstance(user_id, uuid.UUID):
            user_id = uuid.UUID(str(user_id))
        if not isinstance(project_id, uuid.UUID):
            project_id = uuid.UUID(str(project_id))
        stmt = select(Chart).where(Chart.user_id == user_id, Chart.project_id == project_id)
        res = await self.db.execute(stmt)
        return res.scalars().all()

    async def list_by_user_id(self, user_id: uuid.UUID) -> List[Chart]:
        if not isinstance(user_id, uuid.UUID):
            user_id = uuid.UUID(str(user_id))
        stmt = select(Chart).where(Chart.user_id == user_id, Chart.project_id.is_(None))
        res = await self.db.execute(stmt)
        return res.scalars().all()

    async def list_by_project_id(self, project_id: uuid.UUID) -> List[Chart]:
        """EE: list all standalone charts in a project (project-scoped, shared across members)."""
        if not isinstance(project_id, uuid.UUID):
            project_id = uuid.UUID(str(project_id))
        stmt = select(Chart).where(Chart.project_id == project_id)
        res = await self.db.execute(stmt)
        return res.scalars().all()

    def _resolve_table_and_schema(
        self, schema_info: Any
    ) -> tuple[Optional[str], Optional[str]]:
        """Resolves (table, schema) from schema_info, supporting various formats.

        The schema is None when the source names none and the dialect has no
        default one to fall back on.
        """
        default_schema = self._default_schema()
        if not schema_info:
            return None, default_schema

        schema_info = self._schema_dict(schema_info)
        
        if not isinstance(schema_info, dict):
            return None, default_schema
        
        # 1. Direct 'table' and 'schema' keys
        table = schema_info.get("table")
        schema = schema_info.get("schema") or default_schema
        if table:
            return table, schema
            
        # 2. 'tables' list
        tables = schema_info.get("tables")
        if isinstance(tables, list) and len(tables) > 0:
            target = tables[0]
            for t in tables:
                if t.get("active") or t.get("is_active"):
                    target = t
                    break
            return target.get("name"), target.get("schema") or schema_info.get("schema") or default_schema
            
        return None, default_schema

    def _schema_dict(self, schema_info: Any) -> Dict[str, Any]:
        if isinstance(schema_info, dict):
            return schema_info
        if isinstance(schema_info, str):
            try:
                parsed = json.loads(schema_info)
                return parsed if isinstance(parsed, dict) else {}
            except Exception:
                return {}
        return {}

    def _resolve_table_from_chart(
        self, chart_query: Optional[Dict], schema_info: Any
    ) -> tuple[Optional[str], Optional[str]]:
        """Prefer explicit chart_query.tableName over schema default table."""
        cq = chart_query or {}
        explicit = cq.get("tableName")
        if explicit and isinstance(explicit, str) and explicit.strip():
            raw = explicit.strip().strip('"')
            if "." in raw:
                schema_part, table_part = raw.split(".", 1)
                return (
                    self._canonical_schema_table_name(table_part.strip(), schema_info),
                    schema_part.strip() or self._default_schema(),
                )
            # RELIABILITY: a bare tableName (no "schema.table" dot) used to
            # resolve to self._default_schema() unconditionally, ignoring
            # schema_info entirely -- wrong for any data source whose tables
            # live in a named schema other than the default (e.g. the
            # multi-domain sample DuckDB, where education's tables are under
            # "education", not "main"). Dashboard widgets generated with a
            # bare tableName ("grades") then queried a table that doesn't
            # exist in the default schema, the query raised, and -- for
            # sample_duckdb sources specifically -- that exception was
            # silently swallowed into _sample_template_fallback_result's
            # fabricated placeholder data ("Segment A/B/C/D") instead of a
            # real error, so the widget looked like it worked while showing
            # entirely made-up numbers. _base_table_schema_name already does
            # exactly this per-table schema lookup correctly (used at 3 other
            # call sites in this file) -- reuse it here instead of defaulting.
            return (
                self._canonical_schema_table_name(raw, schema_info),
                self._base_table_schema_name(schema_info, raw),
            )
        return self._resolve_table_and_schema(schema_info)

    def _is_valid_table_reference(self, ref: str) -> bool:
        if not ref or not isinstance(ref, str):
            return False
        return bool(re.match(r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$", ref.strip()))

    def _table_alias_from_ref(self, ref: str) -> str:
        return ref.strip().split(".")[-1]

    @staticmethod
    def _qualified_table_ref(schema: Optional[str], table: str) -> str:
        """``schema.table``, or just ``table`` when there is no schema.

        MySQL resolves an unqualified name against the connected database, so
        an absent schema must stay absent rather than become a made-up prefix.
        """
        clean_schema = str(schema or "").strip()
        clean_table = str(table or "").strip()
        return f"{clean_schema}.{clean_table}" if clean_schema else clean_table

    def _quote_table_reference(self, ref: str) -> str:
        """Quote schema/table references for SQL engines such as PostgreSQL.

        PostgreSQL folds unquoted mixed-case identifiers to lower case. A source
        table named "QuizAttempt" must therefore be emitted as
        "public"."QuizAttempt", not public.QuizAttempt.
        """
        clean_ref = str(ref or "").strip()
        if not self._is_valid_table_reference(clean_ref):
            raise ValueError(f"Invalid table reference: {ref}")
        return self._quote_identifier(clean_ref)

    def _quote_table_alias(self, alias: str) -> str:
        clean_alias = str(alias or "").strip()
        if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", clean_alias):
            raise ValueError(f"Invalid table alias: {alias}")
        return self._quote_identifier(clean_alias)

    def _format_table_reference(self, ref: str, alias: Optional[str] = None) -> str:
        clean_ref = str(ref or "").strip()
        if not self._is_valid_table_reference(clean_ref):
            raise ValueError(f"Invalid table reference: {ref}")
        clean_alias = str(alias or self._table_alias_from_ref(clean_ref)).strip()
        if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", clean_alias):
            clean_alias = self._table_alias_from_ref(clean_ref)
        quoted_ref = self._quote_table_reference(clean_ref)
        return f"{quoted_ref} AS {self._quote_table_alias(clean_alias)}" if clean_alias else quoted_ref

    def _build_from_clause(self, base_table: str, joins: Optional[List[Dict]]) -> str:
        if not joins:
            return self._format_table_reference(base_table)
        clause = self._format_table_reference(base_table)
        for join in joins:
            if not isinstance(join, dict):
                continue
            join_table = join.get("table") or join.get("alias")
            if not join_table:
                continue
            if not self._is_valid_table_reference(str(join_table)):
                continue
            join_type = str(join.get("type") or "LEFT").upper()
            if join_type not in ("LEFT", "RIGHT", "INNER", "FULL", "OUTER"):
                join_type = "LEFT"
            on = join.get("on")
            if isinstance(on, dict):
                left = on.get("left")
                right = on.get("right")
                if not left or not right:
                    continue
                if not self._is_valid_field_name(left) or not self._is_valid_field_name(right):
                    continue
                on_sql = f"{self._quote_identifier(left)} = {self._quote_identifier(right)}"
            elif isinstance(on, str) and on.strip():
                on_sql = on.strip()
            else:
                continue
            join_alias = join.get("alias") or self._table_alias_from_ref(str(join_table))
            clause += f" {join_type} JOIN {self._format_table_reference(str(join_table), str(join_alias))} ON {on_sql}"
        return clause

    def _quote_known_table_refs_in_sql(self, sql: str, schema_info: Any) -> str:
        """Quote known schema table references in saved/template SQL.

        Older generated widgets may have persisted SQL such as
        ``FROM public.QuizAttempt``. Normalize those references before execution
        so existing dashboards keep working after schema introspection discovers
        mixed-case PostgreSQL tables.
        """
        schema_info = self._schema_dict(schema_info)
        if not sql or not schema_info:
            return sql
        tables = schema_info.get("tables") or []
        if not isinstance(tables, list):
            return sql

        normalized = sql
        refs: List[tuple[str, str]] = []
        for table in tables:
            if not isinstance(table, dict):
                continue
            name = str(table.get("name") or "").strip()
            schema = str(
                table.get("schema") or schema_info.get("schema") or self._default_schema() or ""
            ).strip()
            if not name:
                continue
            if self._is_valid_table_reference(name):
                refs.append((name, self._quote_table_reference(name)))
            if schema and self._is_valid_table_reference(f"{schema}.{name}"):
                refs.append((f"{schema}.{name}", self._quote_table_reference(f"{schema}.{name}")))

        for raw_ref, quoted_ref in sorted(refs, key=lambda item: len(item[0]), reverse=True):
            pattern = re.compile(
                rf'(?i)\b(FROM|JOIN)\s+({re.escape(raw_ref)})(?=\s|$)',
            )
            normalized = pattern.sub(lambda m: f"{m.group(1)} {quoted_ref}", normalized)
        return normalized

    def _unquote_sql_identifier_ref(self, ref: str) -> str:
        parts = [part.strip().strip('"').strip("`") for part in str(ref or "").split(".")]
        return ".".join(part for part in parts if part)

    def _base_table_schema_name(self, schema_info: Any, table_name: str) -> Optional[str]:
        schema_info = self._schema_dict(schema_info)
        wanted = self._bare_table_name(table_name).lower()
        for table in schema_info.get("tables") or []:
            if not isinstance(table, dict) or not table.get("name"):
                continue
            if self._bare_table_name(table.get("name")).lower() == wanted:
                return table.get("schema") or schema_info.get("schema") or self._default_schema()
        return schema_info.get("schema") or self._default_schema()

    def _rewrite_sql_fk_display_labels(self, sql: str, schema_info: Any) -> str:
        """Rewrite simple saved/compiled SQL FK groupings to friendly labels.

        Example:
          SELECT "userId", SUM(...) FROM "QuizAttempt" GROUP BY "userId"
        becomes a LEFT JOIN to "User" and selects User.name as x.
        """
        if not sql:
            return sql
        select_match = re.match(r'(?is)^\s*SELECT\s+((?:"[^"]+"|`[^`]+`|[A-Za-z_][A-Za-z0-9_]*))\s*,', sql)
        from_match = re.search(
            r'(?is)\bFROM\s+((?:"[^"]+"|`[^`]+`|[A-Za-z_][A-Za-z0-9_]*)(?:\.(?:"[^"]+"|`[^`]+`|[A-Za-z_][A-Za-z0-9_]*))?)',
            sql,
        )
        if not select_match or not from_match:
            return sql

        raw_x = select_match.group(1)
        raw_base_ref = from_match.group(1)
        x_column = self._unquote_sql_identifier_ref(raw_x).split(".")[-1]
        base_table = self._bare_table_name(self._unquote_sql_identifier_ref(raw_base_ref))
        if not x_column or not base_table:
            return sql

        inferred = self._infer_fk_display_dimension(schema_info, base_table, x_column, [])
        if not inferred or not inferred.get("join"):
            return sql

        join = inferred["join"]
        on = join.get("on") if isinstance(join, dict) else None
        if not isinstance(on, dict):
            return sql

        base_schema = self._base_table_schema_name(schema_info, base_table)
        from_sql = self._format_table_reference(
            self._qualified_table_ref(base_schema, base_table), base_table
        )
        join_sql = self._format_table_reference(str(join["table"]), str(join.get("alias") or join["table"]))
        on_sql = f"{self._quote_identifier(on['left'])} = {self._quote_identifier(on['right'])}"
        rewritten = sql[:from_match.start()] + f"FROM {from_sql} LEFT JOIN {join_sql} ON {on_sql}" + sql[from_match.end():]

        rewritten = re.sub(
            rf'(?is)^(\s*SELECT\s+){re.escape(raw_x)}(\s*,)',
            lambda m: f"{m.group(1)}{inferred['expression']} AS x{m.group(2)}",
            rewritten,
            count=1,
        )
        group_pattern = re.compile(rf'(?is)\bGROUP\s+BY\s+{re.escape(raw_x)}(?=\s+(ORDER\s+BY|LIMIT)\b|\s*$)')
        rewritten = group_pattern.sub(f"GROUP BY {inferred['expression']}", rewritten, count=1)
        return rewritten

    def _bare_table_name(self, table: Optional[str]) -> str:
        if not table:
            return ""
        return str(table).split(".")[-1].strip()

    @staticmethod
    def _logical_table_name(table: Optional[str]) -> str:
        bare = str(table or "").split(".")[-1].strip().lower()
        return re.sub(r"^sheet_\d+_", "", bare)

    def _schema_table_alias_map(self, schema_info: Any) -> Dict[str, str]:
        schema_info = self._schema_dict(schema_info)
        """Map logical/short table aliases to physical schema table names.

        Uploaded workbook sheets are stored as physical tables such as
        ``sheet_0_dim_campaign``. Semantic hints and LLM output often refer to
        the logical table name ``dim_campaign``. Canonicalizing that here keeps
        chart execution single-table when the selected sheet already contains
        the field, instead of requiring a nonexistent modeled relationship.
        """
        tables = schema_info.get("tables") if isinstance(schema_info, dict) else []
        aliases: Dict[str, str] = {}
        if not isinstance(tables, list):
            return aliases
        for table in tables:
            if not isinstance(table, dict) or not table.get("name"):
                continue
            physical = self._bare_table_name(table.get("name"))
            if not physical:
                continue
            physical_lower = physical.lower()
            aliases.setdefault(physical_lower, physical)
            aliases.setdefault(self._logical_table_name(physical), physical)
        return aliases

    def _canonical_schema_table_name(self, table: Optional[str], schema_info: Any) -> str:
        bare = self._bare_table_name(table)
        if not bare:
            return ""
        aliases = self._schema_table_alias_map(schema_info)
        return aliases.get(bare.lower()) or aliases.get(self._logical_table_name(bare)) or bare

    def _schema_column_table_map(self, schema_info: Any) -> Dict[str, List[str]]:
        schema_info = self._schema_dict(schema_info)
        tables = schema_info.get("tables") if isinstance(schema_info, dict) else []
        column_tables: Dict[str, List[str]] = {}
        if not isinstance(tables, list):
            return column_tables
        for table in tables:
            if not isinstance(table, dict) or not table.get("name"):
                continue
            table_name = self._bare_table_name(table.get("name"))
            for col in table.get("columns") or []:
                col_name = col.get("name") if isinstance(col, dict) else col
                if not col_name:
                    continue
                column_tables.setdefault(str(col_name).lower(), []).append(table_name)
        return column_tables

    def _schema_table_columns_map(self, schema_info: Any) -> Dict[str, List[str]]:
        schema_info = self._schema_dict(schema_info)
        tables = schema_info.get("tables") if isinstance(schema_info, dict) else []
        table_columns: Dict[str, List[str]] = {}
        if not isinstance(tables, list):
            return table_columns
        for table in tables:
            if not isinstance(table, dict) or not table.get("name"):
                continue
            table_name = self._bare_table_name(table.get("name"))
            columns: List[str] = []
            for col in table.get("columns") or []:
                col_name = col.get("name") if isinstance(col, dict) else col
                if col_name:
                    columns.append(str(col_name))
            table_columns[table_name] = columns
        return table_columns

    def _schema_column_type_map(self, schema_info: Any) -> Dict[str, Dict[str, str]]:
        """table -> {column_lower: normalized_type_family}."""
        schema_info = self._schema_dict(schema_info)
        tables = schema_info.get("tables") if isinstance(schema_info, dict) else []
        type_map: Dict[str, Dict[str, str]] = {}
        if not isinstance(tables, list):
            return type_map
        for table in tables:
            if not isinstance(table, dict) or not table.get("name"):
                continue
            table_name = self._bare_table_name(table.get("name"))
            cols: Dict[str, str] = {}
            for col in table.get("columns") or []:
                if not isinstance(col, dict) or not col.get("name"):
                    continue
                cols[str(col["name"]).lower()] = self._type_family(col.get("type"))
            type_map[table_name] = cols
        return type_map

    @staticmethod
    def _type_family(raw_type: Any) -> str:
        t = str(raw_type or "").upper()
        if any(k in t for k in ("INT", "DECIMAL", "NUMERIC", "DOUBLE", "FLOAT", "REAL", "NUMBER")):
            return "number"
        if any(k in t for k in ("DATE", "TIME")):
            return "date"
        if "BOOL" in t:
            return "bool"
        if any(k in t for k in ("CHAR", "TEXT", "STRING", "UUID")):
            return "text"
        return "unknown"

    def _schema_tables_by_bare_name(self, schema_info: Any) -> Dict[str, Dict[str, Any]]:
        schema_info = self._schema_dict(schema_info)
        tables = schema_info.get("tables") if isinstance(schema_info, dict) else []
        by_name: Dict[str, Dict[str, Any]] = {}
        if not isinstance(tables, list):
            return by_name
        for table in tables:
            if not isinstance(table, dict) or not table.get("name"):
                continue
            by_name[self._bare_table_name(table.get("name")).lower()] = table
        return by_name

    def _schema_column_names_for_table(self, table: Dict[str, Any]) -> Dict[str, str]:
        names: Dict[str, str] = {}
        for col in table.get("columns") or []:
            name = col.get("name") if isinstance(col, dict) else col
            if name:
                names[str(name).lower()] = str(name)
        return names

    def _fk_root_from_column(self, column: str) -> str:
        name = str(column or "").strip()
        lower = name.lower()
        if lower.endswith("_id"):
            return name[:-3]
        if lower.endswith("id") and len(name) > 2:
            return name[:-2]
        if lower.endswith("_key"):
            return name[:-4]
        if lower.endswith("key") and len(name) > 3:
            return name[:-3]
        return ""

    def _choose_display_column(self, target_table: Dict[str, Any]) -> Optional[str]:
        columns = self._schema_column_names_for_table(target_table)
        priority = [
            "name",
            "title",
            "displayname",
            "display_name",
            "fullname",
            "full_name",
            "username",
            "email",
            "label",
            "code",
            "slug",
        ]
        for candidate in priority:
            if candidate in columns:
                return columns[candidate]
        for lower_name, original in columns.items():
            if lower_name == "id" or lower_name.endswith(("id", "_id", "key", "_key")):
                continue
            return original
        return None

    def _infer_fk_display_dimension(
        self,
        schema_info: Any,
        base_table: str,
        x_field: Optional[str],
        joins: List[Dict[str, Any]],
    ) -> Optional[Dict[str, Any]]:
        """Use related table labels for FK dimensions, e.g. userId -> User.name."""
        if not x_field or not isinstance(x_field, str):
            return None
        parts = [part.strip() for part in str(x_field).split(".") if part.strip()]
        column = parts[-1] if parts else ""
        explicit_table = self._bare_table_name(parts[-2]) if len(parts) >= 2 else ""
        if explicit_table and explicit_table.lower() != base_table.lower():
            return None
        root = self._fk_root_from_column(column)
        if not root:
            return None

        tables = self._schema_tables_by_bare_name(schema_info)
        target_table: Optional[Dict[str, Any]] = None
        target_name = ""
        root_lower = root.lower()
        candidates = [
            root_lower,
            f"{root_lower}s",
            root_lower.rstrip("s"),
        ]
        for candidate in candidates:
            if candidate in tables:
                target_table = tables[candidate]
                target_name = self._bare_table_name(target_table.get("name"))
                break
        if not target_table or not target_name:
            return None

        target_columns = self._schema_column_names_for_table(target_table)
        target_id = target_columns.get("id")
        display_col = self._choose_display_column(target_table)
        if not target_id or not display_col:
            return None

        type_map = self._schema_column_type_map(schema_info)
        if not self._join_columns_compatible(type_map, base_table, column, target_name, target_id):
            return None

        joined = {
            self._bare_table_name(j.get("alias") or j.get("table")).lower()
            for j in joins
            if isinstance(j, dict)
        }
        join: Optional[Dict[str, Any]] = None
        if target_name.lower() not in joined:
            schema_name = target_table.get("schema") or schema_info.get("schema") or self._default_schema()
            table_ref = self._qualified_table_ref(schema_name, target_name)
            join = {
                "table": table_ref,
                "alias": target_name,
                "type": "LEFT",
                "modelJoin": True,
                "inferredDisplayJoin": True,
                "on": {
                    "left": f"{base_table}.{column}",
                    "right": f"{target_name}.{target_id}",
                },
            }

        display_sql = self._quote_identifier(f"{target_name}.{display_col}")
        fk_sql = self._quote_identifier(f"{base_table}.{column}")
        # Fall back to the raw FK only when the label is blank/null. Existing
        # dashboards still show all categories even if a dimension row is missing.
        expression = f"COALESCE(NULLIF({display_sql}, ''), {fk_sql})"
        return {
            "join": join,
            "expression": expression,
            "target_table": target_name,
            "display_column": display_col,
        }

    def _join_columns_compatible(
        self,
        type_map: Dict[str, Dict[str, str]],
        left_table: str,
        left_col: str,
        right_table: str,
        right_col: str,
    ) -> bool:
        """A join is only sound when both sides share a comparable type family.

        Unknown/missing types are treated as compatible so we never reject a join
        just because the schema lacks type metadata — we only skip clear
        mismatches (e.g. INT date_id joined to a TEXT order_id)."""
        left = (type_map.get(left_table) or {}).get(left_col.lower())
        right = (type_map.get(right_table) or {}).get(right_col.lower())
        if not left or not right or "unknown" in (left, right):
            return True
        return left == right

    def _infer_join_from_schema(self, schema_info: Any, base_table: str, target_table: str) -> Optional[Dict[str, Any]]:
        table_columns = self._schema_table_columns_map(schema_info)
        base_columns = table_columns.get(base_table) or []
        target_columns = table_columns.get(target_table) or []
        if not base_columns or not target_columns:
            return None

        base_by_lower = {c.lower(): c for c in base_columns}
        target_by_lower = {c.lower(): c for c in target_columns}
        common = set(base_by_lower).intersection(target_by_lower)

        target_root = target_table
        if target_root.startswith("dim_"):
            target_root = target_root[4:]
        preferred = [
            f"{target_root}_id",
            "id",
            f"{target_table}_id",
        ]
        preferred.extend(sorted(c for c in common if c.endswith("_id")))
        preferred.extend(sorted(common))

        for candidate in preferred:
            key = candidate.lower()
            if key in common:
                base_column = base_by_lower[key]
                target_column = target_by_lower[key]
                return {
                    "table": target_table,
                    "alias": target_table,
                    "type": "LEFT",
                    "on": {
                        "left": f"{base_table}.{base_column}",
                        "right": f"{target_table}.{target_column}",
                    },
                }
        return None

    def _field_ref_parts(self, value: Any) -> tuple[str, str]:
        if not isinstance(value, str):
            return "", ""
        parts = [p.strip().lower() for p in value.split(".") if p.strip()]
        if len(parts) < 2:
            return "", parts[-1] if parts else ""
        return self._bare_table_name(parts[-2]), parts[-1]

    def _join_matches_relationship(self, join: Dict[str, Any], rel: DataModelRelationship) -> bool:
        if not isinstance(join, dict):
            return False

        join_rel_id = join.get("relationshipId") or join.get("relationship_id")
        if join_rel_id and str(join_rel_id) == str(rel.id):
            return True

        on = join.get("on")
        if isinstance(on, str) and "=" in on:
            left, right = [part.strip() for part in on.split("=", 1)]
        elif isinstance(on, dict):
            left = on.get("left")
            right = on.get("right")
        else:
            return False

        left_ref = self._field_ref_parts(left)
        right_ref = self._field_ref_parts(right)
        from_ref = (
            self._bare_table_name(rel.from_table).lower(),
            str(rel.from_column).strip().lower(),
        )
        to_ref = (
            self._bare_table_name(rel.to_table).lower(),
            str(rel.to_column).strip().lower(),
        )
        return (left_ref == from_ref and right_ref == to_ref) or (
            left_ref == to_ref and right_ref == from_ref
        )

    def _relationship_for_join(
        self,
        join: Dict[str, Any],
        relationships: List[DataModelRelationship],
    ) -> Optional[DataModelRelationship]:
        for rel in relationships:
            if self._join_matches_relationship(join, rel):
                return rel
        return None

    def _missing_relationship_error(self, base_table: str, target_tables: set[str]) -> ValueError:
        tables = ", ".join(sorted(target_tables))
        return ValueError(
            "Missing active data model relationship for chart query. "
            f"Create or activate a relationship from {base_table} to {tables}."
        )

    def _field_table(
        self,
        field: Optional[str],
        base_table: str,
        column_tables: Dict[str, List[str]],
        table_aliases: Optional[Dict[str, str]] = None,
    ) -> Optional[str]:
        if not field or not isinstance(field, str):
            return None
        clean = field.strip()
        if "." in clean:
            explicit = self._bare_table_name(clean.rsplit(".", 1)[0])
            return (table_aliases or {}).get(explicit.lower()) or explicit
        candidates = column_tables.get(clean.lower()) or []
        if base_table in candidates:
            return base_table
        return candidates[0] if candidates else None

    def _qualify_field(self, field: Optional[str], table: Optional[str]) -> Optional[str]:
        if not field or not table:
            return field
        if "." in str(field):
            return f"{self._bare_table_name(table)}.{str(field).rsplit('.', 1)[-1].strip()}"
        return f"{self._bare_table_name(table)}.{field}"

    async def _apply_modeled_joins_to_chart_query(
        self,
        data_source: DataSource,
        chart_query: Dict[str, Any],
        x_field: Optional[str],
        y_metric: Optional[str],
        y_metrics: Optional[List[Dict[str, Any]]],
        y_metrics_secondary: Optional[List[Dict[str, Any]]],
        group_field: Optional[str],
        filters: Optional[List[Dict[str, Any]]] = None,
    ) -> tuple[Dict[str, Any], Optional[str], Optional[str], Optional[List[Dict[str, Any]]], Optional[List[Dict[str, Any]]], Optional[str]]:
        """Apply active modeled joins and qualify fields for multi-table charts."""
        schema_info = data_source.schema or {}
        table, _schema = self._resolve_table_from_chart(chart_query, schema_info)
        base_table = self._bare_table_name(table)
        if not base_table:
            return chart_query, x_field, y_metric, y_metrics, y_metrics_secondary, group_field

        column_tables = self._schema_column_table_map(schema_info)
        if not column_tables:
            return chart_query, x_field, y_metric, y_metrics, y_metrics_secondary, group_field
        table_aliases = self._schema_table_alias_map(schema_info)

        needed_tables: set[str] = set()

        def qualify_plain_field(field: Optional[str]) -> Optional[str]:
            table_name = self._field_table(field, base_table, column_tables, table_aliases)
            if table_name and table_name != base_table:
                needed_tables.add(table_name)
            return self._qualify_field(field, table_name)

        next_query = dict(chart_query)
        next_x = qualify_plain_field(x_field)
        next_y_metric = qualify_plain_field(y_metric)
        next_group_field = qualify_plain_field(group_field)

        def qualify_metrics(metrics: Optional[List[Dict[str, Any]]]) -> Optional[List[Dict[str, Any]]]:
            if metrics is None:
                return None
            next_metrics: List[Dict[str, Any]] = []
            for metric in metrics:
                if not isinstance(metric, dict):
                    next_metrics.append(metric)
                    continue
                next_metric = dict(metric)
                field = next_metric.get("field")
                if field:
                    next_metric["field"] = qualify_plain_field(field)
                next_metrics.append(next_metric)
            return next_metrics

        next_y_metrics = qualify_metrics(y_metrics)
        next_y_metrics_secondary = qualify_metrics(y_metrics_secondary)

        next_filters: Optional[List[Dict[str, Any]]] = None
        if filters is not None:
            next_filters = []
            for flt in filters:
                if not isinstance(flt, dict):
                    next_filters.append(flt)
                    continue
                next_filter = dict(flt)
                field = next_filter.get("field")
                if field:
                    next_filter["field"] = qualify_plain_field(field)
                next_filters.append(next_filter)

        rel_result = await self.db.execute(
            select(DataModelRelationship).where(
                DataModelRelationship.data_source_id == str(data_source.id),
                DataModelRelationship.is_active == True,  # noqa: E712
            )
        )
        relationships = list(rel_result.scalars().all())
        type_map = self._schema_column_type_map(schema_info)

        existing_joins = next_query.get("joins") if isinstance(next_query.get("joins"), list) else []
        joins: List[Dict[str, Any]] = []
        for join in existing_joins:
            if not isinstance(join, dict):
                continue
            rel = self._relationship_for_join(join, relationships)
            if not rel:
                continue
            joins.append({
                **join,
                "relationshipId": str(rel.id),
                "modelJoin": True,
            })

        joined_tables = {self._bare_table_name(j.get("table")) for j in joins if isinstance(j, dict)}
        missing_tables = {t for t in needed_tables if t and t != base_table and t not in joined_tables}

        if missing_tables:
            for target_table in sorted(missing_tables):
                join_added = False
                for rel in relationships:
                    from_table = self._bare_table_name(rel.from_table)
                    to_table = self._bare_table_name(rel.to_table)
                    connects = (from_table == base_table and to_table == target_table) or (
                        to_table == base_table and from_table == target_table
                    )
                    if not connects:
                        continue
                    # Skip relationships whose columns have incompatible types — a
                    # mis-modeled join (e.g. INT date_id = TEXT order_id) would make
                    # the entire DuckDB query fail with a conversion error.
                    if not self._join_columns_compatible(
                        type_map, from_table, rel.from_column, to_table, rel.to_column
                    ):
                        logger.warning(
                            "Skipping incompatible modeled join %s.%s = %s.%s (type mismatch)",
                            from_table, rel.from_column, to_table, rel.to_column,
                        )
                        continue
                    joined = to_table if from_table == base_table else from_table
                    joins.append({
                        "table": joined,
                        "alias": joined,
                        "type": (rel.join_type or "LEFT").upper(),
                        "relationshipId": str(rel.id),
                        "modelJoin": True,
                        "on": {
                            "left": f"{from_table}.{rel.from_column}",
                            "right": f"{to_table}.{rel.to_column}",
                        },
                    })
                    join_added = True
                    break
                if not join_added:
                    raise self._missing_relationship_error(base_table, {target_table})

        next_query["joins"] = joins
        if next_x:
            next_query["x"] = next_x
        if next_y_metric:
            next_query["yMetric"] = next_y_metric
        if next_group_field:
            next_query["groupField"] = next_group_field
        if next_y_metrics is not None:
            next_query["yMetrics"] = next_y_metrics
        if next_y_metrics_secondary is not None:
            next_query["yMetricsSecondary"] = next_y_metrics_secondary
        if next_filters is not None:
            next_query["filters"] = next_filters

        return next_query, next_x, next_y_metric, next_y_metrics, next_y_metrics_secondary, next_group_field

    async def _load_saved_query_sql(self, saved_query_id: str) -> Optional[str]:
        """Load SQL for a saved query. IDs are SERIAL integers (not UUIDs)."""
        if saved_query_id is None or str(saved_query_id).strip() == "":
            return None
        raw = str(saved_query_id).strip()
        # Prefer integer PK (CE saved_queries.id SERIAL). Fall back to UUID string match.
        params: Dict[str, Any] = {}
        try:
            params["id"] = int(raw)
            id_expr = "id = :id"
        except (TypeError, ValueError):
            try:
                params["id"] = str(uuid.UUID(raw))
                id_expr = "CAST(id AS TEXT) = :id"
            except (ValueError, TypeError):
                return None
        res = await self.db.execute(
            text(f"SELECT sql FROM saved_queries WHERE {id_expr} LIMIT 1"),
            params,
        )
        row = res.first()
        if not row:
            return None
        sql = row[0] if isinstance(row, tuple) else getattr(row, "sql", None)
        return str(sql).strip() if sql else None

    async def _load_saved_query_row(self, saved_query_id: str) -> Optional[Dict[str, Any]]:
        """Return {id, sql, metadata} for a saved query, or None."""
        if saved_query_id is None or str(saved_query_id).strip() == "":
            return None
        raw = str(saved_query_id).strip()
        try:
            qid = int(raw)
        except (TypeError, ValueError):
            return None
        res = await self.db.execute(
            text("SELECT id, sql, metadata FROM saved_queries WHERE id = :id LIMIT 1"),
            {"id": qid},
        )
        row = res.first()
        if not row:
            return None
        meta = row[2] if isinstance(row, tuple) else getattr(row, "metadata", None)
        if isinstance(meta, str):
            try:
                meta = json.loads(meta)
            except Exception:
                meta = {}
        return {
            "id": row[0] if isinstance(row, tuple) else row.id,
            "sql": row[1] if isinstance(row, tuple) else row.sql,
            "metadata": meta if isinstance(meta, dict) else {},
        }

    async def _load_query_snapshot_rows(
        self, snapshot_id: str
    ) -> Optional[tuple]:
        """Load frozen rows/columns from query_snapshots. Returns (rows, columns) or None."""
        if snapshot_id is None or str(snapshot_id).strip() == "":
            return None
        try:
            sid = int(str(snapshot_id).strip())
        except (TypeError, ValueError):
            return None
        try:
            res = await self.db.execute(
                text(
                    "SELECT rows, columns FROM query_snapshots WHERE id = :id LIMIT 1"
                ),
                {"id": sid},
            )
            row = res.first()
            if not row:
                return None
            raw_rows = row[0] if isinstance(row, tuple) else getattr(row, "rows", None)
            raw_cols = row[1] if isinstance(row, tuple) else getattr(row, "columns", None)
            if isinstance(raw_rows, str):
                raw_rows = json.loads(raw_rows)
            if isinstance(raw_cols, str):
                raw_cols = json.loads(raw_cols)
            if not isinstance(raw_rows, list):
                return None
            return raw_rows, raw_cols if isinstance(raw_cols, list) else []
        except Exception as exc:
            logger.warning("Failed to load query snapshot %s: %s", snapshot_id, exc)
            return None

    async def _ensure_data_source_schema(self, data_source: DataSource) -> None:
        """Lazily fetch schema for types that might not have it pre-populated (database, sample_duckdb, google_sheets)."""
        # If schema already exists and has tables, we're good
        if data_source.schema:
            try:
                schema_info = data_source.schema
                if isinstance(schema_info, str):
                    schema_info = json.loads(schema_info)
                
                if isinstance(schema_info, dict) and schema_info.get("tables"):
                    return
            except:
                pass

        # If it's a file, it should already have it.
        if data_source.type not in ("database", "warehouse", "sample_duckdb", "google_sheets"):
            return

        try:
            from src.modules.data.services.data_connectivity_service import DataConnectivityService
            ds_service = DataConnectivityService()
            
            # Simple dict for schema fetching methods
            ds_dict = {
                "id": str(data_source.id),
                "type": data_source.type,
                "db_type": data_source.db_type,
                "format": data_source.format,
                "connection_config": data_source.connection_config,
            }

            schema_result = None
            if data_source.type == "sample_duckdb":
                schema_result = await ds_service.get_sample_duckdb_schema(ds_dict)
            elif data_source.type == "google_sheets":
                schema_result = await ds_service.get_google_sheets_schema(ds_dict)
            elif data_source.type in ("database", "warehouse"):
                schema_result = await ds_service.get_database_schema(str(data_source.id))

            if schema_result and schema_result.get("success") and schema_result.get("schema"):
                data_source.schema = schema_result["schema"]
                # Save back to DB for future use
                try:
                    self.db.add(data_source)
                    await self.db.commit()
                except Exception as save_err:
                    pass
        except Exception as e:
            pass
    # =========================================================
    # EXECUTE CHART (DB OR FILE)
    # =========================================================
    async def execute(self, chart: Chart, *, identity: QueryAccess = None) -> Dict[str, Any]:
        if chart.chart_type == 'text':
            return {"x": [], "y": [], "series": []}

        # A chart never reads another project's data, whatever saved it (older rows included).
        from src.modules.data.services.project_scope import ensure_source_in_project

        await ensure_source_in_project(
            self.db,
            getattr(chart, "data_source_id", None),
            getattr(identity, "project_id", None) or getattr(chart, "project_id", None),
        )

        from src.modules.data.services.semantic_context_service import resolve_semantic_chart_query

        if chart.chart_query:
            chart.chart_query = await resolve_semantic_chart_query(self.db, dict(chart.chart_query))

        chart_query = chart.chart_query or {}
        compiled_sql = chart_query.get("compiled_semantic_sql")
        has_structured = has_structured_mapping(chart.chart_type, chart_query)
        # Prefer structured x/yMetrics so dashboard runtime filters bind. Frozen
        # SQL only projects aliases (x/y) and silently drops date/dimension filters.
        if compiled_sql and isinstance(compiled_sql, str) and compiled_sql.strip() and not has_structured:
            result = await self._execute_with_sample_sql(
                chart, compiled_sql, identity=identity
            )
            return await self._finalize_stat_result(chart, result, identity=identity)

        chart_query = chart.chart_query or {}
        # Frozen query-editor snapshot (Power BI "pin visual" / Metabase static card style)
        snapshot_id = chart_query.get("query_snapshot_id") or chart_query.get("snapshot_id")
        if snapshot_id:
            snap = await self._load_query_snapshot_rows(str(snapshot_id))
            if snap is not None:
                rows, _cols = snap
                result = self._map_sql_rows_to_chart_data(rows, chart.chart_type, chart_query)
                return await self._finalize_stat_result(chart, result, identity=identity)

        # Prefer durable saved_query_id over chart_options.sample_sql so edits in
        # Query Editor refresh the widget (chat pin used to stamp both).
        saved_query_id = chart_query.get("saved_query_id")
        if saved_query_id:
            saved_sql = await self._load_saved_query_sql(str(saved_query_id))
            if saved_sql:
                result = await self._execute_saved_query_chart(
                    chart, saved_sql, identity=identity
                )
                return await self._finalize_stat_result(chart, result, identity=identity)
            raise ValueError(
                f"Saved query '{saved_query_id}' was not found or has no SQL — "
                "re-bind the chart from Query Editor or pick another saved query."
            )

        # Template charts store a pre-built JOIN query in chart_options.sample_sql.
        # Prefer it only when there is no structured mapping — otherwise runtime
        # filters on date/dimension columns are silently dropped (SQL projects
        # aliases like x/y only). Same rule as compiled_semantic_sql above.
        chart_options = chart.chart_options or {}
        if isinstance(chart_options, str):
            try:
                chart_options = json.loads(chart_options)
            except Exception:
                chart_options = {}
        sample_sql = own_sql(chart_query, chart_options)
        if (
            sample_sql
            and isinstance(sample_sql, str)
            and sample_sql.strip()
            and not has_structured
        ):
            result = await self._execute_with_sample_sql(
                chart, sample_sql, identity=identity
            )
            return await self._finalize_stat_result(chart, result, identity=identity)

        chart_query = chart.chart_query or {}
        filters = chart_query.get("filters", [])
        metric_filters = chart_query.get("metricFilters", [])

        # -------------------------
        # 1. Normalize query
        # -------------------------
        x_field = chart_query.get("x") or chart_query.get("xField")
        x_grain = chart_query.get("xGrain") # date bucketing (year, month, day, etc)
        # x_field is optional now for multi-metric charts
            
        # Basic validation for field names (SQL injection protection)
        if x_field and not self._is_valid_field_name(x_field):
            raise ValueError(f"Invalid x_field name: {x_field}")

        aggregate = chart_query.get("aggregate")
        y_metric = chart_query.get("yMetric")  # Field to aggregate
        y_metrics = chart_query.get("yMetrics") # Array of {field, aggregation}
        has_y_metrics_defined = "yMetrics" in chart_query
        group_field = chart_query.get("groupField")  # Secondary grouping field
        
        # Validate additional field names
        if y_metric and not self._is_valid_field_name(y_metric):
            raise ValueError(f"Invalid yMetric field name: {y_metric}")
        if group_field and not self._is_valid_field_name(group_field):
            raise ValueError(f"Invalid groupField name: {group_field}")
        
        y_metrics_secondary = chart_query.get("yMetricsSecondary") or []
        
        for ym in (y_metrics or []):
            field = ym.get("field")
            if field and not self._is_valid_field_name(field):
                raise ValueError(f"Invalid yMetric field name: {field}")

        for ym in y_metrics_secondary:
            field = ym.get("field")
            if field and not self._is_valid_field_name(field):
                raise ValueError(f"Invalid yMetric field name: {field}")
            
        sort_by = self._normalize_sort_by(chart_query.get("sortBy"))
        sort_order = chart_query.get("sortOrder", "desc")  # Default to desc
        sort_by, sort_order = self._time_axis_sort(chart, chart_query, sort_by, sort_order)
        # A KPI over time shows the total of everything, with its latest periods as the sparkline. Oldest first with
        # a limit kept the FIRST twelve months and called their sum the total.
        kpi_over_time = chart.chart_type == "stat" and bool(x_field and x_grain) and str(sort_order).lower() == "asc"
        if kpi_over_time and chart_query.get("limit") is not None:
            sort_order = "desc"
        group_sort_by = chart_query.get("groupSortBy", "field")  # field or order
        group_order = chart_query.get("groupOrder", "desc")  # Default to desc
        limit = chart_query.get("limit")
        if limit is not None:
            try: 
                limit = int(limit)
                if limit < 1: limit = 1
            except: 
                limit = 5000
        else:
            limit = 5000

        series_limit = chart_query.get("seriesLimit")
        if series_limit is not None:
            try: series_limit = int(series_limit)
            except: series_limit = None
            
        y_metrics_list = (y_metrics or []) + y_metrics_secondary
        n_primary = len(y_metrics) if y_metrics is not None else 1
        order_clause = self._build_order_clause(sort_by, sort_order, x_field, has_y_metrics=len(y_metrics_list) > 0)

        # -------------------------
        # 3. Handle Scatter Chart
        # -------------------------
        # -------------------------
        # 3a. Map with points (latitude / longitude columns)
        # -------------------------
        if chart.chart_type == 'geo' and chart_query.get("latitude") and chart_query.get("longitude"):
            lat_field, lon_field = chart_query.get("latitude"), chart_query.get("longitude")
            name_field = chart_query.get("x") or None
            metrics = chart_query.get("yMetrics") or []
            metric = metrics[0] if metrics and metrics[0].get("field") else {"field": lat_field, "aggregation": "count"}
            for f in [lat_field, lon_field, name_field, metric.get("field")]:
                if f and not self._is_valid_field_name(f):
                    raise ValueError(f"Invalid field name: {f}")
            stmt = select(DataSource).where(DataSource.id == chart.data_source_id)
            data_source = (await self.db.execute(stmt)).scalar_one_or_none()
            if not data_source:
                raise ValueError("Data source not found")
            if data_source.type == "sample_duckdb" and not self._sample_duckdb_file_available():
                return self._sample_template_fallback_result(chart)
            self._bind_sql_dialect(data_source)
            await self._ensure_data_source_schema(data_source)
            return await self._execute_geo_points_db(
                data_source, name_field, lat_field, lon_field, metric,
                filters=filters, metric_filters=metric_filters, limit=limit,
                identity=identity, chart_query=chart_query,
            )

        # -------------------------
        # 3b. Histogram: how the values of one number column are spread
        # -------------------------
        if chart.chart_type == 'histogram':
            # The chart's number field; a bare x column for charts built before it existed.
            value_field = next(
                (m.get("field") for m in (chart_query.get("yMetrics") or []) if m.get("field")), None
            ) or chart_query.get("x")
            if not value_field:
                return {"x": [], "y": [], "series": [], "bins": []}
            if not self._is_valid_field_name(value_field):
                raise ValueError(f"Invalid field name: {value_field}")
            stmt = select(DataSource).where(DataSource.id == chart.data_source_id)
            data_source = (await self.db.execute(stmt)).scalar_one_or_none()
            if not data_source:
                raise ValueError("Data source not found")
            if data_source.type == "sample_duckdb" and not self._sample_duckdb_file_available():
                return self._sample_template_fallback_result(chart)
            self._bind_sql_dialect(data_source)
            await self._ensure_data_source_schema(data_source)
            return await self._execute_histogram_db(
                data_source, value_field, chart_query.get("bins"),
                filters=filters, identity=identity, chart_query=chart_query,
            )

        if chart.chart_type == 'scatter':
            x_metrics = chart_query.get("xMetrics") or []
            y_metrics = chart_query.get("yMetrics") or []
            legend_field = chart_query.get("legend")

            # Fallback for old charts/migration
            if not x_metrics and chart_query.get("x"):
                x_metrics = [{"field": chart_query.get("x"), "aggregation": "none"}]
            if not y_metrics and chart_query.get("y"):
                y_metrics = [{"field": chart_query.get("y"), "aggregation": "none"}]

            # Validate field names
            for ym in x_metrics + y_metrics:
                f = ym.get("field")
                if f and not self._is_valid_field_name(f):
                    raise ValueError(f"Invalid field name: {f}")
            if legend_field and not self._is_valid_field_name(legend_field):
                raise ValueError(f"Invalid legend field name: {legend_field}")

            stmt = select(DataSource).where(DataSource.id == chart.data_source_id)
            res = await self.db.execute(stmt)
            data_source = res.scalar_one_or_none()

            if not data_source:
                raise ValueError("Data source not found")

            if data_source.type == "sample_duckdb" and not self._sample_duckdb_file_available():
                return self._sample_template_fallback_result(chart)

            self._bind_sql_dialect(data_source)

            # Lazily fetch schema for databases/sample_duckdb if missing
            await self._ensure_data_source_schema(data_source)

            if data_source.type == "file":
                return await self._execute_scatter_db(data_source, x_metrics, y_metrics, legend_field, filters=filters, metric_filters=metric_filters, limit=limit, series_limit=series_limit, identity=identity, chart_query=chart_query)
            else:
                # RELIABILITY: this used to swallow ANY execution exception
                # for a sample_duckdb source into fabricated placeholder
                # data, not just the "sample file genuinely absent" case the
                # fallback exists for (that case already returned above, at
                # the _sample_duckdb_file_available() check). A real bug
                # (e.g. a widget referencing a table in a non-default schema
                # -- see _resolve_table_from_chart's fix above) hit this
                # except clause and got hidden behind plausible-looking but
                # entirely made-up numbers instead of a real error, live-
                # reproduced: a "Breakdown by Grade Letter" widget showed
                # "Segment A/B/C/D" instead of the real A-F grade letters.
                # The file-availability check already covers the legitimate
                # use case; any exception past that point is a genuine
                # failure and must surface as one, same as every other data
                # source type.
                return await self._execute_scatter_db(data_source, x_metrics, y_metrics, legend_field, filters=filters, metric_filters=metric_filters, limit=limit, series_limit=series_limit, identity=identity, chart_query=chart_query)

        # -------------------------
        # 4. Execute Standard Charts
        # -------------------------
        stmt = select(DataSource).where(DataSource.id == chart.data_source_id)
        res = await self.db.execute(stmt)
        data_source = res.scalar_one_or_none()

        if not data_source:
            raise ValueError("Data source not found")

        if data_source.type == "sample_duckdb" and not self._sample_duckdb_file_available():
            return self._sample_template_fallback_result(chart)

        self._bind_sql_dialect(data_source)

        # Lazily fetch schema for databases/sample_duckdb if missing
        await self._ensure_data_source_schema(data_source)

        chart_query, x_field, y_metric, y_metrics, y_metrics_secondary, group_field = (
            await self._apply_modeled_joins_to_chart_query(
                data_source,
                chart_query,
                x_field,
                None if y_metrics else y_metric,
                y_metrics,
                y_metrics_secondary,
                group_field,
                filters,
            )
        )
        filters = chart_query.get("filters", filters)
        y_metrics_list = (y_metrics or []) + (y_metrics_secondary or [])
        n_primary = len(y_metrics) if y_metrics is not None else 1
        order_clause = self._build_order_clause(
            sort_by,
            sort_order,
            x_field,
            has_y_metrics=len(y_metrics_list) > 0,
        )

        # File sources use MultiEngine (DuckDB) — same path as databases
        if data_source.type == "file":
            try:
                result = await self._execute_db_source(
                    data_source, x_field, aggregate, y_metric, y_metrics_list,
                    has_y_metrics_defined, group_field, order_clause,
                    n_primary=n_primary, x_grain=x_grain,
                    filters=filters, metric_filters=metric_filters,
                    limit=limit, series_limit=series_limit,
                    chart_query=chart_query,
                    identity=identity,
                )
            except (RowSecurityDenied, RowSecurityIdentityRequired):
                raise
            except Exception as file_err:
                logger.warning("File MultiEngine chart path failed, falling back: %s", file_err)
                has_joined_query = bool(chart_query.get("joins"))
                fields_for_fallback_check = [
                    x_field,
                    y_metric,
                    group_field,
                    *[m.get("field") for m in (y_metrics_list or []) if isinstance(m, dict)],
                ]
                has_qualified_fields = any("." in str(field) for field in fields_for_fallback_check if field)
                if has_joined_query or has_qualified_fields:
                    raise ValueError(str(file_err)) from file_err
                result = self._execute_file_source(
                    data_source, x_field, aggregate, y_metric, y_metrics_list,
                    has_y_metrics_defined, group_field, sort_by, sort_order,
                    group_sort_by, group_order, n_primary=n_primary,
                    x_grain=x_grain, filters=filters,
                    metric_filters=metric_filters, limit=limit,
                    series_limit=series_limit,
                )
        else:
            # RELIABILITY: same fix as the scatter-chart path above -- this
            # is the exact call site that was masking the live bug (a
            # tableName without its schema prefix, fixed in
            # _resolve_table_from_chart) behind fabricated "Segment A/B/C/D"
            # placeholder data instead of a real error. The file-availability
            # check above already covers the one legitimate reason to show
            # placeholder content; any exception here is a genuine failure.
            result = await self._execute_db_source(
                data_source, x_field, aggregate, y_metric, y_metrics_list,
                has_y_metrics_defined, group_field, order_clause,
                n_primary=n_primary, x_grain=x_grain,
                filters=filters, metric_filters=metric_filters,
                limit=limit,
                series_limit=series_limit,
                chart_query=chart_query,
                identity=identity,
            )

        # Stat charts must return {"value": N}. Normalize if the execution path
        # returned the generic {"x": [...], "y": [...]} shape instead.
        # Preserve series/y for sparklines and period-over-period on KPI cards.
        # Headline value must match aggregation semantics (Total = sum of periods,
        # not last bucket) — otherwise AI KPIs look contradictory.
        if chart.chart_type == "stat" and isinstance(result, dict) and "value" not in result:
            if kpi_over_time and sort_order == "desc":
                result = self._oldest_first(result)
            result = self._normalize_stat_timeseries_result(chart, result)
            if kpi_over_time and "value" in result:
                overall = await self._stat_overall(chart, identity)
                if overall is not None:
                    result["value"] = overall

        return await self._finalize_stat_result(
            chart,
            result,
            filters=filters,
            chart_options=chart_options if isinstance(chart_options, dict) else {},
            identity=identity,
        )

    @staticmethod
    def _oldest_first(result: Dict[str, Any]) -> Dict[str, Any]:
        """Periods read newest first (to keep the latest ones) put back in reading order."""
        out = dict(result)
        for key in ("x", "y"):
            if isinstance(out.get(key), list):
                out[key] = out[key][::-1]
        if isinstance(out.get("series"), list):
            out["series"] = [
                {**s, "data": s["data"][::-1]} if isinstance(s, dict) and isinstance(s.get("data"), list) else s
                for s in out["series"]
            ]
        return out

    async def _stat_overall(self, chart: Chart, identity: QueryAccess) -> Optional[Any]:
        """The KPI's own aggregate over all its rows, not put together from the periods: an average of monthly
        averages is not the average, and people counted once a month are counted many times. None for a KPI that
        means its latest period, or when it can't be read (the periods' figure stays)."""
        cq = chart.chart_query if isinstance(chart.chart_query, dict) else {}
        first = next((m for m in cq.get("yMetrics") or [] if isinstance(m, dict)), {})
        agg = str(first.get("aggregation") or cq.get("aggregate") or "").lower()
        if first.get("computed") or agg in ("", "none"):
            return None
        whole = {k: v for k, v in cq.items() if k not in ("x", "xField", "xGrain", "limit", "sortBy", "sortOrder")}
        plain = Chart(
            chart_type="stat",
            chart_query={**whole, "_skip_pop": True},
            chart_options={},
            data_source_id=chart.data_source_id,
            project_id=getattr(chart, "project_id", None),
        )
        try:
            return (await self.execute(plain, identity=identity)).get("value")
        except (RowSecurityDenied, RowSecurityIdentityRequired):
            raise
        except Exception as exc:  # noqa: BLE001 - the periods' figure stays
            logger.warning("KPI total not read over all rows: %s", exc)
            return None

    async def _finalize_stat_result(
        self,
        chart: Chart,
        result: Dict[str, Any],
        filters: Optional[List[Dict[str, Any]]] = None,
        chart_options: Optional[Dict[str, Any]] = None,
        identity: QueryAccess = None,
    ) -> Dict[str, Any]:
        """Normalize stat payloads and apply calendar PoP when configured."""
        if chart.chart_type != "stat" or not isinstance(result, dict):
            return result

        opts = chart_options
        if opts is None:
            opts = chart.chart_options or {}
            if isinstance(opts, str):
                try:
                    opts = json.loads(opts)
                except Exception:
                    opts = {}
        if not isinstance(opts, dict):
            opts = {}

        cq = chart.chart_query or {}
        if not isinstance(cq, dict):
            cq = {}
        if cq.get("_skip_pop"):
            return result

        filt = filters if filters is not None else (cq.get("filters") or [])
        return await self._apply_stat_period_comparison(
            chart, result, filt, opts, identity=identity
        )

    async def _apply_stat_period_comparison(
        self,
        chart: Chart,
        result: Dict[str, Any],
        filters: List[Dict[str, Any]],
        chart_options: Dict[str, Any],
        identity: QueryAccess = None,
    ) -> Dict[str, Any]:
        """Re-query with shifted date filters for WoW/MoM/QoQ/YoY when possible."""
        from src.core.time_intelligence import (
            COMPARISON_PERIOD_LABELS,
            VALID_COMPARISON_PERIODS,
            shift_filters_for_comparison,
        )

        period = chart_options.get("comparisonPeriod")
        if period not in VALID_COMPARISON_PERIODS:
            return result

        label = (
            chart_options.get("comparisonPeriodLabel")
            or COMPARISON_PERIOD_LABELS.get(period)
            or "prior period"
        )
        shifted = shift_filters_for_comparison(filters, period)
        if not shifted:
            # Keep naive prior-point comparison but use the configured label.
            if "comparisonValue" in result:
                result = dict(result)
                result["comparisonLabel"] = label
            return result

        try:
            # Temporarily shift filters on the same chart; skip recursive PoP.
            orig_query = chart.chart_query
            pop_query = {**(dict(orig_query) if isinstance(orig_query, dict) else {}), "filters": shifted, "_skip_pop": True}
            chart.chart_query = pop_query
            try:
                comp = await self.execute(chart, identity=identity)
            finally:
                chart.chart_query = orig_query
            if isinstance(comp, dict) and comp.get("value") is not None:
                result = dict(result)
                result["comparisonValue"] = comp["value"]
                result["comparisonLabel"] = label
        except Exception:
            if "comparisonValue" in result:
                result = dict(result)
                result["comparisonLabel"] = label
        return result

    # =========================================================
    # SCATTER EXECUTION
    # =========================================================
    async def _execute_geo_points_db(
        self,
        data_source: DataSource,
        name_field: Optional[str],
        lat_field: str,
        lon_field: str,
        metric: Dict[str, Any],
        filters: List[Dict] = [],
        metric_filters: List[Dict] = [],
        limit: int = 5000,
        identity: QueryAccess = None,
        chart_query: Optional[Dict] = None,
    ) -> Dict[str, Any]:
        """Points for a map: one per place (its average position and the chosen number), or one
        per coordinate when there is no place name."""
        self._bind_sql_dialect(data_source)
        lat_sql, lon_sql = self._quote_identifier(lat_field), self._quote_identifier(lon_field)
        agg = (metric.get("aggregation") or "sum").lower()
        value_sql = (
            self._quote_identifier(metric["field"])
            if agg == "none"
            else self._get_aggregate_func(agg, metric.get("field"))
        )
        if name_field:
            name_sql = self._quote_identifier(name_field)
            select_sql = f"{name_sql} as x, AVG({lat_sql}) as lat, AVG({lon_sql}) as lon, {value_sql} as y"
            group_sql = f"GROUP BY {name_sql}"
        else:
            select_sql = f"{lat_sql} as lat, {lon_sql} as lon, {value_sql} as y"
            group_sql = f"GROUP BY {lat_sql}, {lon_sql}"
        schema_info = data_source.schema or {}
        table, schema = self._resolve_table_from_chart(chart_query, schema_info)
        if not table:
            raise ValueError("Table name missing in data source schema")
        table_full_name = self._quote_table_reference(self._qualified_table_ref(schema, table))
        where_clause = self._apply_filters_db(filters)
        null_guard = f"{lat_sql} IS NOT NULL AND {lon_sql} IS NOT NULL"
        where_clause = f"{where_clause} AND {null_guard}" if where_clause.strip() else f"WHERE {null_guard}"
        having_clause = self._apply_metric_filters_db(metric_filters)
        sql = f"SELECT {select_sql} FROM {table_full_name} {where_clause} {group_sql} {having_clause} LIMIT {int(limit or 5000)}"
        sql = self._quote_known_table_refs_in_sql(sql, schema_info)
        ds_dict = {
            "id": data_source.id,
            "type": data_source.type,
            "db_type": data_source.db_type,
            "format": data_source.format,
            "schema": schema_info,
            "connection_config": data_source.connection_config,
            "project_id": str(data_source.project_id),
            "user_id": str(data_source.user_id) if data_source.user_id else None,
            "file_path": data_source.file_path,
        }
        exec_res = await get_multi_engine_query_service().execute_query(sql, ds_dict, identity=identity)
        if not exec_res.get("success"):
            raise Exception(f"Query execution failed: {exec_res.get('error')}")
        points, names, values = [], [], []
        for row in exec_res.get("data", []):
            try:
                lat, lon = float(row.get("lat")), float(row.get("lon"))
                val = float(row.get("y")) if row.get("y") is not None else None
            except (TypeError, ValueError):
                continue
            if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                continue
            name = str(row.get("x")) if row.get("x") is not None else f"{lat:.4f}, {lon:.4f}"
            points.append([lon, lat, val, name])
            names.append(name)
            values.append(val)
        label = metric.get("field") if agg == "none" else f"{agg.capitalize()} of {metric.get('field')}"
        return {"x": names, "y": values, "series": [{"name": label, "data": values}], "points": points}

    @staticmethod
    def histogram_bins(lo: float, hi: float, n: int, requested: Any = None) -> Tuple[float, float, int]:
        """(start, width, count) for a histogram: the nearest "nice" bin width (1, 2, 2.5 or 5 × 10ⁿ) so
        edges read as round numbers; Sturges' rule for the count unless the author set one."""
        try:
            k = int(requested) if requested not in (None, "", "auto") else 0
        except (TypeError, ValueError):
            k = 0
        if k <= 0:
            k = int(math.ceil(math.log2(max(n, 1)))) + 1
        k = max(2, min(k, 100))
        span = hi - lo
        if span <= 0:
            width = 1.0 if lo == 0 else 10 ** math.floor(math.log10(abs(lo)))
            return lo - width / 2, width, 1
        raw = span / k
        mag = 10 ** math.floor(math.log10(raw))
        width = min((m * mag for m in (1, 2, 2.5, 5, 10)), key=lambda w: abs(math.log(w / raw)))
        start = math.floor(lo / width) * width
        count = max(1, int(math.ceil((hi - start) / width - 1e-9)))
        if start + count * width <= hi:  # the maximum sits on the last edge
            count += 1
        return start, width, count

    async def _execute_histogram_db(
        self,
        data_source: DataSource,
        field: str,
        bins: Any = None,
        filters: List[Dict] = [],
        identity: QueryAccess = None,
        chart_query: Optional[Dict] = None,
    ) -> Dict[str, Any]:
        """Counts of rows per value range, computed in the database over every row (not a sample),
        so it is right on tables of any size. Empty ranges are kept: gaps are part of the shape."""
        self._bind_sql_dialect(data_source)
        col = self._quote_identifier(field)
        schema_info = data_source.schema or {}
        table, schema = self._resolve_table_from_chart(chart_query, schema_info)
        if not table:
            raise ValueError("Table name missing in data source schema")
        table_full_name = self._quote_table_reference(self._qualified_table_ref(schema, table))
        where_clause = self._apply_filters_db(filters)
        guard = f"{col} IS NOT NULL"
        where_clause = f"{where_clause} AND {guard}" if where_clause.strip() else f"WHERE {guard}"
        ds_dict = {
            "id": data_source.id,
            "type": data_source.type,
            "db_type": data_source.db_type,
            "format": data_source.format,
            "schema": schema_info,
            "connection_config": data_source.connection_config,
            "project_id": str(data_source.project_id),
            "user_id": str(data_source.user_id) if data_source.user_id else None,
            "file_path": data_source.file_path,
        }
        multi = get_multi_engine_query_service()

        async def run(sql: str) -> List[Dict[str, Any]]:
            res = await multi.execute_query(
                self._quote_known_table_refs_in_sql(sql, schema_info), ds_dict, identity=identity
            )
            if not res.get("success"):
                raise Exception(f"Query execution failed: {res.get('error')}")
            return res.get("data", []) or []

        stats = await run(f"SELECT MIN({col}) AS lo, MAX({col}) AS hi, COUNT({col}) AS n FROM {table_full_name} {where_clause}")
        row = stats[0] if stats else {}
        try:
            lo, hi, n = float(row.get("lo")), float(row.get("hi")), int(row.get("n") or 0)
        except (TypeError, ValueError):
            return {"x": [], "y": [], "series": [{"name": "Count", "data": []}], "bins": []}
        if n == 0:
            return {"x": [], "y": [], "series": [{"name": "Count", "data": []}], "bins": []}
        start, width, count = self.histogram_bins(lo, hi, n, bins)
        bucket = f"FLOOR(({col} - {start!r}) / {width!r})"
        rows = await run(
            f"SELECT {bucket} AS b, COUNT(*) AS n FROM {table_full_name} {where_clause} GROUP BY {bucket}"
        )
        counts = [0] * count
        for r in rows:
            try:
                i = int(float(r.get("b")))
            except (TypeError, ValueError):
                continue
            counts[max(0, min(count - 1, i))] += int(r.get("n") or 0)
        edges = [[start + i * width, start + (i + 1) * width] for i in range(count)]
        return {
            "x": [e[0] for e in edges],
            "y": counts,
            "series": [{"name": "Count", "data": counts}],
            "bins": edges,
            "binWidth": width,
            "field": field,
            "total": n,
        }

    async def _execute_scatter_db(self, data_source: DataSource, x_metrics: List[Dict], y_metrics: List[Dict], legend_field: Optional[str] = None, filters: List[Dict] = [], metric_filters: List[Dict] = [], limit: int = 5000, series_limit: Optional[int] = None, identity: QueryAccess = None, chart_query: Optional[Dict] = None) -> Dict[str, Any]:
        if not x_metrics or not y_metrics: return {"series": []}

        self._bind_sql_dialect(data_source)
        xm, ym = x_metrics[0], y_metrics[0]
        x_field, y_field = xm.get("field"), ym.get("field")
        x_agg, y_agg = xm.get("aggregation", "none"), ym.get("aggregation", "none")
        if not x_field or not y_field: return {"series": []}

        # "Dot for each": one dot per value of this column (Power BI Values, Tableau Detail). Its
        # dots need numbers per value, so un-aggregated axes are summed.
        detail_field = (chart_query or {}).get("detail") or None
        if detail_field and not self._is_valid_field_name(detail_field):
            raise ValueError(f"Invalid field name: {detail_field}")
        if detail_field:
            x_agg = x_agg if x_agg != 'none' else 'sum'
            y_agg = y_agg if y_agg != 'none' else 'sum'

        # Determine grouping and aggregation requirements
        is_x_agg, is_y_agg = x_agg != 'none', y_agg != 'none'
        is_fully_raw = not is_x_agg and not is_y_agg
        
        select_fields, group_by = [], []
        if detail_field:
            detail_sql = self._quote_identifier(detail_field)
            select_fields.append(f"{detail_sql} as name")
            group_by.append(detail_sql)
        if legend_field:
            legend_sql = self._quote_identifier(legend_field)
            select_fields.append(f"{legend_sql} as legend")
            if not is_fully_raw:
                group_by.append(legend_sql)

        # X column/agg
        if is_x_agg:
            select_fields.append(f"{self._get_aggregate_func(x_agg, x_field)} as x")
        else:
            x_sql = self._quote_identifier(x_field)
            select_fields.append(f"{x_sql} as x")
            if not is_fully_raw:
                group_by.append(x_sql)

        # Y column/agg
        if is_y_agg:
            select_fields.append(f"{self._get_aggregate_func(y_agg, y_field)} as y")
        else:
            y_sql = self._quote_identifier(y_field)
            select_fields.append(f"{y_sql} as y")
            if not is_fully_raw:
                group_by.append(y_sql)

        schema_info = data_source.schema or {}
        # The chart's own table, like every other chart type. The schema's first table was used
        # before, so a scatter on a multi-table source queried the wrong table and failed.
        table, schema = self._resolve_table_from_chart(chart_query, schema_info)
        
        if not table:
            raise ValueError("Table name missing in data source schema")

        table_full_name = self._quote_table_reference(
            self._qualified_table_ref(schema, table)
        )
        where_clause = self._apply_filters_db(filters)
        having_clause = self._apply_metric_filters_db(metric_filters)
        group_by_clause = f"GROUP BY {', '.join(dict.fromkeys(group_by))}" if group_by else ""
        sql = f"SELECT {', '.join(select_fields)} FROM {table_full_name} {where_clause} {group_by_clause} {having_clause} LIMIT {limit}"
        
        # USE MultiEngineQueryService for external databases
        ds_dict = {
            "id": data_source.id,
            "type": data_source.type,
            "db_type": data_source.db_type,
            "format": data_source.format,
            "schema": schema_info,
            "connection_config": data_source.connection_config,
            "project_id": str(data_source.project_id),
            "user_id": str(data_source.user_id) if data_source.user_id else None,
            "file_path": data_source.file_path,
        }

        sql = self._quote_known_table_refs_in_sql(sql, data_source.schema or {})
        multi = get_multi_engine_query_service()
        exec_res = await multi.execute_query(sql, ds_dict, identity=identity)

        if not exec_res.get("success"):
            raise Exception(f"Query execution failed: {exec_res.get('error')}")

        rows = exec_res.get("data", [])

        # Apply series limit if requested
        if legend_field and series_limit:
            series_sums = {}
            for r in rows:
                leg = r.get("legend")
                y = r.get("y", 0)
                try: y = float(y)
                except: y = 0
                series_sums[leg] = series_sums.get(leg, 0) + abs(y)
            
            top_legends = sorted(series_sums.keys(), key=lambda k: series_sums[k], reverse=True)[:series_limit]
            rows = [r for r in rows if r.get("legend") in top_legends]

        # Build efficient payload
        data = []
        for row in rows:
            # MultiEngineQueryService returns list of DICTs
            point = [row.get("x"), row.get("y"), row.get("legend")]
            if detail_field:
                point.append(row.get("name"))
            data.append(point)

        y_label = f"{y_agg.capitalize()} of {y_field}" if is_y_agg else y_field
        return {
            "series": [{"name": y_label, "data": data}],
            "xAxisLabel": f"{x_agg.capitalize()} of {x_field}" if is_x_agg else x_field,
            "yAxisLabel": y_label
        }

    def _execute_scatter_file(self, data_source: DataSource, x_metrics: List[Dict], y_metrics: List[Dict], legend_field: Optional[str] = None, filters: List[Dict] = [], metric_filters: List[Dict] = [], limit: int = 5000, series_limit: Optional[int] = None, sort_by: Optional[str] = None, sort_order: Optional[str] = None) -> Dict[str, Any]:
        if not data_source.sample_data or not x_metrics or not y_metrics: return {"series": []}
        
        xm, ym = x_metrics[0], y_metrics[0]
        x_field, y_field = xm.get("field"), ym.get("field")
        x_agg, y_agg = xm.get("aggregation", "none"), ym.get("aggregation", "none")
        
        import pandas as pd
        df = pd.DataFrame(json.loads(data_source.sample_data) if isinstance(data_source.sample_data, str) else data_source.sample_data)
        
        # Apply filters
        df = self._apply_filters_pandas(df, filters)
        
        # Clean numeric data before aggregation for scatter
        for m in x_metrics + y_metrics:
            f = m.get("field")
            if f and f in df.columns:
                df[f] = pd.to_numeric(df[f], errors='coerce').fillna(0)

        is_x_agg, is_y_agg = x_agg != 'none', y_agg != 'none'
        is_fully_raw = not is_x_agg and not is_y_agg
        
        # Clean numeric data
        for f in [x_field, y_field]: df[f] = pd.to_numeric(df[f], errors='coerce').fillna(0)

        if is_fully_raw:
            final_df = df
            # Map raw columns to standardized names for the data loop
            final_df = final_df.assign(x=final_df[x_field], y=final_df[y_field])
        else:
            agg_map = {'sum':'sum','avg':'mean','min':'min','max':'max','count':'count','distinct_count':'nunique','none':'first'}
            group_cols = list(set([legend_field] if legend_field and legend_field in df.columns else []))
            if not is_x_agg: group_cols.append(x_field)
            if not is_y_agg: group_cols.append(y_field)
            group_cols = list(set(group_cols))
            
            if group_cols:
                final_df = df.groupby(group_cols).agg(
                    x=pd.NamedAgg(column=x_field, aggfunc=agg_map.get(x_agg, 'first')),
                    y=pd.NamedAgg(column=y_field, aggfunc=agg_map.get(y_agg, 'first'))
                ).reset_index()
            else:
                # Global aggregation (Scenario 3 with no legend)
                # Compute aggregates and force into a DataFrame with consistent columns
                x_val = df[x_field].agg(agg_map.get(x_agg, 'sum'))
                y_val = df[y_field].agg(agg_map.get(y_agg, 'sum'))
                final_df = pd.DataFrame([{'x': x_val, 'y': y_val}])

        # Apply metric filters (HAVING)
        # In scatter, metrics are explicitly mapped to x and y aliases
        output_metrics_scatter = [
            {"alias": "x", "name": "X", "field": x_field, "aggregation": x_agg},
            {"alias": "y", "name": "Y", "field": y_field, "aggregation": y_agg}
        ]
        final_df = self._apply_metric_filters_pandas(final_df, metric_filters, output_metrics_scatter)

        # Apply comprehensive sorting
        sort_by = self._normalize_sort_by(sort_by)
        sort_order = self._normalize_sort_order(sort_order)
        
        if sort_by == "x" and "x" in final_df.columns:
            final_df = final_df.sort_values(by="x", ascending=(sort_order == "asc"))
        elif sort_by == "y" and "y" in final_df.columns:
            final_df = final_df.sort_values(by="y", ascending=(sort_order == "asc"))

        # Apply series limit if requested
        if legend_field and series_limit and legend_field in final_df.columns:
            top_series = final_df.groupby(legend_field)['y'].sum().abs().sort_values(ascending=False).head(series_limit).index
            final_df = final_df[final_df[legend_field].isin(top_series)]

        # Protect frontend rendering performance with cap
        final_df = final_df.head(limit)

        data = []
        has_legend_col = legend_field and legend_field in final_df.columns
        for _, row in final_df.iterrows():
            # Use .get() or direct access after ensuring we have a DataFrame
            data.append([row['x'], row['y'], row[legend_field] if has_legend_col else None])

        y_label = f"{y_agg.capitalize()} of {y_field}" if is_y_agg else y_field
        return {
            "series": [{"name": y_label, "data": data}],
            "xAxisLabel": f"{x_agg.capitalize()} of {x_field}" if is_x_agg else x_field,
            "yAxisLabel": y_label
        }

    # =========================================================
    # SAMPLE SQL EXECUTION (template charts with JOINs)
    # =========================================================
    async def _execute_with_sample_sql(self, chart: Chart, sample_sql: str, *, identity: QueryAccess = None) -> Dict[str, Any]:
        chart_query = chart.chart_query or {}
        filters = chart_query.get("filters") or []
        metric_filters = chart_query.get("metricFilters") or []
        sql = sample_sql.strip().rstrip(";")
        if isinstance(filters, list):
            filters = self._filters_projected_by_saved_sql(filters, sql)
        where_clause = self._apply_filters_db(filters if isinstance(filters, list) else [])
        having_clause = self._apply_metric_filters_db(metric_filters if isinstance(metric_filters, list) else [])
        if where_clause or having_clause:
            wrapped = f"SELECT * FROM ({sql}) AS _aicser_saved"
            if where_clause:
                wrapped += f" {where_clause}"
            if having_clause:
                wrapped += f" {having_clause}"
            sql = wrapped

        stmt = select(DataSource).where(DataSource.id == chart.data_source_id)
        res = await self.db.execute(stmt)
        data_source = res.scalar_one_or_none()
        if not data_source:
            raise ValueError("Data source not found")

        sql = self._rewrite_sql_fk_display_labels(sql, data_source.schema or {})
        sql = self._quote_known_table_refs_in_sql(sql, data_source.schema or {})

        ds_dict = {
            "id": data_source.id,
            "type": data_source.type,
            "db_type": data_source.db_type,
            "format": data_source.format,
            "schema": data_source.schema or {},
            "connection_config": data_source.connection_config,
            "project_id": str(data_source.project_id),
            "user_id": str(data_source.user_id) if data_source.user_id else None,
            "file_path": data_source.file_path,
        }

        multi = get_multi_engine_query_service()
        exec_res = await multi.execute_query(sql, ds_dict, identity=identity)
        if not exec_res.get("success"):
            # RELIABILITY: same fix as the other _sample_template_fallback_result
            # call sites -- a genuine query failure here must surface honestly,
            # not get hidden behind fabricated placeholder data. The file-
            # availability check elsewhere already covers the one legitimate
            # reason to show placeholder content.
            raise Exception(f"Query execution failed: {exec_res.get('error')}")

        rows = exec_res.get("data", [])
        rows = self._sort_and_limit_sql_rows(rows, chart.chart_query or {}, chart.chart_type)
        return self._map_sql_rows_to_chart_data(rows, chart.chart_type, chart.chart_query or {})

    async def _execute_saved_query_chart(self, chart: Chart, saved_sql: str, *, identity: QueryAccess = None) -> Dict[str, Any]:
        """
        Bind a saved SQL query as a virtual table (industry custom-SQL pattern).

        - If the widget has field mappings (x / yMetrics), wrap the SQL as a subquery
          and aggregate like a normal table chart so Build mappings work.
        - Otherwise map raw result columns positionally / by name.
        """
        chart_query = dict(chart.chart_query or {})
        x_field = chart_query.get("x") or chart_query.get("xField")
        y_metrics = chart_query.get("yMetrics") or []
        y_metrics_secondary = chart_query.get("yMetricsSecondary") or []
        has_mapping = bool(x_field) or bool(y_metrics) or chart.chart_type in ("stat", "gauge")

        if not has_mapping:
            return await self._execute_with_sample_sql(
                chart, saved_sql, identity=identity
            )

        # Prefer re-aggregation on the subquery when measures request real aggs.
        needs_agg = False
        for ym in list(y_metrics) + list(y_metrics_secondary):
            if not isinstance(ym, dict):
                continue
            agg = str(ym.get("aggregation") or "none").lower()
            if agg not in ("none", "", "null"):
                needs_agg = True
                break

        if not needs_agg and chart.chart_type not in ("stat", "gauge"):
            # Raw projected columns from the saved result — map by field names.
            raw = await self._execute_with_sample_sql(
                chart, saved_sql, identity=identity
            )
            # _execute_with_sample_sql already mapped; if fields exist, remap.
            return raw

        # Build SELECT … FROM (saved_sql) AS _aicser_saved with chart mappings.
        sql = saved_sql.strip().rstrip(";")
        from_clause = f"({sql}) AS _aicser_saved"

        stmt = select(DataSource).where(DataSource.id == chart.data_source_id)
        res = await self.db.execute(stmt)
        data_source = res.scalar_one_or_none()
        if not data_source:
            raise ValueError("Data source not found")

        filters = chart_query.get("filters") or []
        # Same rule as the raw path: a filter on a column the saved SQL doesn't output can't be
        # applied to the subquery (it would fail the whole widget); skip it and report it.
        if isinstance(filters, list):
            filters = self._filters_projected_by_saved_sql(filters, sql)
        metric_filters = chart_query.get("metricFilters") or []
        group_field = chart_query.get("groupField")
        sort_by = self._normalize_sort_by(chart_query.get("sortBy"))
        sort_order = self._normalize_sort_order(chart_query.get("sortOrder"))
        if sort_by == "record_order":
            # No sort chosen on the chart: keep the order the saved SQL asked for (a "top 10 by
            # amount" query stays top-first) instead of whatever order GROUP BY returns.
            inherited = self._saved_sql_sort(saved_sql, x_field, list(y_metrics) + list(y_metrics_secondary))
            if inherited:
                sort_by, sort_order = inherited
        sort_by, sort_order = self._time_axis_sort(chart, chart_query, sort_by, sort_order)
        # Default cap for the re-aggregated result. When the chart wasn't given an
        # explicit limit, prefer whatever LIMIT the saved SQL itself specified over
        # the hardcoded fallback — otherwise a chart pinned from a "top 20" chat
        # query silently re-aggregates over a 5000-row cap instead of the 20 rows
        # the user actually saw, and the two surfaces disagree on scope.
        limit = self._extract_sql_limit(sql) or 5000
        try:
            if chart_query.get("limit") is not None:
                limit = max(1, int(chart_query.get("limit")))
        except Exception:
            pass

        y_metrics_list = list(y_metrics) + list(y_metrics_secondary)
        n_primary = len(y_metrics) if y_metrics is not None else 1
        has_y_metrics_defined = "yMetrics" in chart_query
        order_clause = self._build_order_clause(
            sort_by, sort_order, x_field, has_y_metrics=len(y_metrics_list) > 0
        )

        # A stat/gauge can only group by x when its measure is aggregated, and never by the measure
        # itself (x = "order_count" from a one-row KPI query): GROUP BY x would leave the bare
        # measure ungrouped and the engine rejects it. Show the single value instead.
        if chart.chart_type in ("stat", "gauge") and x_field:
            y_fields = {ym.get("field") for ym in y_metrics_list if isinstance(ym, dict)}
            if not needs_agg or x_field in y_fields:
                x_field = None

        # Stat without x: single aggregate row
        if chart.chart_type in ("stat", "gauge") and not x_field:
            metric_aliases = []
            select_fields = []
            if y_metrics_list:
                for i, ym in enumerate(y_metrics_list):
                    expr = self._build_metric_sql(ym) or "COUNT(*)"
                    alias = f"y_{i}"
                    select_fields.append(f"{expr} AS {alias}")
                    metric_aliases.append({"alias": alias, "name": self._metric_series_name(ym)})
            else:
                select_fields.append("COUNT(*) AS y")
                metric_aliases.append({"alias": "y", "name": "Value"})
            where_clause = self._apply_filters_db(filters if isinstance(filters, list) else [])
            sql_exec = f"SELECT {', '.join(select_fields)} FROM {from_clause} {where_clause} LIMIT 1"
            ds_dict = {
                "id": data_source.id,
                "type": data_source.type,
                "db_type": data_source.db_type,
                "format": data_source.format,
                "schema": data_source.schema or {},
                "connection_config": data_source.connection_config,
                "project_id": str(data_source.project_id),
                "user_id": str(data_source.user_id) if data_source.user_id else None,
                "file_path": data_source.file_path,
            }
            multi = get_multi_engine_query_service()
            exec_res = await multi.execute_query(sql_exec, ds_dict, identity=identity)
            if not exec_res.get("success"):
                raise Exception(f"Query execution failed: {exec_res.get('error')}")
            rows = exec_res.get("data", []) or []
            if not rows:
                return {"value": 0}
            row0 = rows[0]
            alias = metric_aliases[0]["alias"]
            return {"value": row0.get(alias) if isinstance(row0, dict) else None}

        return await self._execute_db_source(
            data_source,
            x_field,
            chart_query.get("aggregate"),
            None if y_metrics else chart_query.get("yMetric"),
            y_metrics_list,
            has_y_metrics_defined,
            group_field,
            order_clause,
            n_primary=n_primary,
            x_grain=chart_query.get("xGrain"),
            filters=filters if isinstance(filters, list) else [],
            metric_filters=metric_filters if isinstance(metric_filters, list) else [],
            limit=limit,
            series_limit=chart_query.get("seriesLimit"),
            chart_query={**chart_query, "tableName": "_aicser_saved", "joins": []},
            from_clause_override=from_clause,
            identity=identity,
        )

    def _map_sql_rows_to_chart_data(
        self,
        rows: List[Dict[str, Any]],
        chart_type: Optional[str] = None,
        chart_query: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Map raw SQL result rows to the renderer's {x, y, series} / {value} shape.

        Prefer explicit chart_query field mappings when column names match.
        Otherwise:
          * stat            -> single headline value
          * legacy x/y SQL  -> honor explicit ``x``/``y`` aliases
          * grouped result  -> first column = category (x), remaining columns = series
        """
        if not rows:
            return {"x": [], "y": [], "series": []}

        first_row = rows[0]
        columns = list(first_row.keys())
        cq = chart_query or {}

        # Explicit Build mappings against result columns (saved-query / custom SQL).
        x_field = cq.get("x") or cq.get("xField")
        y_metrics = cq.get("yMetrics") or []
        group_field = cq.get("groupField") or cq.get("legend")
        col_lower = {str(c).lower(): c for c in columns}

        def resolve_col(name: Optional[str]) -> Optional[str]:
            if not name:
                return None
            if name in columns:
                return name
            found = col_lower.get(str(name).lower())
            if found:
                return found
            key = re.sub(r"[^a-z0-9]", "", str(name).lower())
            if not key:
                return None
            for col in columns:
                if re.sub(r"[^a-z0-9]", "", str(col).lower()) == key:
                    return col
            bare = str(name).split(".")[-1]
            if bare != name:
                return resolve_col(bare)
            return None

        x_col = resolve_col(x_field)
        g_col = resolve_col(group_field)

        if chart_type == "stat":
            if y_metrics and isinstance(y_metrics[0], dict):
                y_col = resolve_col(y_metrics[0].get("field"))
                if y_col:
                    vals = [row.get(y_col) for row in rows if row.get(y_col) is not None]
                    agg = str(y_metrics[0].get("aggregation") or "").lower()
                    if not vals:
                        return {"value": None}
                    nums = []
                    for v in vals:
                        try:
                            nums.append(float(v))
                        except (TypeError, ValueError):
                            continue
                    if not nums:
                        return {"value": vals[-1]}
                    if agg in ("sum", "count", "distinct_count"):
                        total = sum(nums)
                        return {"value": int(round(total)) if agg.startswith("count") else total}
                    if agg in ("avg", "average", "mean"):
                        return {"value": sum(nums) / len(nums)}
                    if agg == "max":
                        return {"value": max(nums)}
                    if agg == "min":
                        return {"value": min(nums)}
                    return {"value": nums[-1]}
            if "value" in first_row:
                return {"value": first_row["value"]}
            if "y" in columns:
                y_vals = [row.get("y") for row in rows]
                return {"value": y_vals[-1] if y_vals else None}
            primary = columns[0] if columns else None
            out: Dict[str, Any] = {"value": first_row.get(primary) if primary else None}
            # AI-generated KPI tiles with a temporal column: _sql_kpi emits a
            # sibling `comparison_<primary>` column (prior-period equivalent
            # of the windowed primary metric) precisely so this raw-SQL path
            # — which has no structured chart_query/filters for
            # _apply_stat_period_comparison's WoW/MoM/QoQ/YoY re-execution to
            # shift — can still show a trend badge. See report_templates.py's
            # _sql_kpi docstring (time_col param) for the full rationale.
            # No comparisonLabel here on purpose — StatWidget.tsx already
            # falls back to an i18n'd t('prior_period') string for the
            # label-less case (see its sparkline-trend branch); sending a
            # hardcoded English label from this Python response would bypass
            # that and always render in English regardless of the viewer's
            # locale.
            comparison_col = f"comparison_{primary}" if primary else None
            if comparison_col and comparison_col in columns:
                comp_val = first_row.get(comparison_col)
                if comp_val is not None:
                    out["comparisonValue"] = comp_val
            return out

        if x_col and y_metrics:
            metric_series = []
            for ym in y_metrics:
                if not isinstance(ym, dict):
                    continue
                y_col = resolve_col(ym.get("field"))
                if not y_col:
                    continue
                metric_series.append({
                    "name": self._metric_series_name(ym),
                    "data": [row.get(y_col) for row in rows],
                })
            if metric_series:
                result = {
                    "x": [row.get(x_col) for row in rows],
                    "y": metric_series[0]["data"],
                    "series": metric_series,
                }
                if g_col:
                    result["group_field"] = [row.get(g_col) for row in rows]
                return result

        # Template / saved SQL that already aliases its output as x / y.
        if "x" in columns or "y" in columns:
            x_vals = [row.get("x") for row in rows]
            y_vals = [row.get("y") for row in rows]
            return {"x": x_vals, "y": y_vals, "series": [{"name": "Value", "data": y_vals}]}

        # Single explicit value column (e.g. gauge SQL aliased as `value`).
        if len(columns) == 1 and "value" in first_row:
            return {"value": first_row["value"]}

        # Generic GROUP BY result: first column is the category dimension,
        # each remaining column becomes a numeric series.
        x_col = columns[0]
        series_cols = columns[1:]
        x_vals = [row.get(x_col) for row in rows]
        if not series_cols:
            return {"x": x_vals, "y": [], "series": []}
        series = [
            {"name": str(col), "data": [row.get(col) for row in rows]}
            for col in series_cols
        ]
        mapped = {"x": x_vals, "y": series[0]["data"], "series": series}
        if chart_type == "table":
            mapped["x_name"] = str(x_col)  # the first column's own heading, instead of "Category"
        return mapped

    def _sort_and_limit_sql_rows(
        self,
        rows: List[Dict[str, Any]],
        chart_query: Dict[str, Any],
        chart_type: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """Apply sortBy/sortOrder/limit for the raw SQL (aggregation=none) path."""
        if not rows:
            return rows

        cq = chart_query or {}
        sort_by = self._normalize_sort_by(cq.get("sortBy"))
        sort_order = self._normalize_sort_order(cq.get("sortOrder"))
        ascending = sort_order != "desc"

        columns = list(rows[0].keys())
        col_lower = {str(c).lower(): c for c in columns}

        def resolve(name: Optional[str]) -> Optional[str]:
            if not name:
                return None
            if name in columns:
                return name
            return col_lower.get(str(name).lower())

        x_col = resolve(cq.get("x") or cq.get("xField"))
        y_metrics = cq.get("yMetrics") or []
        y_col = None
        if y_metrics and isinstance(y_metrics[0], dict):
            y_col = resolve(y_metrics[0].get("field"))
        if not y_col:
            y_col = resolve("y") or (columns[1] if len(columns) > 1 else None)

        sort_col: Optional[str] = None
        if sort_by in (None, "", "record_order"):
            sort_col = None
        elif sort_by == "x":
            sort_col = x_col or columns[0]
        elif sort_by == "y":
            sort_col = y_col
        else:
            sort_col = resolve(str(sort_by))

        out = list(rows)
        if sort_col:
            def sort_key(row: Dict[str, Any]):
                val = row.get(sort_col)
                if val is None:
                    return (1, "")
                if isinstance(val, (int, float)):
                    return (0, val)
                try:
                    return (0, float(val))
                except (TypeError, ValueError):
                    return (0, str(val).lower())

            out.sort(key=sort_key, reverse=not ascending)

        limit = 5000
        try:
            if cq.get("limit") is not None:
                limit = max(1, int(cq.get("limit")))
        except Exception:
            limit = 5000
        if chart_type not in ("stat", "gauge"):
            out = out[:limit]
        return out

    def _sample_template_fallback_result(self, chart: Chart) -> Dict[str, Any]:
        """
        Return deterministic demo data when optional sample DuckDB files are not
        present. This keeps CE-only/new-dev template dashboards renderable.
        """
        seed_text = f"{chart.title}|{chart.chart_type}|{chart.chart_query}"
        seed = int(hashlib.sha256(seed_text.encode("utf-8")).hexdigest()[:8], 16)

        def value(offset: int, minimum: int = 20, spread: int = 180) -> int:
            return minimum + ((seed >> (offset % 16)) % spread)

        if chart.chart_type == "stat":
            return {"value": value(3, minimum=8, spread=950)}

        if chart.chart_type == "scatter":
            points = [
                [value(i * 2, minimum=5, spread=120), value(i * 3, minimum=10, spread=180), "Sample"]
                for i in range(12)
            ]
            return {
                "series": [{"name": chart.title or "Sample", "data": points}],
                "xAxisLabel": "Sample X",
                "yAxisLabel": "Sample Y",
            }

        chart_query = chart.chart_query or {}
        x_field = str(chart_query.get("x") or "").lower()

        if "date" in x_field or chart.chart_type in {"line", "area"}:
            labels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"]
        elif "status" in x_field:
            labels = ["Active", "Pending", "Closed", "Overdue"]
        elif "type" in x_field:
            labels = ["Type A", "Type B", "Type C", "Type D"]
        elif "branch" in x_field:
            labels = ["Branch 1", "Branch 2", "Branch 3", "Branch 4"]
        else:
            labels = ["Segment A", "Segment B", "Segment C", "Segment D"]

        y_vals = [value(i * 3, minimum=10, spread=240) for i, _ in enumerate(labels)]
        # Never use the widget title as a series/column name — tables would show
        # "Breakdown by Submitted Date" as the measure header.
        cq = chart.chart_query if isinstance(chart.chart_query, dict) else {}
        y_metrics = cq.get("yMetrics") or []
        series_name = "Value"
        if y_metrics and isinstance(y_metrics[0], dict):
            series_name = self._metric_series_name(y_metrics[0])
        elif cq.get("yMetric"):
            series_name = str(cq.get("yMetric")).replace("_", " ").title()
        elif cq.get("aggregate"):
            series_name = str(cq.get("aggregate")).replace("_", " ").title()
        return {
            "x": labels,
            "y": y_vals,
            "series": [{"name": series_name, "data": y_vals}],
        }

    # =========================================================
    # DATABASE EXECUTION
    # =========================================================
    async def _execute_db_source(
        self, data_source: DataSource, x_field: Optional[str], aggregate: Optional[str], 
        y_metric: Optional[str], y_metrics: List[Dict],
        has_y_metrics_defined: bool,
        group_field: Optional[str], order_clause: str,
        n_primary: int = 1,
        x_grain: Optional[str] = None,
        filters: List[Dict] = [],
        metric_filters: List[Dict] = [],
        limit: int = 5000,
        series_limit: Optional[int] = None,
        chart_query: Optional[Dict] = None,
        from_clause_override: Optional[str] = None,
        identity: QueryAccess = None,
    ) -> Dict[str, Any]:
        self._bind_sql_dialect(data_source)
        chart_query = chart_query or {}
        schema_info = data_source.schema or {}
        joins = chart_query.get("joins") if isinstance(chart_query.get("joins"), list) else []

        if from_clause_override:
            from_clause = from_clause_override
            table, schema = "_aicser_saved", "main"
            display_dimension = None
        else:
            table, schema = self._resolve_table_from_chart(chart_query, schema_info)

            if not table:
                raise ValueError("Table name missing in data source schema")

            display_dimension = self._infer_fk_display_dimension(schema_info, self._bare_table_name(table), x_field, joins)
            if display_dimension and display_dimension.get("join"):
                joins = [*joins, display_dimension["join"]]
            from_clause = self._build_from_clause(
                self._qualified_table_ref(schema, table), joins
            )
        
        # USE MultiEngineQueryService for external databases
        ds_dict = {
            "id": data_source.id,
            "type": data_source.type,
            "db_type": data_source.db_type,
            "format": data_source.format,
            "schema": schema_info,
            "connection_config": data_source.connection_config,
            "project_id": str(data_source.project_id),
            "user_id": str(data_source.user_id) if data_source.user_id else None,
            "file_path": data_source.file_path,
        }
        multi = get_multi_engine_query_service()

        # If we have multiple y_metrics and no x_field, we calculate them as standalone values
        if not x_field and y_metrics:
            select_fields = []
            for i, ym in enumerate(y_metrics):
                expr = self._build_metric_sql(ym)
                if not expr:  # malformed/unsafe computed metric → fail closed
                    expr = "0"
                select_fields.append(f"{expr} AS val_{i}")
            
            where_clause = self._apply_filters_db(filters)
            having_clause = self._apply_metric_filters_db(metric_filters)
            sql = f"SELECT {', '.join(select_fields)} FROM {from_clause} {where_clause} {having_clause}"
            exec_res = await multi.execute_query(sql, ds_dict, identity=identity)
            if not exec_res.get("success"):
                raise Exception(f"Query execution failed: {exec_res.get('error')}")
            
            rows = exec_res.get("data", [])
            row = rows[0] if rows else {}
            
            # For Pie chart with multiple metrics but no x: 
            # x values are the metric names, y values are the results
            labels = []
            values = []
            for i, ym in enumerate(y_metrics):
                agg_type = ym.get("aggregation", "count")
                field = ym.get("field")
                label = ym.get("label") or (f"{agg_type.capitalize()} of {field}" if field else "Count")
                labels.append(label)
                values.append(row.get(f"val_{i}", 0))
            
            return {"x": labels, "y": values}

        # Standard grouping logic
        agg_func = self._get_aggregate_func(aggregate, y_metric)
        
        # Override with first y_metric if available for single-metric view
        if y_metrics:
            first_ym = y_metrics[0]
            agg_func = self._get_aggregate_func(first_ym.get("aggregation", "count"), first_ym.get("field"))

        # Build GROUP BY clause
        group_by_fields = []
        if x_field:
            if display_dimension:
                group_by_fields.append(display_dimension["expression"])
            elif x_grain:
                db_type = data_source.db_type or "postgres"
                transformed_x = self._get_date_trunc(x_field, x_grain, db_type)
                group_by_fields.append(transformed_x)
            else:
                group_by_fields.append(self._quote_identifier(x_field))
        if group_field and group_field != x_field:
            group_by_fields.append(self._quote_identifier(group_field))
        
        group_by_clause = f"GROUP BY {', '.join(group_by_fields)}" if group_by_fields else ""

        # Build SELECT clause
        select_fields = []
        if x_field:
            if display_dimension:
                select_fields.append(f"{display_dimension['expression']} AS x")
            elif x_grain:
                db_type = data_source.db_type or "postgres"
                transformed_x = self._get_date_trunc(x_field, x_grain, db_type)
                select_fields.append(f"{transformed_x} AS x")
            else:
                select_fields.append(f"{self._quote_identifier(x_field)} AS x")
        else:
            select_fields.append("'Total' AS x")
            
        if group_field and group_field != x_field:
            select_fields.append(f"{self._quote_identifier(group_field)} AS group_field")
            
        # Support multiple metrics
        metric_aliases = []
        if y_metrics:
            for i, ym in enumerate(y_metrics):
                agg_type = ym.get("aggregation", "count")
                field = ym.get("field")
                expr = self._build_metric_sql(ym)
                if not expr:  # malformed/unsafe computed metric → fail closed
                    expr = "0"
                alias = f"y_{i}"
                select_fields.append(f"{expr} AS {alias}")
                metric_aliases.append({
                    "alias": alias,
                    "name": self._metric_series_name(ym)
                })
        elif has_y_metrics_defined:
            # yMetrics explicitly provided but empty - return 0s so we see labels but no values
            select_fields.append("0 AS y")
            metric_aliases.append({"alias": "y", "name": "Value"})
        else:
            # Fallback for old charts / simple aggregate mode
            agg_func = self._get_aggregate_func(aggregate or "count", y_metric)
            select_fields.append(f"{agg_func} AS y")
            metric_aliases.append({"alias": "y", "name": "Value"})
        
        select_clause = ", ".join(select_fields)
        where_clause = self._apply_filters_db(filters)
        having_clause = self._apply_metric_filters_db(metric_filters)

        sql = f"SELECT {select_clause} FROM {from_clause} {where_clause} {group_by_clause} {having_clause} {order_clause} LIMIT {limit}"


        exec_res = await multi.execute_query(sql, ds_dict, identity=identity)
        if not exec_res.get("success"):
            raise Exception(f"Query execution failed: {exec_res.get('error')}")
            
        rows = exec_res.get("data", [])

        result = {
            "x": [row.get("x") for row in rows],
        }

        all_series = [
            {"name": m["name"], "data": [row.get(m["alias"]) for row in rows]}
            for m in metric_aliases
        ]

        # Use n_primary to split into series and secondarySeries
        result["series"] = all_series[:n_primary]
        result["secondarySeries"] = all_series[n_primary:]

        # Provide x, y, y2 for simple cases or backward compatibility
        if result["series"]:
            result["y"] = result["series"][0]["data"]
        
        if result["secondarySeries"]:
            result["y2"] = result["secondarySeries"][0]["data"]

        if group_field and group_field != x_field:
            result["group_field"] = [row.get("group_field") for row in rows]

        return result

    # =========================================================
    # FILE (PANDAS) EXECUTION
    # =========================================================
    def _execute_file_source(
        self, data_source: DataSource, x_field: Optional[str], aggregate: Optional[str], 
        y_metric: Optional[str], y_metrics: List[Dict],
        has_y_metrics_defined: bool,
        group_field: Optional[str], sort_by: str, sort_order: str, 
        group_sort_by: str, group_order: str,
        n_primary: int = 1,
        x_grain: Optional[str] = None,
        filters: List[Dict] = [],
        metric_filters: List[Dict] = [],
        limit: int = 5000,
        series_limit: Optional[int] = None
    ) -> Dict[str, Any]:
        if not data_source.sample_data:
            raise ValueError("No sample data available")

        import pandas as pd

        data = (
            json.loads(data_source.sample_data)
            if isinstance(data_source.sample_data, str)
            else data_source.sample_data
        )
        df = pd.DataFrame(data)

        # Apply filters
        df = self._apply_filters_pandas(df, filters)

        if x_field and x_field not in df.columns:
            raise ValueError(f"Field {x_field} not found in file data")

        # Apply x_grain (date bucketing) if requested
        if x_field and x_grain:
            try:
                # Try to convert to datetime
                df[x_field] = pd.to_datetime(df[x_field], errors='coerce')
                # Drop rows where datetime conversion failed if they existed
                df = df.dropna(subset=[x_field])
                
                # Apply grain
                if x_grain == 'year':
                    df[x_field] = df[x_field].dt.to_period('Y').dt.to_timestamp()
                elif x_grain == 'quarter':
                    df[x_field] = df[x_field].dt.to_period('Q').dt.to_timestamp()
                elif x_grain == 'month':
                    df[x_field] = df[x_field].dt.to_period('M').dt.to_timestamp()
                elif x_grain == 'week':
                    df[x_field] = df[x_field].dt.to_period('W').dt.to_timestamp()
                elif x_grain == 'day':
                    df[x_field] = df[x_field].dt.to_period('D').dt.to_timestamp()
                elif x_grain == 'hour':
                    df[x_field] = df[x_field].dt.to_period('H').dt.to_timestamp()
            except Exception as e:
                # Fallback to raw if date conversion fails
                pass

        # Multi-metric no-x case
        if not x_field and y_metrics:
            labels = []
            values = []
            for ym in y_metrics:
                agg_type = ym.get("aggregation", "count")
                field = ym.get("field")

                if ym.get("computed"):
                    try:
                        cm = self._compute_metric_pandas(df, ym, group_by=[])
                        col = ym.get("field", "value")
                        val = float(cm[col].iloc[0]) if col in cm.columns and len(cm) else 0
                    except Exception:
                        val = 0
                    labels.append(ym.get("label") or field or "Ratio")
                    values.append(val)
                    continue

                val = 0
                if agg_type in ("count_distinct",):
                    agg_type = "distinct_count"
                if agg_type == "count":
                    # Match SQL COUNT(field) = non-null count when a field is chosen
                    if field and field in df.columns:
                        val = int(pd.to_numeric(df[field], errors="coerce").count())
                    else:
                        val = len(df)
                elif agg_type == "distinct_count":
                    val = int(df[field].nunique(dropna=True)) if field and field in df.columns else 0
                elif field in df.columns:
                    col_data = pd.to_numeric(df[field], errors='coerce').dropna()
                    if not col_data.empty:
                        if agg_type == "sum": val = col_data.sum()
                        elif agg_type == "avg": val = col_data.mean()
                        elif agg_type == "max": val = col_data.max()
                        elif agg_type == "min": val = col_data.min()
                
                label = ym.get("label") or (f"{agg_type.capitalize()} of {field}" if field else "Count")
                labels.append(label)
                values.append(val)
            return {"x": labels, "y": values}
        
        # Explicit empty metrics case for no-x
        if not x_field and has_y_metrics_defined and not y_metrics:
            return {"x": ["Total"], "y": [0]}

        # Determine grouping fields
        group_by_fields = []
        if x_field:
            group_by_fields.append(x_field)
        if group_field and group_field != x_field:
            group_by_fields.append(group_field)

        # Determine aggregator
        agg_to_use = aggregate
        metric_to_use = y_metric
        if y_metrics:
            agg_to_use = y_metrics[0].get("aggregation", "count")
            metric_to_use = y_metrics[0].get("field")

        # Apply grouping if x_field exists
        output_metrics = []
        if x_field:
            if not y_metrics:
                if has_y_metrics_defined:
                    # Explicitly no metrics, return 0s
                    grouped = df.groupby(group_by_fields).size().reset_index(name="y")
                    grouped["y"] = 0
                else:
                    # Single metric fallback (old style)
                    metric_to_use = y_metric
                    agg_to_use = aggregate or "count"
                    
                    if agg_to_use == "count":
                        if metric_to_use and metric_to_use in df.columns:
                            grouped = df.groupby(group_by_fields)[metric_to_use].count().reset_index(name="y")
                        else:
                            grouped = df.groupby(group_by_fields).size().reset_index(name="y")
                    elif agg_to_use == "distinct_count" and metric_to_use:
                        grouped = df.groupby(group_by_fields)[metric_to_use].nunique().reset_index(name="y")
                    elif metric_to_use and metric_to_use in df.columns:
                        df[metric_to_use] = pd.to_numeric(df[metric_to_use], errors='coerce')
                        df_clean = df.dropna(subset=[metric_to_use])
                        if agg_to_use == "sum": grouped = df_clean.groupby(group_by_fields)[metric_to_use].sum().reset_index(name="y")
                        elif agg_to_use == "avg": grouped = df_clean.groupby(group_by_fields)[metric_to_use].mean().reset_index(name="y")
                        elif agg_to_use == "max": grouped = df_clean.groupby(group_by_fields)[metric_to_use].max().reset_index(name="y")
                        elif agg_to_use == "min": grouped = df_clean.groupby(group_by_fields)[metric_to_use].min().reset_index(name="y")
                        else: grouped = df.groupby(group_by_fields).size().reset_index(name="y")
                    else:
                        grouped = df.groupby(group_by_fields).size().reset_index(name="y")
                output_metrics.append({
                    "alias": "y", 
                    "name": y_metric if y_metric else (aggregate.capitalize() if aggregate else "Count"),
                    "field": y_metric,
                    "aggregation": aggregate or "count"
                })
            else:
                # Multiple metrics
                agg_map = {}
                numeric_fields_to_cast = set()
                computed_metrics = []  # (alias, ym) — merged after grouping

                for i, ym in enumerate(y_metrics):
                    agg_type = ym.get("aggregation", "count")
                    field = ym.get("field")
                    alias = f"y_{i}"

                    if ym.get("computed"):
                        computed_metrics.append((alias, ym))
                        output_metrics.append({
                            "alias": alias,
                            "name": ym.get("label") or field or "Ratio",
                            "field": field,
                            "aggregation": "computed",
                        })
                        continue

                    if agg_type == "count":
                        # If field is provided, count non-nulls. Otherwise count all rows (size).
                        agg_map[alias] = (field, "count") if field and field in df.columns else (df.columns[0], "size")
                    elif agg_type == "distinct_count":
                        agg_map[alias] = (field, "nunique")
                    else:
                        # Normalize common aggregations for Pandas
                        pandas_agg = agg_type
                        if agg_type == "avg":
                            pandas_agg = "mean"
                        
                        agg_map[alias] = (field, pandas_agg)
                        
                        # Collect fields that need numeric casting
                        if field and field in df.columns and pandas_agg in ("sum", "mean", "min", "max"):
                            numeric_fields_to_cast.add(field)
                    
                    output_metrics.append({
                        "alias": alias,
                        "name": self._metric_series_name(ym),
                        "field": field,
                        "aggregation": agg_type
                    })

                # Cast required fields to numeric to avoid "no numeric types" errors in Pandas
                for field in numeric_fields_to_cast:
                    df[field] = pd.to_numeric(df[field], errors='coerce')
                
                # Build aggregation dict
                agg_dict = {}
                for alias, (field, agg) in agg_map.items():
                    if agg == "size":
                        continue # size is handled separately
                    agg_dict[alias] = pd.NamedAgg(column=field, aggfunc=agg)

                if not agg_dict:
                    # Only size-based counts
                    grouped = df.groupby(group_by_fields).size().reset_index(name="y_0")
                    # If there were multiple size-based counts (weird but possible), they'd all be the same anyway
                else:
                    grouped = df.groupby(group_by_fields).agg(**agg_dict).reset_index()
                    # Add size-based counts if any
                    for alias, (field, agg) in agg_map.items():
                        if agg == "size":
                            # We need to compute size and join or assign
                            # Since it's the same grouping, we can just assign the values from a size() call
                            sizes = df.groupby(group_by_fields).size().values
                            grouped[alias] = sizes

                # Merge computed (ratio) metrics, aligned on the same grouping keys
                for alias, ym in computed_metrics:
                    try:
                        cm_df = self._compute_metric_pandas(df, ym, group_by_fields)
                        value_col = ym.get("field", "value")
                        cm_df = cm_df.rename(columns={value_col: alias})
                        if alias in grouped.columns:
                            grouped = grouped.drop(columns=[alias])
                        grouped = grouped.merge(cm_df, on=group_by_fields, how="left")
                        grouped[alias] = grouped[alias].fillna(0)
                    except Exception:
                        if alias not in grouped.columns:
                            grouped[alias] = 0
        else:
            # Fallback for no-x if y_metrics didn't handle it (handled by early return in _execute_file_source)
            grouped = pd.DataFrame([{"x": "Total", "y": len(df)}])
            x_field = "x"
            output_metrics.append({"alias": "y", "name": "Value"})

        # Apply comprehensive sorting
        sort_by = self._normalize_sort_by(sort_by)
        sort_order = self._normalize_sort_order(sort_order)

        # Apply series limit if grouped
        if group_field and series_limit and group_field in grouped.columns:
            # Find top N series by total value of the first metric
            metric_col = output_metrics[0]["alias"]
            if metric_col in grouped.columns:
                top_series = grouped.groupby(group_field)[metric_col].sum().abs().sort_values(ascending=False).head(series_limit).index
                grouped = grouped[grouped[group_field].isin(top_series)]
        
        # Apply metric filters
        grouped = self._apply_metric_filters_pandas(grouped, metric_filters, output_metrics)

        if sort_by == "x" and x_field in grouped.columns:
            grouped = grouped.sort_values(by=x_field, ascending=(sort_order == "asc"))
        elif sort_by == "y":
            primary_y = "y" if "y" in grouped.columns else "y_0"
            if primary_y in grouped.columns:
                grouped = grouped.sort_values(by=primary_y, ascending=(sort_order == "asc"))
        elif isinstance(sort_by, str) and sort_by.startswith("y_") and sort_by in grouped.columns:
            grouped = grouped.sort_values(by=sort_by, ascending=(sort_order == "asc"))
        elif sort_by == "group" and group_field and group_field in grouped.columns:
            grouped = grouped.sort_values(by=group_field, ascending=(sort_order == "asc"))
            
        # Group field secondary sort
        if group_field and group_field != x_field and group_field in grouped.columns:
            if group_sort_by == "field":
                group_ascending = self._normalize_sort_order(group_order) == "asc"
                primary_sort = x_field if sort_by=="x" else ( "y" if "y" in grouped.columns else "y_0")
                if primary_sort in grouped.columns:
                    grouped = grouped.sort_values(by=[primary_sort, group_field], 
                                               ascending=[sort_order=="asc", group_ascending])

        # Prevent massive unpaginated responses
        grouped = grouped.head(limit)


        result = {
            "x": grouped[x_field].astype(str).tolist(),
        }

        all_series = [
            {"name": m["name"], "data": grouped[m["alias"]].tolist()}
            for m in output_metrics
        ]

        # Use n_primary to split into series and secondarySeries
        result["series"] = all_series[:n_primary]
        result["secondarySeries"] = all_series[n_primary:]

        # Provide x, y, y2 for simple cases or backward compatibility
        if result["series"]:
            result["y"] = result["series"][0]["data"]
        
        if result["secondarySeries"]:
            result["y2"] = result["secondarySeries"][0]["data"]

        if group_field and group_field != x_field and group_field in grouped.columns:
            result["group_field"] = grouped[group_field].astype(str).tolist()

        return result

    # =========================================================
    # HELPERS
    # =========================================================
    def _is_valid_field_name(self, field_name: str) -> bool:
        if not field_name or not isinstance(field_name, str):
            return False
        # Uploaded files and spreadsheets commonly contain display-style column
        # names ("Units Sold", "Manufacturing Price"). Allow those names, but
        # reject SQL syntax and quoting characters.
        return bool(re.match(r"^[A-Za-z0-9_][A-Za-z0-9_ .-]*$", field_name.strip()))

    def _quote_identifier(self, identifier: str) -> str:
        """Quote a validated table/column identifier, preserving dotted paths.

        Quoting follows the dialect the current statement is being built for
        (see `_sql_dialect`), so the same builder serves PostgreSQL, MySQL and
        T-SQL.
        """
        if not self._is_valid_field_name(identifier):
            raise ValueError(f"Invalid field name: {identifier}")
        parts = [part.strip() for part in str(identifier).split(".") if part.strip()]
        return ".".join(self._quote_raw_identifier(part) for part in parts)

    @classmethod
    def _sql_literal(cls, value: Any) -> str:
        """Render `value` as a dialect-correct SQL string literal.

        SECURITY: runtime filter values used to be escaped via
        str(value).replace("'", "''") -- correct on PostgreSQL but not on
        MySQL/MariaDB, where a trailing backslash escapes the closing quote
        and hands the rest of the filter predicate to the caller (the same
        class of bug rls_predicate_builder.py's docstring documents, and
        _apply_filters_to_query in data/router.py was already fixed the same
        way for the query-editor path). Filters reach this builder from
        dashboard-level runtime filters at view time, not just chart-editor
        input, so this is reachable by any dashboard viewer driving a filter
        widget.
        """
        from sqlglot import exp

        from src.modules.data.services.multi_engine_query_service import DB_TYPE_TO_SQLGLOT_DIALECT

        dialect = DB_TYPE_TO_SQLGLOT_DIALECT.get(cls._current_dialect())
        return exp.Literal.string(str(value)).sql(dialect=dialect) if dialect else exp.Literal.string(str(value)).sql()

    def _projected_sql_columns(self, sql: str) -> set[str]:
        """Best-effort output-column extraction for saved SQL filter safety."""
        text_sql = (sql or "").strip().rstrip(";")
        match = re.match(r"(?is)^\s*select\s+(.*?)\s+from\s+", text_sql)
        if not match:
            return set()

        select_clause = match.group(1)
        columns: set[str] = set()
        depth = 0
        quote: Optional[str] = None
        token = []
        parts: List[str] = []
        for ch in select_clause:
            if quote:
                token.append(ch)
                if ch == quote:
                    quote = None
                continue
            if ch in ("'", '"', "`"):
                quote = ch
                token.append(ch)
                continue
            if ch == "(":
                depth += 1
            elif ch == ")" and depth > 0:
                depth -= 1
            if ch == "," and depth == 0:
                parts.append("".join(token).strip())
                token = []
            else:
                token.append(ch)
        if token:
            parts.append("".join(token).strip())

        for part in parts:
            if part == "*":
                return set()
            alias_match = re.search(r'(?is)\s+as\s+("([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][A-Za-z0-9_ .-]*))\s*$', part)
            if alias_match:
                alias = next((g for g in alias_match.groups()[1:] if g), "")
                if alias:
                    columns.add(alias.strip())
                continue
            simple_match = re.match(r'(?is)^(?:"([^"]+)"|`([^`]+)`|([A-Za-z_][A-Za-z0-9_ .-]*))(?:\s*)$', part)
            if simple_match:
                name = next((g for g in simple_match.groups() if g), "")
                if name:
                    columns.add(name.split(".")[-1].strip())
        return columns

    def _filters_projected_by_saved_sql(self, filters: List[Dict], sql: str) -> List[Dict]:
        projected = self._projected_sql_columns(sql)
        if not projected:
            return filters
        cleaned: List[Dict] = []
        for f in filters or []:
            if not isinstance(f, dict):
                continue
            if f.get("type") == "sql":
                logger.info("Skipping raw SQL runtime filter for saved chart SQL")
                continue
            field = str(f.get("field") or "").strip()
            if not field or field in projected or field.split(".")[-1] in projected:
                cleaned.append(f)
            else:
                logger.info(
                    "Skipping runtime filter %s for saved chart SQL; projected columns=%s",
                    field,
                    sorted(projected),
                )
                skipped = _UNAPPLIED_FILTERS.get()
                if skipped is not None and field not in skipped:
                    skipped.append(field)
        return cleaned
    
    def _build_order_clause(self, sort_by: str, sort_order: str, x_field: Optional[str], has_y_metrics: bool = False) -> str:
        sort_by = self._normalize_sort_by(sort_by)
        sort_order = self._normalize_sort_order(sort_order)
        direction = "ASC" if sort_order == "asc" else "DESC"
        if sort_by == "x" and x_field:
            # Order by the "x" output alias, not the raw column: when date
            # bucketing (x_grain) is applied, SELECT/GROUP BY use date_trunc(...)
            # AS x, and ordering by the raw column breaks on engines (DuckDB)
            # that require it to appear in GROUP BY. The alias matches both cases.
            return f"ORDER BY x {direction}"
        if sort_by == "y":
            # If multiple metrics, sort by the first one y_0, else y
            alias = "y_0" if has_y_metrics else "y"
            return f"ORDER BY {alias} {direction}"
        # Sort by a specific metric alias (y_1, y_2, …)
        if isinstance(sort_by, str) and sort_by.startswith("y_") and sort_by[2:].isdigit():
            return f"ORDER BY {sort_by} {direction}"
        if sort_by == "group":
            return f"ORDER BY group_field {direction}"
        return ""

    def _saved_sql_sort(
        self, sql: str, x_field: Optional[str], y_metrics: List[Any]
    ) -> Optional[Tuple[str, str]]:
        """The saved SQL's first ORDER BY key as a chart sort: ("x" | "y_<i>", "asc" | "desc"),
        when it orders by the chart's x column or one of its metric columns."""
        try:
            import sqlglot
            from sqlglot import exp

            tree = sqlglot.parse_one(sql)
        except Exception:
            return None
        order = tree.args.get("order") if tree is not None else None
        if not order or not order.expressions:
            return None
        first = order.expressions[0]
        key = first.this
        name = (key.name if isinstance(key, (exp.Column, exp.Identifier)) else "").lower()
        if not name:
            return None
        direction = "desc" if first.args.get("desc") else "asc"
        if x_field and name == str(x_field).lower():
            return "x", direction
        for i, ym in enumerate(y_metrics):
            if isinstance(ym, dict) and str(ym.get("field") or "").lower() == name:
                return f"y_{i}", direction
        return None

    def _normalize_sort_by(self, sort_by: Optional[str]) -> str:
        if sort_by in (None, "", "order", "record_order"):
            return "record_order"
        if sort_by in ("x", "y", "group"):
            return sort_by
        if isinstance(sort_by, str) and sort_by.startswith("y_") and sort_by[2:].isdigit():
            return sort_by
        return "record_order"

    def _normalize_stat_timeseries_result(self, chart: Chart, result: Dict[str, Any]) -> Dict[str, Any]:
        """Collapse a period series into a KPI headline while keeping sparkline data.

        Industry KPI pattern: big number = full-window aggregate; sparkline = buckets;
        comparison = prior bucket (calendar PoP may override later).
        """
        y_data = result.get("y") or []
        series = result.get("series") or []
        series_data = series[0].get("data") if series and isinstance(series[0], dict) else []
        points = [p for p in (y_data or series_data or []) if p is not None]
        if not points:
            return result

        cq = chart.chart_query if isinstance(chart.chart_query, dict) else {}
        metrics = cq.get("yMetrics") or []
        agg = ""
        if metrics and isinstance(metrics[0], dict):
            agg = str(metrics[0].get("aggregation") or "").lower()
        if not agg:
            agg = str(cq.get("aggregate") or "").lower()

        nums = []
        for p in points:
            try:
                nums.append(float(p))
            except (TypeError, ValueError):
                continue
        if not nums:
            return result

        if agg in ("sum", "count", "distinct_count"):
            val: Any = sum(nums)
            if agg in ("count", "distinct_count") and all(float(n).is_integer() for n in nums):
                val = int(round(val))
        elif agg in ("avg", "average", "mean"):
            val = sum(nums) / len(nums)
        elif agg == "max":
            val = max(nums)
        elif agg == "min":
            val = min(nums)
        else:
            # Latest-period KPIs (no explicit agg / rate metrics)
            val = nums[-1]

        normalized: Dict[str, Any] = {"value": val}
        if y_data:
            normalized["y"] = y_data
        if series:
            normalized["series"] = series
        if result.get("x") is not None:
            normalized["x"] = result.get("x")
        # Only a series over time has a "latest period": rows by category (provinces, products)
        # have no order to compare, and "−46.8% vs the period before" for the last province
        # against the one before it was nonsense.
        xs = [v for v in (result.get("x") or []) if v is not None]
        date_like = re.compile(r"^\d{4}-\d{2}(-\d{2})?([T ].*)?$")
        over_time = bool(cq.get("xGrain")) or (
            bool(xs) and all(hasattr(v, "year") or date_like.match(str(v)) for v in xs[:12])
        )
        if len(nums) >= 2 and over_time:
            # Like-for-like change: the latest bucket vs the one before. The headline may be the
            # whole-window total (sum/count), and comparing that total to one prior bucket showed
            # "+1100% vs prior period" for 120 loans against last month's 10.
            normalized["comparisonValue"] = nums[-2]
            normalized["currentPeriodValue"] = nums[-1]
            normalized["sparklineValues"] = nums
        return normalized

    def _metric_series_name(self, ym: Dict) -> str:
        """Human-readable series label for charts/tables (BI Title Case, not widget title)."""
        if ym.get("label"):
            return str(ym["label"])
        field = ym.get("field")
        agg = (ym.get("aggregation") or "count").lower()
        # Prefer clean field labels in tables ("Amount") over "Sum of amount"
        # Table prefix is plumbing ("loans.outstanding_principal" read as "Loans.outstanding
        # Principal" in the legend); the column is the label.
        pretty_field = str(field or "").split(".")[-1].replace("_", " ").strip()
        if pretty_field:
            pretty_field = " ".join(w.capitalize() for w in pretty_field.split())
        if agg in ("none", ""):
            return pretty_field or "Value"
        if agg == "count" and not field:
            return "Count"
        if agg in ("sum",) and pretty_field:
            return pretty_field
        if agg in ("avg", "average", "mean") and pretty_field:
            return f"Avg {pretty_field}"
        if agg in ("count", "distinct_count") and pretty_field:
            return f"{pretty_field} Count" if not pretty_field.lower().endswith("count") else pretty_field
        pretty = {
            "count": "Count",
            "sum": "Sum",
            "avg": "Avg",
            "mean": "Avg",
            "min": "Min",
            "max": "Max",
            "distinct_count": "Distinct Count",
        }.get(agg, agg.capitalize())
        return f"{pretty} of {pretty_field}" if pretty_field else pretty

    _TIME_CHART_TYPES = {"line", "area", "stacked-area", "stacked_area", "step"}

    def _time_axis_sort(self, chart: Any, chart_query: Dict[str, Any], sort_by: str, sort_order: str):
        """Time runs left to right unless someone chose otherwise.

        A trend (line/area chart, or any chart bucketed by a date grain) with no sort, or sorted
        by x without a direction, used to come back in GROUP BY order or newest-first, so
        axes read "Jan, Apr, Jul, Oct, Sep, Jun" or ran backwards. An explicit sortOrder, or
        sorting by the value (sortBy=y), is still respected.
        """
        is_time_axis = bool(chart_query.get("xGrain")) or str(getattr(chart, "chart_type", "") or "") in self._TIME_CHART_TYPES
        if not is_time_axis or chart_query.get("sortOrder"):
            return sort_by, sort_order
        if sort_by in ("record_order", "x"):
            return "x", "asc"
        return sort_by, sort_order

    def _normalize_sort_order(self, sort_order: Optional[str]) -> str:
        if not sort_order: return "desc"
        return "asc" if sort_order.lower() in ("asc", "ascending") else "desc"

    _TRAILING_LIMIT_RE = re.compile(r"\bLIMIT\s+(\d+)\s*(?:OFFSET\s+\d+\s*)?;?\s*$", re.IGNORECASE)

    def _extract_sql_limit(self, sql: str) -> Optional[int]:
        """Best-effort read of a trailing LIMIT literal from a single-statement SQL string.

        Used only to align a wrapping re-aggregation's default row cap with whatever
        cap the original SQL already specified — not a security boundary, so a query
        with no trailing LIMIT (or a dialect that expresses it differently) simply
        falls through to the caller's own default.
        """
        if not sql:
            return None
        match = self._TRAILING_LIMIT_RE.search(sql.strip())
        if not match:
            return None
        try:
            value = int(match.group(1))
        except (TypeError, ValueError):
            return None
        return value if value > 0 else None

    def _apply_filters_db(self, filters: List[Dict]) -> str:
        if not filters:
            return ""
        
        clauses = []
        for f in filters:
            field = f.get("field")
            operator = f.get("operator", "=")
            value = f.get("value")
            f_type = f.get("type", "simple")

            if not field or not self._is_valid_field_name(field):
                continue
            field_sql = self._quote_identifier(field)
            
            if f_type == 'sql' and f.get('sql'):
                # SECURITY: this used to splice the client-supplied filter.sql
                # string verbatim into the chart's generated WHERE clause.
                # The resulting SQL still passes through
                # multi_engine_service.execute_query()'s dangerous-keyword
                # blocklist, but UNION is deliberately not on that list (it's
                # a legitimate operator for the NL2SQL/query-editor surface),
                # so a caller with only chart:edit permission -- not the
                # elevated trust tier normally required for raw-SQL/data-
                # source-manage access -- could UNION-SELECT arbitrary other
                # tables the data source's DB credential can see, bypassing
                # the table/column scoping the chart builder is meant to
                # enforce. Saved-SQL charts already strip this filter type
                # (see _filters_projected_by_saved_sql above); doing the same
                # here so every chart execution path is consistent.
                logger.info("Skipping raw SQL runtime filter for chart query (not a saved-SQL trust boundary)")
                continue

            # Basic SQL injection protection for operator
            valid_operators = ["=", "!=", ">", ">=", "<", "<=", "like", "like_case", "in", "not_in", "is_null", "is_not_null"]
            if operator not in valid_operators:
                continue
            
            # Format value
            if operator == "is_null":
                clauses.append(f"{field_sql} IS NULL")
            elif operator == "is_not_null":
                clauses.append(f"{field_sql} IS NOT NULL")
            elif operator in ("in", "not_in"):
                # Expecting a comma-separated string or list
                if isinstance(value, str):
                    vals = [v.strip() for v in value.split(",")]
                elif isinstance(value, list):
                    vals = value
                else:
                    vals = [value]
                
                formatted_vals = []
                for v in vals:
                    if isinstance(v, (int, float)):
                        formatted_vals.append(str(v))
                    else:
                        formatted_vals.append(self._sql_literal(v))

                op_sql = "IN" if operator == "in" else "NOT IN"
                clauses.append(f"{field_sql} {op_sql} ({', '.join(formatted_vals)})")
            elif operator in ("like", "like_case"):
                # %/_ are LIKE wildcards, not part of the literal's own quoting,
                # so wrap them onto the already-escaped literal rather than
                # folding them into the pre-escaped string.
                escaped_literal = self._sql_literal(f"%{value}%")
                clauses.append(f"{field_sql} {'ILIKE' if operator == 'like' else 'LIKE'} {escaped_literal}")
            else:
                if isinstance(value, (int, float)):
                    clauses.append(f"{field_sql} {operator} {value}")
                else:
                    clauses.append(f"{field_sql} {operator} {self._sql_literal(value)}")
        
        if not clauses:
            return ""
        
        return "WHERE " + " AND ".join(clauses)

    def _apply_filters_pandas(self, df, filters: List[Dict]):
        if not filters:
            return df
        
        import pandas as pd
        
        for f in filters:
            field = f.get("field")
            operator = f.get("operator", "=")
            value = f.get("value")
            
            if not field or field not in df.columns:
                continue
                
            # Handle is_null/is_not_null
            if operator == "is_null":
                df = df[df[field].isna()]
            elif operator == "is_not_null":
                df = df[df[field].notna()]
            elif operator == "in":
                vals = value if isinstance(value, list) else [v.strip() for v in str(value).split(",")]
                df = df[df[field].astype(str).isin([str(v) for v in vals])]
            elif operator == "not_in":
                vals = value if isinstance(value, list) else [v.strip() for v in str(value).split(",")]
                df = df[~df[field].astype(str).isin([str(v) for v in vals])]
            elif operator in ("like", "like_case"):
                case = operator == "like_case"
                df = df[df[field].astype(str).str.contains(str(value), case=case, na=False)]
            elif operator == "=":
                df = df[df[field].astype(str) == str(value)]
            elif operator == "!=":
                df = df[df[field].astype(str) != str(value)]
            elif operator in (">", ">=", "<", "<="):
                df = df[_compare_series(df[field], operator, value)]
        
        return df

        # If no y_metric but agg_type is a function that needs it, 
        # it might be that agg_type itself is "count" or we fallback
        return "COUNT(*)"

    # =========================================================
    # COMPUTED (RATIO) METRICS — structured, injection-safe
    # =========================================================
    def _build_metric_side_sql(self, side: Dict[str, Any]) -> Optional[str]:
        """SQL for one side of a computed metric: AGG(field) [FILTER (WHERE ...)].

        Returns None (fail-closed) if the field is invalid, so the caller drops
        the whole metric rather than emitting partial/unsafe SQL.
        """
        if not isinstance(side, dict):
            return None
        agg = side.get("aggregation", "sum")
        field = side.get("field")
        if not field or not self._is_valid_field_name(field):
            return None
        agg_sql = self._get_aggregate_func(agg, field)
        # Reuse the existing safe filter compiler (whitelisted ops, escaped values).
        side_filters = side.get("filter") or []
        where = self._apply_filters_db(side_filters if isinstance(side_filters, list) else [])
        if where:
            # AGG(CASE WHEN cond THEN col END): the portable form of a filtered aggregate —
            # FILTER (WHERE …) only exists in PostgreSQL / DuckDB / SQLite.
            cond = where.strip()
            if cond.upper().startswith("WHERE "):
                cond = cond[6:]
            col = self._quote_identifier(field)
            case = f"CASE WHEN {cond} THEN {col} END"
            agg_l = str(agg or "sum").strip().lower()
            if agg_l in ("distinct_count", "count_distinct"):
                return f"COUNT(DISTINCT {case})"
            fn = {"sum": "SUM", "avg": "AVG", "min": "MIN", "max": "MAX", "count": "COUNT"}.get(agg_l, "SUM")
            return f"{fn}({case})"
        return agg_sql

    def _build_metric_sql(self, ym: Dict[str, Any]) -> Optional[str]:
        """SQL expression for a yMetric entry. Supports plain {field,aggregation}
        and computed ratio metrics. Returns None when a computed metric is
        malformed/unsafe (caller should skip that metric)."""
        if not isinstance(ym, dict):
            return None
        computed = ym.get("computed")
        if computed:
            if not isinstance(computed, dict) or computed.get("type") not in COMPUTED_OPERATIONS:
                return None
            num = self._build_metric_side_sql(computed.get("numerator") or {})
            den = self._build_metric_side_sql(computed.get("denominator") or {})
            if not num or not den:
                return None
            mult = computed.get("multiplier", 1)
            if mult not in (1, 100):
                mult = 1
            op = computed["type"]
            # × 1.0: integer ÷ integer truncates on several engines, and it is the one way to
            # force decimal division that every dialect accepts (BigQuery has no FLOAT type).
            if op == "ratio":
                expr = f"{num} * 1.0 / NULLIF({den}, 0)"
            elif op == "change":
                expr = f"(({num}) - ({den})) * 1.0 / NULLIF({den}, 0)"
            elif op == "difference":
                expr = f"({num}) - ({den})"
            elif op == "sum":
                expr = f"({num}) + ({den})"
            else:  # product
                expr = f"({num}) * ({den})"
            return f"{expr} * {mult}" if mult != 1 and op in ("ratio", "change") else expr
        return self._get_aggregate_func(ym.get("aggregation", "count"), ym.get("field"))

    def _compute_metric_pandas(self, df, ym: Dict[str, Any], group_by: List[str]):
        """Compute a ratio metric over a (optionally grouped) DataFrame.

        Returns a DataFrame: grouped -> columns [*group_by, alias]; ungrouped ->
        single column [alias]. Mirrors _build_metric_sql semantics for file sources.
        """
        import pandas as pd

        computed = ym.get("computed") or {}
        alias = ym.get("field", "value")
        mult = computed.get("multiplier", 1)
        if mult not in (1, 100):
            mult = 1

        agg_map = {
            "sum": "sum", "avg": "mean", "min": "min", "max": "max",
            "count": "count", "distinct_count": "nunique",
        }

        def _side(side: Dict[str, Any]):
            sub = self._apply_filters_pandas(df, side.get("filter") or [])
            field = side.get("field")
            pagg = agg_map.get(side.get("aggregation", "sum"), "sum")
            if group_by:
                all_idx = df.groupby(group_by).size().index
                if field and field in sub.columns and len(sub):
                    g = sub.groupby(group_by)[field].agg(pagg)
                else:
                    g = pd.Series(dtype=float)
                return g.reindex(all_idx).fillna(0)
            series = sub[field] if (field and field in sub.columns) else pd.Series(dtype=float)
            value = getattr(series, pagg)() if len(series) else 0
            return pd.Series([value])

        num = _side(computed.get("numerator") or {})
        den = _side(computed.get("denominator") or {})
        op = computed.get("type", "ratio")
        if op == "difference":
            ratio = num - den
        elif op == "sum":
            ratio = num + den
        elif op == "product":
            ratio = num * den
        elif op == "change":
            ratio = ((num - den) / den.replace(0, pd.NA)).fillna(0) * mult
        else:
            ratio = (num / den.replace(0, pd.NA)).fillna(0) * mult

        if group_by:
            out = ratio.reset_index()
            out.columns = list(group_by) + [alias]
            return out
        return pd.DataFrame({alias: list(ratio)})

    def _get_aggregate_func(self, aggregate: Any, y_metric: Optional[str] = None) -> str:
        """Generate SQL aggregate function based on aggregate type and metric field."""
        # Normalize aggregate type if it's a boolean or string "true"/"false"
        agg_type = aggregate
        if agg_type is True or agg_type == "true":
            # If it's just a toggle, we look at y_metric. 
            # If y_metric is one of the valid functions, we use it.
            if y_metric in ["count", "sum", "avg", "max", "min", "distinct_count", "count_distinct"]:
                agg_type = y_metric
                y_metric = None # It was the function, not the field
            else:
                agg_type = "count"
        elif agg_type is False or agg_type == "false":
            return "COUNT(*)" # Default fallback

        # Normalize aliases / casing
        if isinstance(agg_type, str):
            agg_type = agg_type.strip().lower()
        if agg_type == "count_distinct":
            agg_type = "distinct_count"
        if agg_type in ("mean", "average"):
            agg_type = "avg"

        # Don't summarize — emit the bare column (caller must GROUP BY appropriately,
        # or skip re-aggregation when all metrics are none).
        if agg_type in ("none", "raw", ""):
            if y_metric and self._is_valid_field_name(y_metric):
                return self._quote_identifier(y_metric)
            return "COUNT(*)"

        valid_aggregates = ["count", "sum", "avg", "max", "min", "distinct_count"]
        if agg_type not in valid_aggregates:
            agg_type = "count"
            
        if agg_type == "count":
            return f"COUNT({self._quote_identifier(y_metric)})" if y_metric else "COUNT(*)"
        if agg_type == "distinct_count":
            return f"COUNT(DISTINCT {self._quote_identifier(y_metric)})" if y_metric else "COUNT(*)"
            
        if y_metric and self._is_valid_field_name(y_metric):
            field_sql = self._quote_identifier(y_metric)
            if agg_type == "sum": return f"SUM({field_sql})"
            if agg_type == "avg": return f"AVG({field_sql})"
            if agg_type == "max": return f"MAX({field_sql})"
            if agg_type == "min": return f"MIN({field_sql})"
            
        # If no y_metric but agg_type is a function that needs it, 
        # it might be that agg_type itself is "count" or we fallback
        return "COUNT(*)"

    def _apply_metric_filters_db(self, filters: List[Dict]) -> str:
        if not filters:
            return ""
        
        clauses = []
        for f in filters:
            field = f.get("field")
            agg_type = f.get("aggregation", "sum")
            operator = f.get("operator", "=")
            value = f.get("value")

            if not field or not self._is_valid_field_name(field):
                continue
            
            # Simple SQL injection protection for operator
            valid_operators = ["=", "!=", ">", ">=", "<", "<="]
            if operator not in valid_operators:
                continue
            
            agg_func = self._get_aggregate_func(agg_type, field)
            
            if isinstance(value, (int, float)):
                clauses.append(f"{agg_func} {operator} {value}")
            else:
                try:
                    num_val = float(value)
                    clauses.append(f"{agg_func} {operator} {num_val}")
                except:
                    continue
        
        if not clauses:
            return ""
        
        return "HAVING " + " AND ".join(clauses)

    def _apply_metric_filters_pandas(self, df, filters: List[Dict], output_metrics: List[Dict] = []):
        if not filters or df.empty:
            return df
        
        import pandas as pd
        for f in filters:
            field = f.get("field")
            agg_type = str(f.get("aggregation", "sum")).lower()
            operator = f.get("operator", "=")
            value = f.get("value")
            
            if value is None or value == "":
                continue

            # Try to identify the target column in the aggregated DataFrame
            target_col = None
            
            # 1. Match against output_metrics metadata
            if output_metrics:
                for m in output_metrics:
                    m_field = m.get("field")
                    m_agg = str(m.get("aggregation", "count")).lower()
                    if m_field == field and m_agg == agg_type:
                        target_col = m.get("alias")
                        break

            # 2. Fallback to direct field name (for scatter or simple raw charts)
            if not target_col and field in df.columns:
                target_col = field
            
            # 3. Last resort fallback
            if not target_col and "y" in df.columns:
                target_col = "y"
            
            if not target_col:
                continue

            try:
                num_val = float(value)
                col_data = pd.to_numeric(df[target_col], errors='coerce')
                if operator == "=": df = df[col_data == num_val]
                elif operator == "!=": df = df[col_data != num_val]
                elif operator == ">": df = df[col_data > num_val]
                elif operator == ">=": df = df[col_data >= num_val]
                elif operator == "<": df = df[col_data < num_val]
                elif operator == "<=": df = df[col_data <= num_val]
            except Exception as e:
                continue

        return df

    def _get_date_trunc(self, field: str, grain: str, db_type: str) -> str:
        field_sql = self._quote_identifier(field)
        if db_type == "postgres":
            return f"DATE_TRUNC('{grain}', {field_sql})"
        if db_type == "mysql":
            if grain == "year": return f"DATE_FORMAT({field_sql}, '%Y-01-01')"
            if grain == "month": return f"DATE_FORMAT({field_sql}, '%Y-%m-01')"
            if grain == "day": return f"DATE_FORMAT({field_sql}, '%Y-%m-%d')"
            return field_sql
        if db_type == "sqlite":
            if grain == "year": return f"strftime('%Y-01-01', {field_sql})"
            if grain == "month": return f"strftime('%Y-%m-01', {field_sql})"
            if grain == "day": return f"strftime('%Y-%m-%d', {field_sql})"
            return field_sql
        return field_sql


def _compare_series(series, operator: str, value):
    """A row mask for one comparison: as numbers when the value is one, else as dates, else as text.
    A comparison that can't be made keeps no rows rather than every row (a filter never silently does nothing)."""
    import operator as op
    import pandas as pd

    fn = {">": op.gt, ">=": op.ge, "<": op.lt, "<=": op.le}[operator]
    try:
        return fn(pd.to_numeric(series, errors="coerce"), float(value))
    except (TypeError, ValueError):
        pass
    bound = pd.to_datetime(value, errors="coerce")
    if bound is not pd.NaT and not pd.isna(bound):
        dates = pd.to_datetime(series, errors="coerce", utc=getattr(bound, "tzinfo", None) is not None)
        return fn(dates, bound).fillna(False)
    return fn(series.astype(str), str(value))
