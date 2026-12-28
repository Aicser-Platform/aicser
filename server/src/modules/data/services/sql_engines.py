"""Which SQL dialect a data source speaks, and SQL written once in plain ANSI form made right for it.

Queries the platform writes itself (value profiling, code tables) are written once with double-quoted names and
LIMIT. That form is wrong on several engines, and on some it is wrong without an error: MySQL, BigQuery and
Databricks/Spark read "STATUS" as the text 'STATUS', so COUNT(DISTINCT "STATUS") counts one value. ``for_engine``
rewrites it for them (backticks, TOP); engines that read the ANSI form as meant get it unchanged.
"""

from __future__ import annotations

import logging
from typing import Any, Optional

logger = logging.getLogger(__name__)

DIALECTS = {
    "postgresql": "postgres", "postgres": "postgres", "pg": "postgres", "supabase": "postgres", "neon": "postgres",
    "timescaledb": "postgres", "cockroachdb": "postgres", "alloydb": "postgres", "greenplum": "postgres",
    "mysql": "mysql", "mariadb": "mysql", "tidb": "mysql", "singlestore": "mysql", "planetscale": "mysql",
    "aurora_mysql": "mysql", "starrocks": "starrocks", "doris": "doris",
    "clickhouse": "clickhouse", "snowflake": "snowflake", "bigquery": "bigquery", "redshift": "redshift",
    "sqlserver": "tsql", "mssql": "tsql", "tsql": "tsql", "azure_sql": "tsql", "synapse": "tsql",
    "azure_synapse": "tsql", "fabric": "tsql", "sqlite": "sqlite", "duckdb": "duckdb", "motherduck": "duckdb",
    "oracle": "oracle", "databricks": "databricks", "spark": "spark", "hive": "hive", "trino": "trino",
    "presto": "presto", "starburst": "trino", "athena": "athena", "teradata": "teradata", "drill": "drill",
}
# Source types the platform reads with DuckDB, whatever their files sit on: uploads, sheets, the managed
# lakehouse (Iceberg) and the warehouse over its Gold tables.
DUCKDB_SOURCES = {"file", "google_sheets", "sample_duckdb", "warehouse", "lakehouse_iceberg", "lakehouse"}
# Engines that misread or refuse the ANSI form (double-quoted names, LIMIT). Oracle is rewritten by the query
# service itself, after row security.
_REWRITE = {"mysql", "starrocks", "doris", "bigquery", "databricks", "spark", "hive", "tsql", "teradata"}


def dialect_of(source: Any) -> Optional[str]:
    """The sqlglot dialect of a data source (dict with type / db_type / connection_config), or None."""
    if not isinstance(source, dict):
        return None
    if str(source.get("type") or "").lower() in DUCKDB_SOURCES:
        return "duckdb"
    cfg = source.get("connection_config") if isinstance(source.get("connection_config"), dict) else {}
    for raw in (source.get("db_type"), cfg.get("db_type"), cfg.get("type"), source.get("engine"), source.get("type")):
        d = DIALECTS.get(str(raw or "").strip().lower())
        if d:
            return d
    return None


def for_engine(sql: str, source: Any) -> str:
    """``sql`` (ANSI: double-quoted names, LIMIT) in the dialect of ``source``."""
    dialect = dialect_of(source)
    if dialect not in _REWRITE:
        return sql
    try:
        import sqlglot

        return sqlglot.transpile(sql, read="postgres", write=dialect)[0]
    except Exception:  # noqa: BLE001 - sent as written; the engine says what it can't read
        logger.debug("SQL not rewritten for %s", dialect, exc_info=True)
        return sql


def parse(sql: str, dialect: Optional[str] = None):
    """A parsed statement in ``dialect``, then in the generic one; None when neither reads it."""
    import sqlglot

    for d in ([dialect] if dialect else []) + [None]:
        try:
            return sqlglot.parse_one(sql, read=d) if d else sqlglot.parse_one(sql)
        except Exception:  # noqa: BLE001
            continue
    return None
