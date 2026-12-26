"""
Multi-Engine Query Execution Service
Handles queries across different engines: DuckDB, Cube.js, Spark, Direct SQL
"""

import logging
import asyncio
import os
import re
import json
import time
from collections import OrderedDict
from typing import Dict, List, Any, Optional, Tuple, Iterable
from datetime import datetime
from enum import Enum
import pandas as pd
import aiohttp
import sqlalchemy as sa

# DuckDB for local analytics
import duckdb
import shutil
try:
    from src.modules.ai.data_source_capabilities import (
        uses_duckdb_for_execution,
        is_file_upload_duckdb,
        is_single_table_source,
    )
except ImportError:
    def uses_duckdb_for_execution(source_type: str | None, db_type: str | None = None) -> bool:
        source = (source_type or "").lower()
        dialect = (db_type or "").lower()
        return source in {"file", "file_upload", "sample_duckdb"} or dialect in {
            "csv",
            "duckdb",
            "excel",
            "json",
            "parquet",
            "xlsx",
        }

    def is_file_upload_duckdb(source_type: str | None, db_type: str | None = None) -> bool:
        return uses_duckdb_for_execution(source_type, db_type)

    def is_single_table_source(source_type: str | None, db_type: str | None = None) -> bool:
        return uses_duckdb_for_execution(source_type, db_type)
import importlib.util

# Spark for big data processing - import lazily inside SparkEngine to avoid heavy startup at import time
#  Always apply fall back here ??
from src.shared.sql_guard import lock_duckdb, reaches_outside
from src.core.edition import is_ee_enabled
from src.modules.data.services.query_identity import (
    DB_IDENTITY,
    QueryAccess,
    QueryIdentity,
    RowSecurityDenied,
    RowSecurityIdentityRequired,
    SystemQuery,
    apply_session_identity,
    clear_session_identity,
    passthrough_enabled,
)
from src.shared.query_limits import PANDAS_FALLBACK_MAX_ROWS
from src.shared.duckdb_conn import connect as duckdb_connect

logger = logging.getLogger(__name__)

_multi_engine_service: Optional["MultiEngineQueryService"] = None

# date_trunc('grain', <simple column>) — only a bare or double-quoted identifier
# is matched, so expressions (CAST(...), col + 1, CURRENT_DATE - INTERVAL ...) are
# left alone and the rewrite stays idempotent (already-cast args contain parens).
_DATE_TRUNC_COL_RE = re.compile(
    r"date_trunc\(\s*('[^']*')\s*,\s*((?:\"?[A-Za-z_][\w]*\"?\.)?\"?[A-Za-z_][\w]*\"?)\s*\)",
    re.IGNORECASE,
)
_DATE_KEYWORDS = {"CURRENT_DATE", "CURRENT_TIMESTAMP", "NOW", "TODAY", "LOCALTIMESTAMP"}


def _schema_dict(schema_info: Any) -> Dict[str, Any]:
    if isinstance(schema_info, dict):
        return schema_info
    if isinstance(schema_info, str):
        try:
            parsed = json.loads(schema_info)
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}
    return {}


def _quote_ident_part(part: str) -> str:
    return '"' + str(part).replace('"', '""') + '"'


def _quote_table_ref(ref: str) -> str:
    parts = [p.strip().strip('"') for p in str(ref or "").split(".") if p.strip()]
    if not parts or any(not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", p) for p in parts):
        return ref
    return ".".join(_quote_ident_part(p) for p in parts)


def _table_ref_variants(schema_name: str, table_name: str) -> List[str]:
    if not schema_name:
        return [table_name, _quote_ident_part(table_name)]
    return [
        f"{schema_name}.{table_name}",
        f'{schema_name}.{_quote_ident_part(table_name)}',
        f'{_quote_ident_part(schema_name)}.{table_name}',
        f'{_quote_ident_part(schema_name)}.{_quote_ident_part(table_name)}',
    ]


# AI-generated SQL text is executed against real customer databases with no
# parameterization (there's nothing to parameterize — the whole feature is
# "write and run arbitrary analytical SQL"), so this blocklist is the only
# thing standing between a crafted natural-language question and DDL/DML,
# file/network-capable functions, or a stored-procedure call. It used to only
# cover DROP/DELETE/UPDATE/INSERT/ALTER/CREATE/TRUNCATE/GRANT/REVOKE — missing
# COPY ... TO PROGRAM (Postgres RCE via shell command), LOAD_FILE/INTO
# OUTFILE/DUMPFILE (MySQL arbitrary file read/write), EXECUTE/CALL/EXEC
# (stored procedure invocation), MERGE (upsert = implicit write), SLEEP/
# PG_SLEEP/BENCHMARK (trivial DoS, unrelated to the statement_timeout added in
# direct_sql_pool.py since a function call isn't a "slow query" the DB
# planner can time out the same way), xp_/sp_ prefixed SQL Server system
# procedures, and DBLINK (Postgres SSRF/cross-server pivot). This is a
# blocklist, not an allowlist, so treat it as defense-in-depth, not a
# guarantee — least-privilege (read-only) DB credentials for connected data
# sources remain the real backstop.
_SQL_DANGEROUS_KEYWORDS = [
    'DROP', 'DELETE', 'UPDATE', 'INSERT', 'ALTER', 'CREATE', 'TRUNCATE',
    'GRANT', 'REVOKE', 'COPY', 'EXECUTE', 'EXEC', 'CALL', 'MERGE',
    'LOAD_FILE', 'OUTFILE', 'DUMPFILE', 'PROGRAM', 'SLEEP', 'PG_SLEEP',
    'BENCHMARK', 'DBLINK', 'XP_CMDSHELL',
]
_SQL_DANGEROUS_PATTERN = re.compile(
    r'(?:^|[\s,;(])(' + '|'.join(re.escape(k) for k in _SQL_DANGEROUS_KEYWORDS) + r')(?:\s|[;(),]|$)',
    re.IGNORECASE,
)
# xp_/sp_ are SQL Server system/extended stored procedure prefixes (xp_cmdshell,
# sp_configure, ...) — matched separately since they're prefixes, not whole words.
_SQL_DANGEROUS_PREFIX_PATTERN = re.compile(r'(?:^|[\s,;(])(XP_|SP_)\w+', re.IGNORECASE)

# RELIABILITY: unlike direct_sql_pool.py's DEFAULT_STATEMENT_TIMEOUT_SECONDS
# (enforced server-side via connect_args for real customer DB connections),
# DuckDB queries — the engine behind every sample_duckdb data source AND
# every uploaded CSV/Excel file — ran with no timeout at all: a single
# expensive aggregation or accidental cross join could block the event loop
# indefinitely, with nothing to cut it off. DuckDB itself has no SQL-level
# statement_timeout, so this is enforced from the Python side instead (see
# _execute_duckdb_with_timeout): the blocking conn.execute() call runs in a
# worker thread under asyncio.wait_for, and conn.interrupt() actually
# cancels the in-flight query on timeout rather than merely giving up on
# waiting for it (DuckDB's own documented cancellation API).
DUCKDB_STATEMENT_TIMEOUT_SECONDS = int(os.getenv("DUCKDB_STATEMENT_TIMEOUT_SECONDS", "30"))
# Registering lakehouse tables reads Iceberg metadata from object storage (and
# fills the local cache on first use), which happens before the statement runs.
LAKEHOUSE_LOAD_TIMEOUT_SECONDS = int(os.getenv("LAKEHOUSE_LOAD_TIMEOUT_SECONDS", "90"))


async def _execute_duckdb_with_timeout(conn: "duckdb.DuckDBPyConnection", query: str) -> list:
    """Run conn.execute(query).fetchall() in a worker thread under a real
    async timeout, instead of blocking the event loop for the query's full
    duration. On timeout, calls conn.interrupt() to actually cancel the
    running query (DuckDB's documented cancellation API) rather than merely
    abandoning the wait — the query would otherwise keep consuming CPU/memory
    in its worker thread regardless of whether anything is still waiting on it.
    conn.description remains readable on `conn` afterward exactly as before,
    since this is still the same single-threaded-at-a-time connection object.
    """
    loop = asyncio.get_event_loop()
    try:
        return await asyncio.wait_for(
            loop.run_in_executor(None, lambda: conn.execute(query).fetchall()),
            timeout=DUCKDB_STATEMENT_TIMEOUT_SECONDS,
        )
    except asyncio.TimeoutError:
        try:
            conn.interrupt()
        except Exception:
            pass
        raise TimeoutError(f"Query exceeded the {DUCKDB_STATEMENT_TIMEOUT_SECONDS}s execution limit")


_ROUTINE_DDL_HEAD = re.compile(
    r"^\s*((CREATE|ALTER|DROP)\s+(OR\s+REPLACE\s+)?(PROCEDURE|FUNCTION|TRIGGER|VIEW)\b|(CALL|EXEC(?:UTE)?)\s+)",
    re.IGNORECASE,
)
def _write_statement_forbidden(stmt: str) -> Optional[str]:
    s = stmt.strip()
    if re.match(r"^\s*(INSERT|UPDATE|DELETE|MERGE|TRUNCATE)\b", s, re.IGNORECASE):
        return "Write mode: data-changing DML is not allowed."
    if re.search(r"\b(DROP\s+TABLE|DROP\s+DATABASE|DROP\s+SCHEMA)\b", s, re.IGNORECASE):
        return "Write mode: DROP TABLE/DATABASE/SCHEMA is not allowed."
    if re.match(r"^\s*(GRANT|REVOKE|SET)\b", s, re.IGNORECASE):
        return "Write mode: GRANT/REVOKE/SET are not allowed."
    return None


def _split_sql_statements(sql: str) -> List[str]:
    """Split on semicolons outside single-quoted strings (good enough for routine DDL batches)."""
    parts: List[str] = []
    buf: List[str] = []
    in_str = False
    for ch in sql:
        if ch == "'" and (not buf or buf[-1] != "\\"):
            in_str = not in_str
        if ch == ";" and not in_str:
            part = "".join(buf).strip()
            if part:
                parts.append(part)
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


def check_sql_routine_ddl_safety(query: str) -> Optional[str]:
    """Allow CREATE/ALTER/DROP PROCEDURE|FUNCTION|TRIGGER|VIEW and CALL/EXEC on writable DB connections."""
    stripped = (query or "").strip()
    if not stripped:
        return "Write mode: empty SQL is not allowed."
    if _SQL_DANGEROUS_PREFIX_PATTERN.search(stripped):
        return "Write mode: system extended procedures are not allowed."
    for token in ("PROGRAM", "OUTFILE", "DUMPFILE", "LOAD_FILE", "DBLINK", "XP_CMDSHELL", "COPY"):
        if re.search(rf"\b{token}\b", stripped, re.IGNORECASE):
            return f"Write mode: {token} is not allowed."
    statements = _split_sql_statements(stripped)
    if len(statements) > 12:
        return "Write mode: too many statements in one run (max 12)."
    for stmt in statements:
        forbidden = _write_statement_forbidden(stmt)
        if forbidden:
            return forbidden
        if not _ROUTINE_DDL_HEAD.match(stmt):
            return (
                "Write mode allows only CREATE/ALTER/DROP PROCEDURE, FUNCTION, TRIGGER, VIEW "
                "and CALL/EXEC(UTE) of a procedure."
            )
    return None


_QUOTED = re.compile(r"\"(?:[^\"]|\"\")*\"|'(?:[^']|'')*'")
# Text where quotes may not mean what they seem (escapes, comments, dollar quoting): it is checked whole.
_UNSURE_QUOTING = re.compile(r"\\|--|/\*|#|`|\$\w*\$")


def _outside_literals(query: str) -> str:
    """The query without the words inside its text values, so a label like 'Restructure, then call the client' isn't
    read as a command. The whole query when its quoting could be read two ways."""
    if _UNSURE_QUOTING.search(query):
        return query
    out = _QUOTED.sub(lambda m: "''" if m.group().startswith("'") else m.group(), query)
    return query if out.count("'") % 2 else out


def check_sql_read_only_safety(query: str, dialect: Optional[str] = None) -> Optional[str]:
    """Return an error message if `query` is not a single read-only SELECT.

    AST allowlist (SELECT / WITH / UNION / EXPLAIN SELECT) is the primary
    gate. The keyword blocklist remains defense-in-depth for functions and
    COPY/PROGRAM patterns that can still parse as a SELECT.
    """
    stripped = (query or "").strip()
    if not stripped:
        return "Read-only mode: empty SQL is not allowed."
    if reaches_outside(stripped):
        return "Read-only mode: queries can only use this data source's own tables."

    try:
        ast_error = _assert_read_only_select_ast(stripped, dialect=dialect)
        checked = _outside_literals(stripped)  # only when it parsed as one SELECT
    except Exception:
        ast_error = None
        checked = stripped
    if ast_error:
        return ast_error

    if _SQL_DANGEROUS_PATTERN.search(checked) or _SQL_DANGEROUS_PREFIX_PATTERN.search(checked):
        return "Read-only mode: DDL/DML and system operations are not allowed. Only SELECT queries are permitted."
    return None


def _assert_read_only_select_ast(query: str, dialect: Optional[str] = None) -> Optional[str]:
    try:
        import sqlglot
        from sqlglot import exp
    except Exception:
        return None

    dialect_name = None
    if dialect:
        dialect_name = DB_TYPE_TO_SQLGLOT_DIALECT.get(str(dialect).strip().lower()) or str(dialect).strip().lower()

    try:
        statements = [stmt for stmt in sqlglot.parse(query, read=dialect_name) if stmt is not None]
    except Exception:
        return None

    if not statements:
        return None
    if len(statements) != 1:
        return "Read-only mode: only a single SELECT statement is allowed."

    root = statements[0]
    command_cls = getattr(exp, "Command", None)
    if command_cls is not None and isinstance(root, command_cls):
        cmd = str(root.this or "").strip().upper()
        inner = root.args.get("expression") if hasattr(root, "args") else None
        inner_sql = getattr(inner, "this", None) if inner is not None else None
        if cmd == "EXPLAIN" and isinstance(inner_sql, str) and inner_sql.strip():
            return _assert_read_only_select_ast(inner_sql, dialect=dialect)
        return "Read-only mode: only SELECT queries are permitted."

    allowed = [exp.Select, exp.Union, exp.Except, exp.Intersect, exp.With]
    explain_cls = getattr(exp, "Explain", None)
    if isinstance(explain_cls, type):
        allowed.append(explain_cls)
    if not isinstance(root, tuple(allowed)):
        return "Read-only mode: only SELECT queries are permitted."

    forbidden = []
    for name in (
        "Insert", "Update", "Delete", "Create", "Drop", "Alter", "AlterTable",
        "Merge", "Copy", "Grant", "Set",
    ):
        cls = getattr(exp, name, None)
        if isinstance(cls, type):
            forbidden.append(cls)
    for node in root.walk():
        node_obj = node[0] if isinstance(node, tuple) else node
        if isinstance(node_obj, tuple(forbidden)) and node_obj is not root:
            return "Read-only mode: DDL/DML and system operations are not allowed. Only SELECT queries are permitted."
    return None


# db_type (as stored on a DataSource / returned by _data_source_db_type) -> sqlglot dialect name.
DB_TYPE_TO_SQLGLOT_DIALECT: Dict[str, str] = {
    "postgresql": "postgres", "postgres": "postgres", "pg": "postgres",
    "redshift": "redshift", "mysql": "mysql", "mariadb": "mysql",
    "bigquery": "bigquery", "snowflake": "snowflake", "duckdb": "duckdb",
    "sqlite": "sqlite", "clickhouse": "clickhouse",
    "mssql": "tsql", "sqlserver": "tsql", "tsql": "tsql",
    "oracle": "oracle", "databricks": "databricks", "trino": "trino", "athena": "trino",
}

# Hard ceiling applied to every query that reaches an execution engine, regardless of
# caller. Individual callers (NL2SQL, the query-editor UI) apply their own, usually
# tighter, defaults upstream -- this is the backstop for the ones that don't (a
# hand-typed `SELECT *` in the SQL editor) and for anyone whose own LIMIT is larger
# than is reasonable to materialize in one response.
HARD_ROW_LIMIT_CAP = 10_000
# The ceiling for jobs that must read whole tables (model training, batch scoring, segments). They ask
# for it by name with ``max_rows``; every other caller keeps the cap above.
BULK_ROW_LIMIT_CAP = 1_000_000


def own_row_limit(query: str, db_type: str) -> Optional[int]:
    """The LIMIT the query itself asks for (None when it has none or can't be read)."""
    dialect = DB_TYPE_TO_SQLGLOT_DIALECT.get(str(db_type or "").strip().lower())
    try:
        import sqlglot

        parsed = sqlglot.parse_one(query, read=dialect) if dialect else sqlglot.parse_one(query)
        limit = parsed.args.get("limit") if hasattr(parsed, "args") else None
        return int(limit.expression.this) if limit is not None else None
    except Exception:
        return None


def mark_row_cap(result: Any, asked: Optional[int], cap: int) -> None:
    """Say on the result when the row cap cut it, so every screen can show "first N rows" instead of a silent cut."""
    if not isinstance(result, dict) or (asked is not None and asked <= cap):
        return
    rows = result.get("row_count")
    if not isinstance(rows, int):
        rows = len(result.get("data") or [])
    if rows >= cap:
        result["row_cap"] = cap


def cap_query_row_limit(query: str, db_type: str, cap: int = HARD_ROW_LIMIT_CAP) -> str:
    """Clamp `query`'s result set to at most `cap` rows, dialect-aware.

    SECURITY/RELIABILITY: execute_query used to hand every engine (DirectSQLEngine,
    DuckDBEngine, the ClickHouse HTTP path) a query with no enforced upper bound on
    rows returned -- a hand-typed `SELECT * FROM big_table` in the SQL editor, or any
    caller that forgot its own LIMIT, would fetch the entire result set into process
    memory. This also fixes the SQL Server-specific half of the same problem: T-SQL
    has no LIMIT clause at all, and the engine's own cleanup step used to just delete
    a trailing `LIMIT N` rather than converting it, silently turning a bounded query
    unbounded. Building this on sqlglot (already relied on elsewhere in this codebase
    for exactly this class of dialect-correctness problem) means a query's own,
    tighter LIMIT/TOP is preserved as-is; only a missing or too-large one is replaced.
    Non-SQL query text (PromQL, etc.) fails to parse and is returned unchanged --
    this is a safety net, not a query-language validator.
    """
    dialect = DB_TYPE_TO_SQLGLOT_DIALECT.get(str(db_type or "").strip().lower())
    try:
        import sqlglot
        from sqlglot import exp

        parsed = sqlglot.parse_one(query, read=dialect) if dialect else sqlglot.parse_one(query)
        if not isinstance(parsed, (exp.Select, exp.Union, exp.With)):
            return query
        existing = parsed.args.get("limit") if hasattr(parsed, "args") else None
        existing_n = None
        if existing is not None:
            try:
                existing_n = int(existing.expression.this)
            except Exception:
                existing_n = None
        # T-SQL has no LIMIT clause at all -- always re-emit through sqlglot so an
        # existing LIMIT becomes TOP, not just the over-cap case. Every other
        # dialect supports LIMIT natively, so only rewrite when the cap actually
        # needs enforcing (minimizes incidental re-serialization of untouched SQL).
        needs_rewrite = dialect == "tsql" or existing_n is None or existing_n > cap
        if not needs_rewrite:
            return query
        if existing_n is None or existing_n > cap:
            parsed = parsed.limit(cap, copy=False)
        return parsed.sql(dialect=dialect) if dialect else parsed.sql()
    except Exception:
        logger.debug("cap_query_row_limit: could not parse/cap query; leaving unchanged", exc_info=True)
        return query


def quote_known_table_refs_for_sql(
    query: str,
    schema_info: Any,
    schema_aliases: Optional[Iterable[str]] = None,
) -> str:
    """Quote known table refs in user SQL for mixed-case database tables.

    PostgreSQL folds unquoted identifiers to lower case. If schema introspection
    found a table named Account, raw SQL like ``FROM public.Account`` must be
    sent as ``FROM "public"."Account"``. This only rewrites identifiers directly
    following FROM/JOIN/UPDATE/INTO, leaving columns and string literals alone.
    """
    schema = _schema_dict(schema_info)
    if not query or not schema:
        return query
    tables = schema.get("tables") or []
    if not isinstance(tables, list):
        return query

    aliases = {
        str(alias).strip()
        for alias in (schema_aliases or [])
        if str(alias or "").strip() and re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", str(alias).strip())
    }
    refs: List[tuple[str, str]] = []
    for table in tables:
        if not isinstance(table, dict):
            continue
        name = str(table.get("name") or "").strip()
        schema_name = str(table.get("schema") or schema.get("schema") or "public").strip()
        if not name or not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", name):
            continue
        refs.append((name, _quote_table_ref(name)))
        refs.append((_quote_ident_part(name), _quote_table_ref(name)))
        if schema_name and re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", schema_name):
            for raw_ref in _table_ref_variants(schema_name, name):
                refs.append((raw_ref, _quote_table_ref(f"{schema_name}.{name}")))
            for alias in aliases:
                if alias.lower() != schema_name.lower():
                    for raw_ref in _table_ref_variants(alias, name):
                        refs.append((raw_ref, _quote_table_ref(f"{schema_name}.{name}")))

    normalized = query
    for raw_ref, quoted_ref in sorted(refs, key=lambda item: len(item[0]), reverse=True):
        pattern = re.compile(
            rf'(?i)\b(FROM|JOIN|UPDATE|INTO)\s+({re.escape(raw_ref)})(?=\s|;|$)',
        )
        normalized = pattern.sub(lambda m: f"{m.group(1)} {quoted_ref}", normalized)
    return normalized


_DUCKDB_TABLE_REF_RE = re.compile(
    r'\b(FROM|JOIN)\s+((?:"[^"]+"|`[^`]+`|[A-Za-z_][\w$-]*)(?:\s*\.\s*(?:"[^"]+"|`[^`]+`|[A-Za-z_][\w$-]*))?)',
    re.IGNORECASE,
)


# Functions whose own syntax uses FROM: EXTRACT(YEAR FROM d), SUBSTRING(s FROM 2), TRIM(BOTH ' ' FROM s).
_FROM_FUNCTIONS = {"extract", "substring", "substr", "trim", "overlay", "position", "date_part"}


def _not_a_table_from(query: str, match: "re.Match[str]") -> bool:
    """A FROM/JOIN that does not name a table: inside EXTRACT(… FROM …) and the like, or followed by a call
    (a table function such as read_csv(…) or CAST(…)) that must be left as written."""
    if query[match.end():].lstrip().startswith("("):
        return True
    if match.group(1).upper() != "FROM":
        return False
    depth, i = 0, match.start() - 1
    while i >= 0:  # the innermost bracket still open where this FROM is
        ch = query[i]
        if ch == ")":
            depth += 1
        elif ch == "(":
            if depth == 0:
                word = re.search(r"([A-Za-z_]\w*)\s*$", query[:i])
                return bool(word and word.group(1).lower() in _FROM_FUNCTIONS)
            depth -= 1
        i -= 1
    return False


def _normalize_duckdb_table_ref(ref: str) -> str:
    parts = []
    for part in re.split(r"\s*\.\s*", str(ref or "").strip()):
        clean = part.strip().strip('"').strip("`").strip()
        if clean:
            parts.append(clean)
    return ".".join(parts).lower()


def file_table_aliases(data_source: Dict[str, Any]) -> Dict[str, str]:
    """Physical DuckDB table -> the table name policies are written against, for uploads.

    A multi-sheet upload runs as ``sheet_0_customers`` while row and column
    policies name ``customers``; the AI is shown the physical names, so SQL can
    use either. Without this map a policy keyed on one never sees the other.
    """
    if str(data_source.get("type") or "").lower() != "file":
        return {}
    mapping = (data_source.get("schema") or {}).get("duckdb_tables") or {}
    if not isinstance(mapping, dict):
        return {}
    return {
        str(physical).strip(): str(logical).strip()
        for logical, physical in mapping.items()
        if logical and physical and str(logical).strip().lower() != str(physical).strip().lower()
    }


_SQL_ALIAS_RE = re.compile(
    r'(?:\bAS\s+|\)\s*(?:AS\s+)?|\b(?:FROM|JOIN)\s+(?:"[^"]+"|`[^`]+`|[A-Za-z_][\w$-]*)(?:\s*\.\s*(?:"[^"]+"|`[^`]+`|[A-Za-z_][\w$-]*))?\s+(?:AS\s+)?)'
    r'("[^"]+"|`[^`]+`|[A-Za-z_]\w*)',
    re.IGNORECASE,
)
# Words that can follow a table ref or a closing paren without being an alias.
_NOT_ALIAS = {
    "where", "join", "inner", "left", "right", "full", "outer", "cross", "natural", "on",
    "using", "group", "order", "having", "limit", "offset", "union", "intersect", "except",
    "window", "qualify", "as", "and", "or", "not", "is", "in", "between", "like", "then",
    "when", "else", "end", "over", "filter", "within", "asc", "desc", "nulls", "fetch",
    "sample", "tablesample", "pivot", "unpivot", "lateral", "positional", "asof", "anti",
    "semi", "select", "from", "returning", "for", "values", "with",
}


def _sql_aliases(query: str) -> set:
    """Lower-cased table/subquery aliases declared in ``query`` (string literals ignored)."""
    aliases = set()
    for i, part in enumerate(re.split(r"('(?:[^']|'')*')", query or "")):
        if i % 2:
            continue
        for match in _SQL_ALIAS_RE.finditer(part):
            name = match.group(1).strip('"`').lower()
            if name and name not in _NOT_ALIAS:
                aliases.add(name)
    return aliases


def rewrite_file_duckdb_table_refs(query: str, data_source: Dict[str, Any]) -> Tuple[str, Optional[str], List[str]]:
    """Normalize file-upload SQL table refs to the DuckDB execution surface.

    Single-table uploads execute as ``data``. Multi-sheet uploads expose physical
    ``sheet_*`` tables, with ``schema.duckdb_tables`` mapping friendly/logical
    names to those physical names. This function handles quoted schema-qualified
    refs such as ``FROM "data"."fact_marketing_campaign"``.
    """
    if not query or not isinstance(query, str):
        return query, None, []

    ds_schema = data_source.get("schema") or {}
    duckdb_tables_map = ds_schema.get("duckdb_tables") or {}
    logical_to_duckdb: Dict[str, str] = {
        str(k).strip().lower(): str(v).strip()
        for k, v in duckdb_tables_map.items()
        if k and v
    } if isinstance(duckdb_tables_map, dict) else {}
    direct_duckdb_names = {
        str(v).strip().lower()
        for v in duckdb_tables_map.values()
        if v
    } if isinstance(duckdb_tables_map, dict) else set()

    for table in ds_schema.get("tables") or []:
        if not isinstance(table, dict):
            continue
        name = str(table.get("name") or "").strip()
        logical_name = str(table.get("logical_name") or "").strip()
        if name:
            direct_duckdb_names.add(name.lower())
            logical_to_duckdb.setdefault(name.lower(), name)
        if name and logical_name and logical_name.lower() != name.lower():
            logical_to_duckdb[logical_name.lower()] = name

    storage_format = ""
    if isinstance(ds_schema, dict):
        storage_format = str(((ds_schema.get("storage") or {}).get("format") or "")).lower()
    if storage_format == "parquet" and isinstance(duckdb_tables_map, dict) and duckdb_tables_map:
        primary_physical = str(ds_schema.get("table_name") or "")
        logical_to_duckdb = {
            str(logical).strip().lower(): "data"
            for logical, physical in duckdb_tables_map.items()
            if str(physical) == primary_physical
        }
        direct_duckdb_names = {"data"}
        unavailable_logical_tables = {
            str(logical).strip().lower()
            for logical, physical in duckdb_tables_map.items()
            if str(physical) != primary_physical
        }
    else:
        unavailable_logical_tables = set()

    replacements: List[Tuple[int, int, str]] = []
    translated_refs: List[str] = []
    fallback_refs: List[str] = []
    unavailable_found: List[str] = []
    # Table name as written -> the table it runs as, for column qualifiers (loans.amount).
    redirected: Dict[str, str] = {}

    for match in _DUCKDB_TABLE_REF_RE.finditer(query):
        if _not_a_table_from(query, match):
            continue
        keyword = match.group(1).upper()
        raw_ref = match.group(2)
        clean_ref = _normalize_duckdb_table_ref(raw_ref)
        if not clean_ref:
            continue
        bare_name = clean_ref.split(".")[-1]

        is_single_valid = (
            "." not in clean_ref
            and (clean_ref in ("data", "_aiser_inline_df") or clean_ref.startswith("file_"))
        )
        if is_single_valid:
            continue
        if bare_name in unavailable_logical_tables:
            unavailable_found.append(bare_name)
            continue
        if bare_name in logical_to_duckdb:
            target = logical_to_duckdb[bare_name]
            replacements.append((match.start(), match.end(), f'{keyword} "{target}"'))
            translated_refs.append(raw_ref)
        elif bare_name in direct_duckdb_names:
            target = bare_name
            replacements.append((match.start(), match.end(), f'{keyword} "{bare_name}"'))
            translated_refs.append(raw_ref)
        else:
            target = "data"
            replacements.append((match.start(), match.end(), f'{keyword} "data"'))
            fallback_refs.append(raw_ref)
        if bare_name != target.lower():
            redirected[bare_name] = target

    if unavailable_found:
        unavailable = sorted(set(unavailable_found))
        primary = next(iter(logical_to_duckdb.keys()), "data")
        return query, (
            "Related table(s) "
            f"{', '.join(unavailable)} are present in the schema/model but not in the stored "
            f"compressed Parquet payload. Only {primary} is available at query time. "
            "Re-upload or refresh the original multi-sheet workbook so relationship joins can run."
        ), []

    if not replacements:
        return query, None, []

    rewritten = query
    for start, end, replacement in reversed(replacements):
        rewritten = rewritten[:start] + replacement + rewritten[end:]

    # Columns qualified by the name as written follow the table: SELECT SUM(loans.amount)
    # FROM loans (how semantic metrics and people write it) runs as "data".amount FROM "data".
    # Not when that name is also an alias in the query: CLS writes FROM "customers" AS
    # "customers" and RLS writes FROM (SELECT ...) AS customers, and there the qualifier
    # names the alias, which still exists after the table behind it is renamed.
    for alias in _sql_aliases(rewritten):
        redirected.pop(alias, None)
    if redirected:
        parts = re.split(r"('(?:[^']|'')*')", rewritten)  # odd parts are string literals: left as typed
        for i in range(0, len(parts), 2):
            for bare, target in redirected.items():
                parts[i] = re.sub(
                    rf'(?<![\w".]){re.escape(bare)}\s*\.(?=\s*["A-Za-z_])|(?<![\w.])"{re.escape(bare)}"\s*\.(?=\s*["A-Za-z_])',
                    f'"{target}".',
                    parts[i],
                    flags=re.IGNORECASE,
                )
        rewritten = "".join(parts)

    return rewritten, None, translated_refs + fallback_refs


def rewrite_lakehouse_table_refs(query: str, data_source: Dict[str, Any]) -> str:
    """Drop the schema qualifier from refs to served lakehouse tables.

    Served tables are registered unqualified under their real names, so
    ``FROM main.orders`` or ``FROM "shop"."orders"`` must read ``orders``.
    Unlike file uploads, nothing is ever redirected to "data": a table that
    isn't served is left as written and fails loudly instead of silently
    reading the primary table's rows.
    """
    if not query or not isinstance(query, str):
        return query
    served = {
        str(t.get("name") or "").strip().lower(): str(t.get("name") or "").strip()
        for t in data_source.get("lakehouse_tables") or []
    }
    served.pop("", None)
    if not served:
        return query

    replacements: List[Tuple[int, int, str]] = []
    for match in _DUCKDB_TABLE_REF_RE.finditer(query):
        clean_ref = _normalize_duckdb_table_ref(match.group(2))
        if "." not in clean_ref:
            continue
        bare_name = clean_ref.split(".")[-1]
        if bare_name in served:
            quoted = served[bare_name].replace('"', '""')
            replacements.append((match.start(), match.end(), f'{match.group(1)} "{quoted}"'))

    rewritten = query
    for start, end, replacement in reversed(replacements):
        rewritten = rewritten[:start] + replacement + rewritten[end:]
    return rewritten


def cast_date_trunc_args_for_duckdb(query: str) -> str:
    """Wrap the date argument of ``date_trunc(...)`` in ``TRY_CAST(... AS TIMESTAMP)``.

    DuckDB's ``date_trunc`` requires a TIMESTAMP/DATE argument, but file-backed
    (CSV/Excel) data sources store date columns as VARCHAR, so queries such as
    ``date_trunc('month', disbursement_date)`` fail with
    ``Binder Error: No function matches 'date_trunc(VARCHAR, VARCHAR)'`` and the
    time-series widget gets dropped to the heuristic fallback. Casting lets the
    query run for ISO-style date strings while remaining a no-op for columns that
    are already DATE/TIMESTAMP. Only simple column identifiers are wrapped.
    """
    if not query or "date_trunc(" not in query.lower():
        return query

    def _wrap(match: "re.Match[str]") -> str:
        grain, col = match.group(1), match.group(2)
        if col.upper().strip('"') in _DATE_KEYWORDS:
            return match.group(0)
        return f"date_trunc({grain}, TRY_CAST({col} AS TIMESTAMP))"

    return _DATE_TRUNC_COL_RE.sub(_wrap, query)


def get_multi_engine_query_service() -> "MultiEngineQueryService":
    """Process-wide singleton so query caches survive across chart refreshes."""
    global _multi_engine_service
    if _multi_engine_service is None:
        _multi_engine_service = MultiEngineQueryService()
    return _multi_engine_service


# --- API data source: response cache (TTL) and limits ---
API_RESPONSE_CACHE_TTL_SEC = 60
API_MAX_ROWS_DEFAULT = 100_000
API_RESPONSE_CACHE: Dict[str, Tuple[float, pd.DataFrame]] = {}
_api_cache_lock = asyncio.Lock()


def invalidate_api_response_cache(data_source_id: Optional[str] = None) -> None:
    """Invalidate cached API response for a source, or clear all if data_source_id is None."""
    global API_RESPONSE_CACHE
    if data_source_id is None:
        API_RESPONSE_CACHE.clear()
        logger.debug("API response cache cleared (all)")
    elif data_source_id in API_RESPONSE_CACHE:
        del API_RESPONSE_CACHE[data_source_id]
        logger.debug("API response cache invalidated for %s", data_source_id)
    if data_source_id is not None:
        # The source changed or went away: its parsed file extracts are stale.
        try:
            from src.modules.data.services import file_extracts

            file_extracts.drop_for_source(data_source_id)
        except Exception:
            pass


def invalidate_query_result_cache() -> None:
    """Clear cached SQL query results after access-control or RLS changes."""
    if _multi_engine_service is not None:
        _multi_engine_service.query_cache.clear()

    try:
        from src.core.cache import cache

        if not cache:
            return
        if cache.redis_client:
            keys = cache._scan_keys("qe:*")
            if keys:
                cache.redis_client.delete(*keys)
                logger.debug("Query execution Redis cache cleared (%s keys)", len(keys))
        fallback_keys = [
            key for key in cache.fallback_cache.keys() if str(key).startswith("qe:")
        ]
        for key in fallback_keys:
            del cache.fallback_cache[key]
    except Exception as exc:
        logger.debug("Query execution cache invalidation skipped: %s", exc)


class QueryEngine(Enum):
    """Supported query engines"""

    DUCKDB = "duckdb"
    SPARK = "spark"
    DIRECT_SQL = "direct_sql"
    PANDAS = "pandas"


class QueryOptimizer:
    """Query optimization and engine selection"""

    @staticmethod
    def select_optimal_engine(
        query: str, data_size: int, complexity: str
    ) -> QueryEngine:
        """Select optimal query engine based on query characteristics"""

        # Normalize inputs to avoid TypeErrors when values are None or unexpected
        try:
            ds = int(data_size) if data_size is not None else 0
        except Exception:
            ds = 0
        comp = (complexity or "").lower()

        # Small datasets (< 1M rows) - prefer DuckDB for reliable SQL support
        # DuckDB is fast and supports full SQL so use it as the default for small/medium datasets
        if ds < 1_000_000:
            return QueryEngine.DUCKDB

        # Medium datasets (1M - 100M rows) - DuckDB handles aggregation fine;
        # Cube.js was removed from this deployment (see ARCHITECTURE.md) so
        # this bucket must not route there.
        elif ds < 100_000_000:
            return QueryEngine.DUCKDB

        # Large datasets (> 100M rows) - use Spark
        else:
            return QueryEngine.SPARK


class MultiEngineQueryService:
    """Service for executing queries across multiple engines"""

    def __init__(self):
        # Instantiate lightweight engines eagerly; delay Spark engine until needed
        self.engines = {
            QueryEngine.DUCKDB: DuckDBEngine(),
            QueryEngine.DIRECT_SQL: DirectSQLEngine(),
            QueryEngine.PANDAS: PandasEngine(),
        }

        # RELIABILITY: this was a plain dict with TTL only checked lazily on
        # read -- an expired entry was never actively evicted, just ignored
        # until the same cache key happened to come up again. Since AI-
        # generated SQL text rarely repeats verbatim, this had a high write
        # rate and effectively no eviction over a long-running process, a
        # real memory-growth risk (each entry holds a full result payload).
        # Bounded + real LRU eviction now via _query_cache_set/_get below.
        self.query_cache: "OrderedDict[str, dict]" = OrderedDict()
        self._query_cache_max_entries = 500
        self.cache_ttl = 1800  # 30 minutes — aggressive reuse for same query+source

    def _query_cache_get(self, cache_key: str) -> Optional[dict]:
        entry = self.query_cache.get(cache_key)
        if entry is None:
            return None
        self.query_cache.move_to_end(cache_key)
        return entry

    def _query_cache_set(self, cache_key: str, entry: dict) -> None:
        self.query_cache[cache_key] = entry
        self.query_cache.move_to_end(cache_key)
        while len(self.query_cache) > self._query_cache_max_entries:
            self.query_cache.popitem(last=False)

    def _is_spark_available(self) -> bool:
        """Detect whether Spark (pyspark) and a Java runtime are available.

        This is a lightweight local check to avoid attempting to start Spark
        in environments where Java or pyspark are not installed.
        """
        try:
            # Check for pyspark package
            if importlib.util.find_spec("pyspark") is None:
                logger.debug("pyspark package not found")
                return False

            # Check for Java runtime or JAVA_HOME
            if shutil.which("java") is None and not ("JAVA_HOME" in __import__("os").environ):
                logger.debug("Java runtime not found and JAVA_HOME not set")
                return False

            return True
        except Exception as e:
            logger.debug(f"Spark availability check failed: {e}")
            return False

    async def _source_has_row_security(self, data_source_id: str) -> bool:
        """Whether this source has any active grant or row-filter policy.

        Sources that never opted into row security keep working without an
        identity; sources that did are never readable without one.
        """
        if not data_source_id:
            return False
        try:
            from sqlalchemy import select

            from src.db.session import async_session
            from src.modules.data.models import (
                DataSourceAccessGrant,
                DataSourceRLSPolicy,
            )

            async with async_session() as session:
                for model in (DataSourceRLSPolicy, DataSourceAccessGrant):
                    found = await session.execute(
                        select(model.id)
                        .where(
                            model.data_source_id == data_source_id,
                            model.is_active == True,  # noqa: E712
                            model.is_deleted == False,  # noqa: E712
                        )
                        .limit(1)
                    )
                    if found.scalar_one_or_none() is not None:
                        return True
            return False
        except Exception:
            # Unable to prove the source is unsecured, so treat it as secured.
            logger.exception(
                "Row-security probe failed for source %s; assuming secured",
                data_source_id,
            )
            return True

    async def _apply_sql_rls(self, query: str, **kwargs: Any) -> Tuple[str, bool]:
        """Thin seam over the EE enforcement service, opening its own session."""
        from src.enterprise.modules.data.services.data_source_rls_enforcement_service import (
            DataSourceRLSEnforcementService,
        )
        from src.db.session import async_session

        async with async_session() as session:
            return await DataSourceRLSEnforcementService.apply_sql_rls(
                query, session=session, **kwargs
            )

    async def _apply_sql_cls(self, query: str, **kwargs: Any) -> Tuple[str, List[str]]:
        """Thin seam over the EE enforcement service, opening its own session."""
        from src.enterprise.modules.data.services.data_source_cls_enforcement_service import (
            DataSourceCLSEnforcementService,
        )
        from src.db.session import async_session

        async with async_session() as session:
            return await DataSourceCLSEnforcementService.apply_sql_cls(
                query, session=session, **kwargs
            )

    async def _check_plugin_connector_gate(
        self,
        data_source: Dict[str, Any],
        identity: QueryAccess = None,
    ) -> Optional[Dict[str, Any]]:
        """Enforce soft-disable gate (`Installed ∧ Entitled ∧ Enabled`) for plug-in connectors."""
        if not isinstance(data_source, dict):
            return None

        conn_info = (
            data_source.get("connection_info")
            or data_source.get("connection_config")
            or data_source.get("config")
            or {}
        )
        if isinstance(conn_info, str):
            try:
                conn_info = json.loads(conn_info)
            except Exception:
                conn_info = {}

        db_type = str(
            data_source.get("db_type")
            or data_source.get("type")
            or (conn_info.get("db_type") if isinstance(conn_info, dict) else None)
            or (conn_info.get("type") if isinstance(conn_info, dict) else None)
            or ""
        ).strip().lower()

        from src.modules.plugins import service as plugin_service

        org_id = (
            getattr(identity, "organization_id", None)
            or getattr(identity, "org_id", None)
            or data_source.get("organization_id")
            or data_source.get("org_id")
        )
        provided_db = data_source.get("__db_session")

        gate_err = await plugin_service.check_connector_active(
            db_type=db_type,
            identity=identity,
            db=provided_db,
            organization_id=org_id,
        )
        if gate_err:
            gate_err["data"] = []
            gate_err["columns"] = []
            gate_err["row_count"] = 0
            return gate_err

        return None

    async def _source_has_column_security(self, data_source_id: str) -> bool:
        """Whether this source has any active grant or column policy.

        Sources that never opted into column security keep working without an
        identity; sources that did are never readable without one.
        """
        if not data_source_id:
            return False
        try:
            from sqlalchemy import select

            from src.db.session import async_session
            from src.modules.data.models import (
                DataSourceAccessGrant,
                DataSourceCLSPolicy,
            )

            async with async_session() as session:
                for model in (DataSourceCLSPolicy, DataSourceAccessGrant):
                    found = await session.execute(
                        select(model.id)
                        .where(
                            model.data_source_id == data_source_id,
                            model.is_active == True,  # noqa: E712
                            model.is_deleted == False,  # noqa: E712
                        )
                        .limit(1)
                    )
                    if found.scalar_one_or_none() is not None:
                        return True
            return False
        except Exception:
            # Unable to prove the source is unsecured, so treat it as secured.
            logger.exception(
                "Column-security probe failed for source %s; assuming secured",
                data_source_id,
            )
            return True

    async def _enforce_column_security(
        self,
        query: str,
        data_source: Dict[str, Any],
        access: QueryAccess,
        dialect: Optional[str] = None,
    ) -> Tuple[str, List[str]]:
        """Return the query to run, with restricted columns masked or dropped.

        Raises RowSecurityIdentityRequired rather than returning ungoverned
        columns. CLS must run before RLS: it expands `SELECT *` against the
        base tables' schema, and RLS wraps those base tables in filtered
        subqueries that the qualifier can no longer see into.
        """
        if not is_ee_enabled() or not query:
            return query, []

        data_source_id = str(
            data_source.get("id") or data_source.get("data_source_id") or ""
        )

        if isinstance(access, SystemQuery):
            if await self._source_has_column_security(data_source_id):
                logger.warning(
                    "Unattributed read of column-secured source %s — reason: %s",
                    data_source_id,
                    access.reason,
                )
            return query, []

        if access is None:
            if await self._source_has_column_security(data_source_id):
                logger.error(
                    "Refusing to read column-secured source %s without an identity. "
                    "Pass QueryIdentity, or SystemQuery(reason=...) for a job.",
                    data_source_id,
                )
                raise RowSecurityIdentityRequired(
                    "This data source has column security configured, so the "
                    "query cannot run without knowing who is asking."
                )
            return query, []

        try:
            from src.enterprise.modules.data.services.rls_predicate_builder import resolve_dialect

            resolved = dialect or resolve_dialect(data_source)
        except Exception:
            resolved = dialect

        try:
            return await self._apply_sql_cls(
                query,
                user_id=access.user_id,
                data_source_id=data_source_id,
                organization_id=access.organization_id,
                project_id=access.project_id,
                dialect=resolved,
                table_name_aliases=file_table_aliases(data_source) or None,
            )
        except RowSecurityIdentityRequired:
            raise
        except RowSecurityDenied:
            # A deliberate deny, not a failure to compute one. Reporting it as an
            # internal error would hide a correct decision behind a bug report.
            raise
        except Exception as exc:
            # A filter we could not compute must not degrade into "no filter".
            logger.exception(
                "Column-security enforcement failed for source %s", data_source_id
            )
            raise RowSecurityIdentityRequired(
                "Column security could not be applied to this query."
            ) from exc

    async def _enforce_row_security(
        self,
        query: str,
        data_source: Dict[str, Any],
        access: QueryAccess,
        dialect: Optional[str] = None,
    ) -> Tuple[str, bool]:
        """Return the query to run, filtered for whoever is asking.

        Raises RowSecurityIdentityRequired rather than returning unfiltered rows.
        """
        if not is_ee_enabled() or not query:
            return query, False

        data_source_id = str(
            data_source.get("id") or data_source.get("data_source_id") or ""
        )

        if isinstance(access, SystemQuery):
            if await self._source_has_row_security(data_source_id):
                logger.warning(
                    "Unattributed read of secured source %s — reason: %s",
                    data_source_id,
                    access.reason,
                )
            return query, False

        if access is None:
            if await self._source_has_row_security(data_source_id):
                logger.error(
                    "Refusing to read secured source %s without an identity. "
                    "Pass QueryIdentity, or SystemQuery(reason=...) for a job.",
                    data_source_id,
                )
                raise RowSecurityIdentityRequired(
                    "This data source has row security configured, so the query "
                    "cannot run without knowing who is asking."
                )
            return query, False

        try:
            from src.enterprise.modules.data.services.rls_predicate_builder import resolve_dialect

            resolved = dialect or resolve_dialect(data_source)
        except Exception:
            resolved = dialect

        # A pipeline-managed source is read from the lakehouse, where the query
        # may reference DuckDB's "data" table while the policy is configured
        # against the source's real table name. Both names identify the same
        # rows (the loader registers a view under the real name), so the
        # predicate is registered under both rather than silently missing.
        table_name_aliases: Dict[str, str] = file_table_aliases(data_source)
        if (data_source.get("type") or "").lower() == "lakehouse_iceberg":
            real_table = (data_source.get("source_table") or "").strip()
            if real_table and real_table.lower() != "data":
                table_name_aliases["data"] = real_table

        try:
            return await self._apply_sql_rls(
                query,
                user_id=access.user_id,
                data_source_id=data_source_id,
                organization_id=access.organization_id,
                project_id=access.project_id,
                token_payload=dict(access.token_payload or {}),
                dialect=resolved,
                table_name_aliases=table_name_aliases or None,
            )
        except RowSecurityIdentityRequired:
            raise
        except RowSecurityDenied:
            # A deliberate deny, not a failure to compute one. Reporting it as an
            # internal error would hide a correct decision behind a bug report.
            raise
        except Exception as exc:
            # A filter we could not compute must not degrade into "no filter".
            logger.exception(
                "Row-security enforcement failed for source %s", data_source_id
            )
            raise RowSecurityIdentityRequired(
                "Row security could not be applied to this query."
            ) from exc

    @staticmethod
    async def _refuse_private_target(data_source: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        """An error result when a database source points at an internal or private host (SaaS)."""
        from src.shared.datasource_target import config_of_data_source, datasource_target_refusal, private_targets_allowed

        if private_targets_allowed():
            return None
        if str((data_source or {}).get("type") or "").lower() == "warehouse":
            # Recorded as duckdb, but nothing in its config is opened: the warehouse engine finds the warehouse by
            # this source's id and reads only its registered Gold (and live app) tables. Live: every warehouse
            # query was refused on hosted Aicser as a "server file".
            return None
        config, kind = config_of_data_source(data_source or {})
        reason = await datasource_target_refusal(config, kind) if kind else None
        if not reason:
            return None
        return {"success": False, "error": reason, "data": [], "columns": [], "row_count": 0}

    async def execute_query(
        self,
        query: str,
        data_source: Dict[str, Any],
        engine: Optional[QueryEngine] = None,
        optimization: bool = True,
        allow_spark: bool = True,
        cache_context: Optional[Dict[str, Any]] = None,
        identity: QueryAccess = None,
        execution_mode: str = "read",
        max_rows: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Execute a query on behalf of ``identity`` (see ``_execute_query``). A read that names a column or table
        the source doesn't have gets the closest real names in its error, and the fix that follows is kept for the
        next query on that source (query_notes). SQL a model wrote is checked against the stored values first, and
        its result carries notes when the numbers deserve a second look (query_checks)."""
        reading = str(execution_mode or "read").lower() == "read"
        user_id = getattr(identity, "user_id", None)
        if reading:
            from src.modules.data.services.query_checks import before_query, stopped

            issue = before_query(query, data_source, user_id)
            if issue and not await self._names_hidden(data_source):
                return stopped(issue)
        result = await self._execute_query(query, data_source, engine, optimization, allow_spark, cache_context,
                                           identity, execution_mode, max_rows)
        if reading:
            from src.modules.data.services.query_checks import after_checks
            from src.modules.data.services.query_notes import after_query, needs_hint

            hints = True
            if needs_hint(result) and isinstance(data_source, dict):
                try:
                    hints = not await self._source_has_column_security(str(data_source.get("id") or ""))
                except Exception:  # noqa: BLE001 - unsure means no names offered
                    hints = False
            result = after_query(query, data_source, result, user_id, hints=hints)
            notes = after_checks(query, data_source, result)
            if notes:
                result = {**result, "checks": notes}
        return result

    async def _names_hidden(self, data_source: Any) -> bool:
        """Column security on this source: what a check would name may be hidden from this person, so it says nothing."""
        try:
            return await self._source_has_column_security(str((data_source or {}).get("id") or ""))
        except Exception:  # noqa: BLE001 - unsure means hidden
            return True

    async def _execute_query(
        self,
        query: str,
        data_source: Dict[str, Any],
        engine: Optional[QueryEngine] = None,
        optimization: bool = True,
        allow_spark: bool = True,
        cache_context: Optional[Dict[str, Any]] = None,
        identity: QueryAccess = None,
        execution_mode: str = "read",
        max_rows: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Execute a query on behalf of ``identity``, with row security applied.

        ``max_rows`` is for server jobs that read whole tables: it replaces the default row cap (up to
        BULK_ROW_LIMIT_CAP) and skips the result caches, which aren't meant for results that size.

        This is the only entry point to the engines. The filter is applied here
        rather than by callers, so chat, dashboards, charts and the HTTP handlers
        cannot reach data by a route that skips it.
        """
        gate_error = await self._check_plugin_connector_gate(data_source, identity)
        if gate_error is not None:
            return gate_error

        if str(execution_mode or "read").lower() == "write":
            refused = await self._refuse_private_target(data_source)
            if refused:
                return refused
            err = check_sql_routine_ddl_safety(query)
            if err:
                return {"success": False, "error": err, "data": [], "columns": [], "row_count": 0}
            result = await self.engines[QueryEngine.DIRECT_SQL].execute(
                query,
                data_source,
                {"skip_read_only_check": True, "execution_mode": "write"},
            )
            if isinstance(result, dict):
                result.setdefault("execution_mode", "write")
            return result

        # Resolve the source FIRST. A pipeline-managed source is read from the
        # lakehouse, so row/column security must be computed against the source
        # that will actually be queried — that dict determines the SQL dialect
        # the predicates are rendered in and the table names they are matched
        # against. Enforcing against the original live-database dict and only
        # then switching engines would render predicates for the wrong dialect.
        from src.modules.data.services.query_routing import (LakehouseNotReady,
                                                             resolve_query_source)

        try:
            data_source = await resolve_query_source(data_source)
        except LakehouseNotReady as exc:
            if exc.last_run_status in ("queued", "running"):
                message = (
                    "This data source's analytics pipeline is still syncing its "
                    "first load. Try again shortly."
                )
            else:
                message = (
                    "This data source's analytics pipeline hasn't produced data "
                    "yet (last run: "
                    f"{exc.last_run_status or 'never run'}). Contact an admin to "
                    "check the pipeline."
                )
            return {
                "success": False,
                "error": message,
                "data": [],
                "columns": [],
                "row_count": 0,
            }
        # Checked on the source that will actually be queried (after lakehouse routing).
        refused = await self._refuse_private_target(data_source)
        if refused:
            return refused

        try:
            query, columns_omitted = await self._enforce_column_security(
                query, data_source, identity
            )
            query, rls_applied = await self._enforce_row_security(
                query, data_source, identity
            )
            # Embedded for one of the host app's customers: that customer's locked filters.
            locked = (getattr(identity, "token_payload", None) or {}).get("embed_locked_filters")
            if locked:
                from src.modules.embed.locked_filters import LockedFilterError, apply as apply_locked

                db_type = self._data_source_db_type(data_source)
                source_type = str(data_source.get("type") or "").lower()
                dialect = "duckdb" if source_type in ("file", "google_sheets", "sample_duckdb", "warehouse") else DB_TYPE_TO_SQLGLOT_DIALECT.get(db_type, "postgres")
                try:
                    query = apply_locked(query, data_source, locked, dialect)
                except (LockedFilterError, ValueError) as lock_exc:
                    raise RowSecurityDenied(str(lock_exc)) from lock_exc
                rls_applied = True
        except (RowSecurityIdentityRequired, RowSecurityDenied) as exc:
            return {
                "success": False,
                "error": str(exc),
                "data": [],
                "columns": [],
                "row_count": 0,
            }

        # Hard safety-net row cap -- applied unconditionally (not gated on
        # `optimization`), since it's a resource-protection backstop, not a
        # performance rewrite, and RLS/CLS-filtered queries need it just as
        # much as any other. See cap_query_row_limit's docstring.
        # Sources queried with DuckDB have no db_type; without one the cap re-wrote the SQL in
        # sqlglot's generic dialect (DuckDB lists ['a', 'b'] became ARRAY('a', 'b'), a parse error)
        cap_dialect_key = (
            "duckdb"
            if str(data_source.get("type") or "").lower() in ("file", "google_sheets", "sample_duckdb", "warehouse", "lakehouse_iceberg")
            else self._data_source_db_type(data_source)
        )
        if max_rows:
            optimization = False
        row_cap = min(int(max_rows), BULK_ROW_LIMIT_CAP) if max_rows else HARD_ROW_LIMIT_CAP
        asked_rows = own_row_limit(query, cap_dialect_key)
        query = cap_query_row_limit(query, cap_dialect_key, cap=row_cap)

        if str(data_source.get("type") or "").lower() == "warehouse":
            # Enterprise warehouse over the lakehouse's Gold tables (its own queue, limits,
            # cache and history); row security was applied above like for every engine.
            result = await self._execute_warehouse(query, data_source, identity)
        else:
            passthrough = identity is not None and passthrough_enabled(data_source)
            token = None
            if passthrough:
                # The database is told who is asking (its own row security applies too), so the
                # result is this person's: cache it for them alone.
                payload = getattr(identity, "token_payload", None) or {}
                token = DB_IDENTITY.set({"user": str(getattr(identity, "user_id", "") or ""),
                                         "email": str(payload.get("email") or "")})
                cache_context = {**(cache_context or {}), "user_scope": str(getattr(identity, "user_id", ""))}
            try:
                result = await self._execute_query_unfiltered(
                    query,
                    data_source,
                    engine=engine,
                    # A filtered (or person-specific) query is user-specific; skip the optimizer's rewrites.
                    optimization=False if (rls_applied or passthrough) else optimization,
                    allow_spark=allow_spark,
                    cache_context=cache_context,
                )
            finally:
                if token is not None:
                    DB_IDENTITY.reset(token)
        mark_row_cap(result, asked_rows, row_cap)
        if rls_applied and isinstance(result, dict):
            result["rls_applied"] = True
        if columns_omitted and isinstance(result, dict):
            result["columns_omitted"] = columns_omitted
        return result

    async def _execute_warehouse(self, query: str, data_source: Dict[str, Any], identity: QueryAccess) -> Dict[str, Any]:
        try:
            import importlib

            engine_mod = importlib.import_module("src.modules.warehouse.engine")
        except Exception:
            return {"success": False, "error": "The warehouse is part of the Enterprise edition.", "data": [], "columns": [], "row_count": 0}
        result = await engine_mod.execute(query, data_source, identity)
        result.setdefault("data", [])
        result.setdefault("columns", [])
        result.setdefault("row_count", len(result.get("data") or []))
        return result

    async def _execute_query_unfiltered(
        self,
        query: str,
        data_source: Dict[str, Any],
        engine: Optional[QueryEngine] = None,
        optimization: bool = True,
        allow_spark: bool = True,
        cache_context: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Engine selection and execution. Never call this directly — it does no
        access checking; ``execute_query`` is the guarded entry point."""
        try:
            logger.info(f"🔍 Executing query with optimization: {optimization}")
            # Org/Project scoped cache (Redis-backed if available) in addition to in-memory TTL cache
            from src.core.cache import cache

            cache_key_scoped = None
            try:
                cache_context = cache_context or {}
                scope = {
                    "org": cache_context.get("organization_id")
                    or data_source.get("organization_id")
                    or "",
                    "proj": cache_context.get("project_id")
                    or data_source.get("project_id")
                    or "",
                    "user": cache_context.get("user_scope") or "",
                }
                engine_tag = engine.value if engine else "auto"
                key_payload = json.dumps(
                    {
                        "scope": scope,
                        "cache_context": cache_context,
                        "source": data_source.get("id")
                        or data_source.get("data_source_id")
                        or "",
                        "engine": engine_tag,
                        "optimization": optimization,
                        "query": query,
                        # Which lakehouse snapshot answers the query: a new
                        # pipeline run lands new objects, so results cached
                        # against older data (or the pre-pipeline source) miss.
                        "served": [
                            [t.get("name"), t.get("lake_object_id")]
                            for t in data_source.get("lakehouse_tables") or []
                        ],
                    },
                    sort_keys=True,
                )
                import hashlib as _hash

                cache_key_scoped = f"qe:{_hash.md5(key_payload.encode()).hexdigest()}"
                scoped_cached = cache.get(cache_key_scoped) if cache else None
                if optimization and scoped_cached is not None:
                    logger.info("✅ Returning Redis-scoped cached result")
                    return {**scoped_cached, "cached": True}
            except Exception:
                cache_key_scoped = None

            # Prometheus / PromQL: not SQL — route before analysis and file-rewrite logic
            if self._data_source_db_type(data_source) == "prometheus_source":
                return await self._execute_prometheus_query_path(
                    query, data_source, cache_key_scoped, optimization
                )

            # Analyze query and data source
            query_analysis = self._analyze_query(query, data_source)

            if is_file_upload_duckdb(data_source.get("type"), data_source.get("format")):
                import re
                rewritten_query, rewrite_error, rewritten_refs = rewrite_file_duckdb_table_refs(query, data_source)
                if rewrite_error:
                    return {"success": False, "error": rewrite_error}
                if rewritten_query != query:
                    logger.info(
                        "✅ Normalized DuckDB file table refs %s:\nOriginal: %s\nRewritten: %s",
                        rewritten_refs,
                        query,
                        rewritten_query,
                    )
                    query_analysis["original_query"] = query
                    query = rewritten_query
                # Build lookup: bare_logical_name (lower) → actual DuckDB table name
                _ds_schema = data_source.get("schema") or {}
                _duckdb_tables_map = _ds_schema.get("duckdb_tables") or {}
                # Keys are logical names users/queries reference; values are actual DuckDB table names
                _logical_to_duckdb: dict = {
                    str(k).lower(): str(v) for k, v in _duckdb_tables_map.items() if k and v
                }
                # Also include direct DuckDB table names as valid (already registered)
                _direct_duckdb_names: set = set(str(v).lower() for v in _duckdb_tables_map.values() if v)
                # Accept names listed in the tables[] array as logical names too
                for _t in (_ds_schema.get("tables") or []):
                    if isinstance(_t, dict) and _t.get("name"):
                        _k = str(_t["name"]).lower()
                        if _k not in _logical_to_duckdb:
                            # No duckdb_tables mapping — assume name is used directly
                            _logical_to_duckdb[_k] = _t["name"]

                _storage_format = ""
                if isinstance(_ds_schema, dict):
                    _storage_format = str(((_ds_schema.get("storage") or {}).get("format") or "")).lower()
                if _storage_format == "parquet" and _duckdb_tables_map:
                    _primary_physical = str(_ds_schema.get("table_name") or "")
                    _logical_to_duckdb = {
                        str(logical).lower(): "data"
                        for logical, physical in _duckdb_tables_map.items()
                        if str(physical) == _primary_physical
                    }
                    _direct_duckdb_names = {"data"}
                    _unavailable_logical_tables = {
                        str(logical).lower()
                        for logical, physical in _duckdb_tables_map.items()
                        if str(physical) != _primary_physical
                    }
                else:
                    _unavailable_logical_tables = set()

                # Pattern to match: FROM "table" or FROM table or FROM "schema"."table"
                table_pattern = r'(?i)(from|join)\s+(?:"([^"]+)"|`([^`]+)`|([a-zA-Z0-9_\.]+))'
                matches = list(re.finditer(table_pattern, query))
                table_names_found = []        # unknown → rewrite to 'data'
                schema_translate_needed = []  # (full_ref, target_name, keyword) to normalise
                unavailable_tables_found = []
                for match in matches:
                    table_name = match.group(2) or match.group(3) or match.group(4)
                    keyword = match.group(1).upper()
                    if not table_name:
                        continue
                    # Strip schema prefix for lookup (e.g. "public.dim_customer" → "dim_customer")
                    bare_name = table_name.split(".")[-1] if "." in table_name else table_name

                    if table_name.lower() in ("data", "_aiser_inline_df") or table_name.lower().startswith("file_"):
                        # Already a valid DuckDB name — leave as-is
                        continue
                    elif bare_name.lower() in _unavailable_logical_tables:
                        unavailable_tables_found.append(bare_name)
                    elif bare_name.lower() in _logical_to_duckdb:
                        # Logical name → translate to actual DuckDB table name
                        target = _logical_to_duckdb[bare_name.lower()]
                        schema_translate_needed.append((table_name, target, keyword, match.start(), match.end()))
                    elif bare_name.lower() in _direct_duckdb_names:
                        # Direct DuckDB name but schema-qualified — just strip prefix
                        if "." in table_name:
                            schema_translate_needed.append((table_name, bare_name, keyword, match.start(), match.end()))
                    else:
                        # Unknown table — rewrite to 'data' for backward compat
                        table_names_found.append((table_name, keyword, match.start(), match.end()))

                if unavailable_tables_found:
                    unavailable = sorted(set(unavailable_tables_found))
                    primary = next(iter(_logical_to_duckdb.keys()), "data")
                    return {
                        "success": False,
                        "error": (
                            "Related table(s) "
                            f"{', '.join(unavailable)} are present in the schema/model but not in the stored "
                            f"compressed Parquet payload. Only {primary} is available at query time. "
                            "Re-upload or refresh the original multi-sheet workbook so relationship joins can run."
                        ),
                    }

                # Translate/normalise known table references
                if schema_translate_needed:
                    try:
                        import re as _re
                        rewritten = query
                        for full_ref, target_name, keyword, start, end in reversed(schema_translate_needed):
                            segment = query[start:end]
                            if '"' in segment:
                                pattern = rf'(?i)({keyword})\s+"{_re.escape(full_ref)}"'
                            else:
                                pattern = rf'(?i)({keyword})\s+{_re.escape(full_ref)}\b'
                            replacement = f'{keyword} "{target_name}"'
                            rewritten = _re.sub(pattern, replacement, rewritten)
                        if rewritten != query:
                            logger.info(f"✅ Translated table refs for DuckDB:\nOriginal: {query}\nRewritten: {rewritten}")
                            query_analysis['original_query'] = query
                            query = rewritten
                    except Exception as _e:
                        logger.error(f"❌ Failed to translate table refs: {_e}", exc_info=True)

                if table_names_found:
                    # Rewrite query to use 'data' table
                    logger.warning(f"🔄 File data source detected - rewriting table name(s) {[t[0] for t in table_names_found]} to 'data'")
                    try:
                        import re as _re
                        rewritten = query
                        # Replace in reverse order to preserve positions
                        for table_name, keyword, start, end in reversed(table_names_found):
                            # Match the entire FROM/JOIN clause with the table name
                            # Handle all quote styles: "table", `table`, or unquoted table
                            # More robust pattern that handles all cases
                            if '"' in query[start:end]:
                                # Double-quoted identifier
                                pattern = rf'(?i)({keyword})\s+"{_re.escape(table_name)}"'
                                replacement = f'{keyword} "data"'
                            elif '`' in query[start:end]:
                                # Backtick-quoted identifier
                                pattern = rf'(?i)({keyword})\s+`{_re.escape(table_name)}`'
                                replacement = f'{keyword} "data"'
                            else:
                                # Unquoted identifier - use word boundary
                                pattern = rf'(?i)({keyword})\s+{_re.escape(table_name)}\b'
                                replacement = f'{keyword} "data"'

                            rewritten = _re.sub(pattern, replacement, rewritten)

                        if rewritten != query:
                            logger.info(f"✅ Rewritten query for file data source:\nOriginal: {query}\nRewritten: {rewritten}")
                            query_analysis['original_query'] = query
                            query = rewritten
                            query_analysis['note'] = f"Query table name(s) {[t[0] for t in table_names_found]} rewritten to 'data' for file data source"
                        else:
                            logger.warning(f"⚠️ Query rewriting didn't change query - pattern might not match")
                    except Exception as _e:
                        logger.error(f"❌ Failed to rewrite query table name: {_e}", exc_info=True)
                        # Don't fail the query, but log the error for debugging
            elif (data_source.get("type") or "").lower() == "lakehouse_iceberg":
                rewritten_query = rewrite_lakehouse_table_refs(query, data_source)
                if rewritten_query != query:
                    logger.info("✅ Unqualified lakehouse table refs:\nOriginal: %s\nRewritten: %s", query, rewritten_query)
                    query_analysis["original_query"] = query
                    query = rewritten_query

            # NOTE: pipeline-managed database sources are routed to the lakehouse
            # by ``execute_query`` before row/column security runs, so by the time
            # this method is reached ``data_source`` is already the resolved dict.
            # Resolving here instead would hand RLS/CLS the live-database source.

            # Select engine if not specified
            if not engine:
                engine = QueryOptimizer.select_optimal_engine(
                    query, query_analysis["data_size"], query_analysis["complexity"]
                )
            
            _ds_type = (data_source.get("type") or "").lower()
            _ds_db_type = (data_source.get("db_type") or "").lower()
            _is_duckdb_source = uses_duckdb_for_execution(_ds_type, _ds_db_type)
            _is_api_source = is_single_table_source(_ds_type) and _ds_type not in ("file", "csv", "excel", "parquet")

            # Route file/DuckDB/sample_duckdb sources to DuckDB engine (not Direct SQL)
            if _is_duckdb_source:
                if engine == QueryEngine.DIRECT_SQL:
                    logger.info("DuckDB-backed source (%s) detected; switching from Direct SQL to DuckDB engine", _ds_type)
                    engine = QueryEngine.DUCKDB

            # Route API sources to Pandas: API data is fetched via HTTP, not in a DuckDB catalog
            elif _is_api_source:
                if engine in (QueryEngine.DIRECT_SQL, QueryEngine.DUCKDB):
                    logger.info("API data source detected; using Pandas engine (fetch from API then run SQL)")
                    engine = QueryEngine.PANDAS

            # Remote database/warehouse: prefer Direct SQL over DuckDB
            elif engine == QueryEngine.DUCKDB and not _is_duckdb_source:
                logger.info("DuckDB selected but data source is a remote database; switching to Direct SQL engine for safety")
                engine = QueryEngine.DIRECT_SQL

            # Plan gate: auto (or explicit) Spark must not run when the org is not entitled
            if engine == QueryEngine.SPARK and not allow_spark:
                logger.info(
                    "Spark engine was selected but is not allowed for this caller; downgrading to a non-Spark engine"
                )
                if _is_duckdb_source:
                    engine = QueryEngine.DUCKDB
                elif _is_api_source:
                    engine = QueryEngine.PANDAS
                else:
                    engine = QueryEngine.DIRECT_SQL

            # remember selected engine value for error handling (set early so except block can use it)
            selected_engine_value = engine.value if engine else "unknown"
            logger.info(f"🎯 Selected engine: {selected_engine_value}")

            # Check cache first
            cache_key = self._generate_cache_key(
                query,
                data_source,
                engine,
                cache_context=cache_context,
            )
            cached_result = self._query_cache_get(cache_key) if optimization else None
            if cached_result is not None:
                try:
                    ts = cached_result.get("timestamp")
                    if ts is not None and isinstance(ts, (int, float)):
                        if datetime.now().timestamp() - ts < self.cache_ttl:
                            logger.info("✅ Returning cached result")
                            return {
                                "success": True,
                                "data": cached_result.get("data"),
                                "engine": engine.value,
                                "cached": True,
                                "execution_time": 0.001,
                            }
                except Exception:
                    # Ignore cache errors and continue
                    logger.warning("Cache entry invalid or expired; ignoring cached result")

            # Ensure Spark engine is instantiated lazily to avoid import/startup costs
            if engine == QueryEngine.SPARK:
                # Check availability before instantiating
                if not self._is_spark_available():
                    msg = (
                        "Spark engine requested but Spark (pyspark/Java) is not available in this environment. "
                        "Configure Spark cluster or set JAVA_HOME and install pyspark."
                    )
                    logger.error(msg)
                    return {"success": False, "error": msg, "engine": "spark"}
                if QueryEngine.SPARK not in self.engines:
                    self.engines[QueryEngine.SPARK] = SparkEngine()

            # Execute query
            start_time = datetime.now()
            result = await self.engines[engine].execute(query, data_source, query_analysis)
            execution_time = (datetime.now() - start_time).total_seconds()

            # Cache result if optimization is enabled
            if optimization and result["success"]:
                self._query_cache_set(cache_key, {
                    "data": result["data"],
                    "timestamp": datetime.now().timestamp(),
                })
                # Persist to Redis-scoped cache with TTL
                try:
                    if cache_key_scoped and cache:
                        cache.set(cache_key_scoped, result, ttl=self.cache_ttl)
                except Exception:
                    pass

            result.update(
                {
                    "engine": engine.value,
                    "execution_time": execution_time,
                    "query_analysis": query_analysis,
                }
            )

            logger.info(
                f"✅ Query executed successfully in {execution_time:.2f}s using {engine.value}"
            )
            return result

        except Exception as e:
            logger.error(f"❌ Multi-engine query execution failed: {str(e)}")
            return {
                "success": False,
                "error": str(e),
                "engine": selected_engine_value if 'selected_engine_value' in locals() else (engine.value if engine else "unknown"),
            }

    async def execute_parallel_queries(
        self,
        queries: List[Dict[str, Any]],
        data_source: Dict[str, Any],
        identity: QueryAccess = None,
    ) -> List[Dict[str, Any]]:
        """Execute multiple queries in parallel across different engines"""
        try:
            logger.info(f"🚀 Executing {len(queries)} queries in parallel")

            # Create tasks for parallel execution
            tasks = []
            for query_info in queries:
                query = query_info["query"]
                engine = QueryEngine(query_info.get("engine", "auto"))

                task = self.execute_query(query, data_source, engine, identity=identity)
                tasks.append(task)

            # Execute all queries in parallel
            results = await asyncio.gather(*tasks, return_exceptions=True)

            # Process results
            processed_results = []
            for i, result in enumerate(results):
                if isinstance(result, Exception):
                    processed_results.append(
                        {"success": False, "error": str(result), "query_index": i}
                    )
                else:
                    result["query_index"] = i
                    processed_results.append(result)

            logger.info(
                f"✅ Parallel query execution completed: {len(processed_results)} results"
            )
            return processed_results

        except Exception as e:
            logger.error(f"❌ Parallel query execution failed: {str(e)}")
            return [{"success": False, "error": str(e)} for _ in queries]

    async def execute_batch(
        self,
        sqls: List[str],
        data_source: Dict[str, Any],
        engine: Optional[QueryEngine] = None,
        optimization: bool = True,
        identity: QueryAccess = None,
    ) -> List[Dict[str, Any]]:
        """
        Execute multiple SQL statements sequentially.
        Used by multi_query_execution_node and mode_query_planner flows.
        Returns list of result dicts (same shape as execute_query).
        """
        results: List[Dict[str, Any]] = []
        for i, sql in enumerate(sqls):
            if not sql or not str(sql).strip():
                results.append({"success": False, "error": "empty_sql", "query_index": i})
                continue
            try:
                r = await self.execute_query(
                    query=str(sql),
                    data_source=data_source,
                    engine=engine,
                    optimization=optimization,
                    identity=identity,
                )
                r["query_index"] = i
                results.append(r)
            except Exception as e:
                logger.warning(f"execute_batch query {i} failed: {e}")
                results.append({"success": False, "error": str(e), "query_index": i})
        return results

    def _analyze_query(self, query: str, data_source: Dict[str, Any]) -> Dict[str, Any]:
        """Analyze query characteristics for optimization"""
        query_lower = query.lower()

        analysis = {
            "data_size": data_source.get("row_count", 0),
            "complexity": "simple",
            "has_joins": "join" in query_lower,
            "has_aggregations": any(
                op in query_lower
                for op in ["sum", "count", "avg", "max", "min", "group by"]
            ),
            "has_subqueries": "select" in query_lower
            and query_lower.count("select") > 1,
            "has_window_functions": any(
                func in query_lower
                for func in ["row_number", "rank", "dense_rank", "over"]
            ),
            "estimated_complexity": "simple",
        }

        # Calculate complexity score
        complexity_score = 0
        if analysis["has_joins"]:
            complexity_score += 2
        if analysis["has_aggregations"]:
            complexity_score += 1
        if analysis["has_subqueries"]:
            complexity_score += 3
        if analysis["has_window_functions"]:
            complexity_score += 2

        if complexity_score >= 5:
            analysis["complexity"] = "complex"
            analysis["estimated_complexity"] = "complex"
        elif complexity_score >= 2:
            analysis["complexity"] = "medium"
            analysis["estimated_complexity"] = "medium"

        return analysis

    @staticmethod
    def _data_source_db_type(data_source: Dict[str, Any]) -> str:
        cc = data_source.get("connection_config") or data_source.get("config") or {}
        if isinstance(cc, str):
            try:
                cc = json.loads(cc)
            except Exception:
                cc = {}
        if not isinstance(cc, dict):
            cc = {}
        return (
            data_source.get("db_type")
            or data_source.get("format")
            or cc.get("type")
            or ""
        ).lower()

    async def _execute_prometheus_query_path(
        self,
        query: str,
        data_source: Dict[str, Any],
        cache_key_scoped: Optional[str],
        optimization: bool,
    ) -> Dict[str, Any]:
        """Run PromQL via Prometheus HTTP API; tabular result for charts/SQL consumers."""
        from src.core.cache import cache
        from src.enterprise.modules.data.services.enterprise_connectors_service import (
            ConnectionConfig,
            ConnectorType,
            EnterpriseConnectorsService,
        )

        q = (query or "").strip()
        if not q:
            return {"success": False, "error": "Empty PromQL query", "engine": "prometheus"}

        cc = data_source.get("connection_config") or data_source.get("config") or {}
        if isinstance(cc, str):
            try:
                cc = json.loads(cc)
            except Exception:
                cc = {}
        meta = dict(cc) if isinstance(cc, dict) else {}
        url = (meta.get("prometheus_url") or meta.get("prometheusUrl") or "").strip()
        if not url:
            return {
                "success": False,
                "error": "Prometheus data source is missing prometheus_url in connection config",
                "engine": "prometheus",
            }
        merged = {**meta, "prometheus_url": url.rstrip("/")}
        config = ConnectionConfig(
            connector_type=ConnectorType.PROMETHEUS_SOURCE,
            name=data_source.get("name") or "prometheus",
            host=str(meta.get("host") or ""),
            port=meta.get("port"),
            metadata=merged,
        )
        svc = EnterpriseConnectorsService()
        start_time = datetime.now()
        pr = await svc._execute_prometheus_query(config, q)
        execution_time = (datetime.now() - start_time).total_seconds()
        if not pr.get("success"):
            return {
                "success": False,
                "error": pr.get("error") or "Prometheus query failed",
                "engine": "prometheus",
                "execution_time": execution_time,
            }
        result = {
            "success": True,
            "data": pr.get("data") or [],
            "columns": pr.get("columns") or [],
            "row_count": pr.get("row_count", len(pr.get("data") or [])),
            "engine": "prometheus",
            "execution_time": execution_time,
            "query_analysis": {"complexity": "promql", "data_size": len(pr.get("data") or [])},
        }
        if optimization and cache_key_scoped and cache:
            try:
                cache.set(cache_key_scoped, result, ttl=self.cache_ttl)
            except Exception:
                pass
        return result

    def _generate_cache_key(
        self,
        query: str,
        data_source: Dict[str, Any],
        engine: QueryEngine,
        cache_context: Optional[Dict[str, Any]] = None,
    ) -> str:
        """Generate cache key for query result"""
        import hashlib

        key_payload = json.dumps(
            {
                "query": query,
                "source": data_source.get("id", ""),
                "engine": engine.value,
                "cache_context": cache_context or {},
            },
            sort_keys=True,
            default=str,
        )
        return hashlib.md5(key_payload.encode()).hexdigest()


class BaseQueryEngine:
    """Base class for query engines"""

    async def execute(
        self, query: str, data_source: Dict[str, Any], analysis: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Execute query - to be implemented by subclasses"""
        raise NotImplementedError


class DuckDBEngine(BaseQueryEngine):
    """DuckDB engine for fast analytical queries"""

    def __init__(self):
        self.connection = None

    async def execute(
        self, query: str, data_source: Dict[str, Any], analysis: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Execute query using DuckDB"""
        import re  # bind at method entry so read-only check and DATE_TRUNC/sub use it
        google_sheets_temp_path: Optional[str] = None
        try:
            logger.info("🦆 Executing query with DuckDB")
            logger.info(f"🦆 Query: {query[:300]}...")

            # Create DuckDB connection (in-memory for file/sample_duckdb path, or attach sample DB)
            conn = None
            if data_source.get("type") == "sample_duckdb":
                from src.shared.sample_data.generate_duckdb import resolve_sample_duckdb_path
                sample_path = resolve_sample_duckdb_path()
                if sample_path:
                    conn = duckdb_connect(sample_path, read_only=True)
                    logger.info("🦆 Connected to sample DuckDB at %s", sample_path)
                    # Set search_path to domain schema so unqualified table names resolve (e.g. workspaces -> saas.workspaces)
                    config = data_source.get("connection_config") or data_source.get("config") or {}
                    if isinstance(config, str):
                        try:
                            import json
                            config = json.loads(config)
                        except Exception:
                            config = {}
                    domain = (config.get("domain") or "banking").strip().lower()
                    if domain and domain.replace("_", "").isalnum():
                        try:
                            conn.execute(f'SET search_path TO "{domain}"')
                            logger.info("🦆 Set DuckDB search_path to %s", domain)
                        except Exception as sp_err:
                            logger.debug("Set search_path skipped: %s", sp_err)
                else:
                    conn = duckdb_connect()
                    logger.warning("⚠️ SAMPLE_DATA_DUCKDB_PATH not set or file missing; sample_duckdb will have no data")
            elif data_source.get("type") == "lakehouse_iceberg":
                # Shared serving database: extensions, S3 secret and HTTP
                # metadata cache persist across queries (see lakehouse_serving)
                from src.modules.pipeline.ingest.lakehouse_serving import serving_connection
                conn = serving_connection()
            else:
                conn = duckdb_connect()

            # CRITICAL: Enforce read-only mode for safety
            logger.debug("🔒 DuckDB connection created (read-only enforced via query validation)")

            # Load data into DuckDB
            google_sheets_temp_path = None
            if data_source.get("type") == "google_sheets":
                # Google Sheets: fetch CSV via public export URL and load into DuckDB. No blob storage needed.
                try:
                    config = data_source.get("connection_config") or {}
                    if isinstance(config, str):
                        try:
                            config = json.loads(config)
                        except json.JSONDecodeError:
                            config = {}
                    sheet_url = (config.get("sheet_url") or "").strip()
                    if not sheet_url:
                        raise ValueError("google_sheets requires connection_config.sheet_url")
                    id_match = re.search(r"/d/([a-zA-Z0-9_-]+)", sheet_url)
                    if not id_match:
                        raise ValueError("Invalid Google Sheet URL: could not extract spreadsheet ID")
                    sheet_id = id_match.group(1)
                    cfg_gid = config.get("gid")
                    if cfg_gid is not None and str(cfg_gid).strip() != "":
                        gid = str(cfg_gid).strip()
                    else:
                        gid_match = re.search(r"[?#&]gid=(\d+)", sheet_url, re.IGNORECASE)
                        gid = gid_match.group(1) if gid_match else "0"
                    export_url = f"https://docs.google.com/spreadsheets/d/{sheet_id}/export?format=csv&gid={gid}"

                    async def _fetch_sheet_csv() -> str:
                        async with aiohttp.ClientSession() as session:
                            async with session.get(export_url, timeout=aiohttp.ClientTimeout(total=15)) as resp:
                                if resp.status != 200:
                                    raise ValueError(f"Google Sheets export returned {resp.status}")
                                return await resp.text()

                    from src.modules.data.services.sheet_snapshot_cache import get_sheet_snapshot

                    # Shared snapshot (not a per-query temp file): never deleted after the query.
                    snapshot_path = await get_sheet_snapshot(
                        str(data_source.get("id") or ""), sheet_id, gid, _fetch_sheet_csv
                    )
                    # Load directly into DuckDB (do not use _load_file_data — that expects blob/sample_data)
                    safe_path = snapshot_path.replace("'", "''")
                    conn.execute(f"CREATE TABLE data AS SELECT * FROM read_csv_auto('{safe_path}')")
                    logger.info("✅ Loaded Google Sheet into DuckDB from CSV export")
                except Exception as e:
                    logger.warning("Failed to load Google Sheet: %s", e)
                    if google_sheets_temp_path and os.path.exists(google_sheets_temp_path):
                        try:
                            os.unlink(google_sheets_temp_path)
                        except Exception:
                            pass
                        google_sheets_temp_path = None
                    raise
            elif data_source.get("type") == "lakehouse_iceberg":
                await self._load_lakehouse_iceberg(conn, data_source, query)
            elif is_file_upload_duckdb(data_source.get("type"), data_source.get("format")):
                # MULTI-FILE SUPPORT: Detect if query references multiple files and load them all
                detected_file_ids = self._detect_file_references(query)
                logger.info(f"🔍 Detected file references in query: {detected_file_ids}")
                
                # Prepare list of files to load:
                # 1. Current data_source (always included)
                # 2. Any additional files detected in query
                primary_file_id = data_source.get('id', 'data')
                files_to_load = {primary_file_id: data_source}
                
                # If query references additional files, we'd load them here.
                # Today only the primary upload is loaded; extra file_* ids are not fetched from storage yet.
                # Load the current (primary) file — from its parsed extract when one exists.
                await self._load_file_data_cached(conn, data_source)
                
                # IMPORTANT: Create an alias for multi-file support
                # Allow queries to reference table by file_id (e.g., file_1765031881)
                if primary_file_id and primary_file_id != 'data':
                    try:
                        # Create a view with the file_id as table name (for multi-file queries)
                        conn.execute(f'CREATE OR REPLACE VIEW "{primary_file_id}" AS SELECT * FROM "data"')
                        logger.info(f"✅ Created table alias '{primary_file_id}' pointing to 'data' table")
                    except Exception as e:
                        logger.warning(f"⚠️ Could not create file_id alias: {e}")

                # Create natural table alias from filename or datasource name (e.g., orders.csv -> "orders")
                orig_name = data_source.get("original_filename") or data_source.get("name") or ""
                if orig_name:
                    try:
                        from pathlib import Path
                        stem = Path(orig_name).stem
                        clean_stem = re.sub(r"[^a-zA-Z0-9_]", "_", stem).strip("_")
                        if clean_stem and clean_stem.lower() != "data":
                            conn.execute(f'CREATE OR REPLACE VIEW "{clean_stem}" AS SELECT * FROM "data"')
                            if clean_stem.lower() != clean_stem:
                                conn.execute(f'CREATE OR REPLACE VIEW "{clean_stem.lower()}" AS SELECT * FROM "data"')
                            logger.info(f"✅ Created natural table alias '{clean_stem}' pointing to 'data'")
                    except Exception as alias_err:
                        logger.debug("Could not create natural table alias: %s", alias_err)
                
                # Verify table exists and has data
                try:
                    test_result = conn.execute("SELECT COUNT(*) as count FROM data LIMIT 1").fetchone()
                    row_count = test_result[0] if test_result else 0
                    logger.info(f"✅ Verified 'data' table exists with {row_count} rows")
                    if row_count == 0:
                        logger.warning("⚠️ 'data' table is empty - query may return no results")
                except Exception as verify_error:
                    logger.error(f"❌ Failed to verify 'data' table: {verify_error}")
                    raise Exception(f"Data table not loaded properly: {verify_error}")
            elif data_source.get("type") == "sample_duckdb":
                # Data already in attached DB; no load step. Schema is e.g. banking, education from config.domain
                pass
            elif data_source["type"] == "database":
                await self._load_database_data(conn, data_source)

            # The data is in. The shared lakehouse connection needs its files, so the check below guards it.
            if data_source.get("type") != "lakehouse_iceberg":
                lock_duckdb(conn)

            if not analysis.get("skip_read_only_check"):
                _safety_error = check_sql_read_only_safety(query)
                if _safety_error:
                    logger.error(f"❌ Blocked dangerous query operation: {query[:200]}")
                    return {"success": False, "error": _safety_error}
            
            # CRITICAL: Fix truncated date_trunc before execution (e.g. date_trunc('MONTH) missing quote + second arg)
            try:
                from src.modules.ai.utils.sql_cleaner import repair_truncated_date_trunc
                schema = (analysis.get("schema") if isinstance(analysis, dict) else None) or data_source.get("schema")
                query = repair_truncated_date_trunc(query, schema=schema)
            except Exception as _e:
                logger.debug("repair_truncated_date_trunc skipped: %s", _e)

            # CRITICAL: DuckDB uses date_trunc (lowercase) but PostgreSQL uses DATE_TRUNC
            # Convert DATE_TRUNC to date_trunc for DuckDB compatibility
            duckdb_query = query
            if 'DATE_TRUNC' in query.upper():
                # Replace DATE_TRUNC with date_trunc (DuckDB function name) - use module-level re
                duckdb_query = re.sub(r'DATE_TRUNC\s*\(', 'date_trunc(', query, flags=re.IGNORECASE)
                if duckdb_query != query:
                    logger.info(f"🔄 Converted DATE_TRUNC to date_trunc for DuckDB compatibility")

            # CRITICAL: file-backed sources store date columns as VARCHAR, so
            # date_trunc(grain, col) errors with date_trunc(VARCHAR, VARCHAR).
            # Cast the date argument so time-series widgets render instead of
            # being dropped to the heuristic fallback.
            _casted = cast_date_trunc_args_for_duckdb(duckdb_query)
            if _casted != duckdb_query:
                logger.info("🔄 Wrapped date_trunc date arg in TRY_CAST(... AS TIMESTAMP) for DuckDB")
                duckdb_query = _casted
            
            # CRITICAL: Convert ClickHouse SUBSTRING syntax to DuckDB syntax
            # ClickHouse: SUBSTRING("Email" FROM "@" + 1)
            # DuckDB: SUBSTRING("Email", POSITION('@' IN "Email") + 1)
            if 'SUBSTRING' in duckdb_query and ' FROM ' in duckdb_query:
                # Handle: SUBSTRING(col FROM pattern + offset)
                # Convert to: SUBSTRING(col, POSITION(pattern IN col) + offset)
                import re as regex
                # Pattern: SUBSTRING("col" FROM "pattern" + offset)
                substring_pattern = r'SUBSTRING\s*\(([^,]+?)\s+FROM\s+(".*?"\(.*?\))\s*\)'
                duckdb_query = regex.sub(substring_pattern, r'SUBSTRING(\1, POSITION(\2)', duckdb_query, flags=regex.IGNORECASE)
                
                # Also handle simpler cases: SUBSTRING(col FROM num)
                simple_pattern = r'SUBSTRING\s*\(([^,]+?)\s+FROM\s+(\d+)\s*\)'
                duckdb_query = regex.sub(simple_pattern, r'SUBSTRING(\1, \2)', duckdb_query, flags=regex.IGNORECASE)
                
                if duckdb_query != query:
                    logger.info(f"🔄 Converted ClickHouse SUBSTRING to DuckDB SUBSTRING syntax")
            
            # CRITICAL: DuckDB/Postgres use double quotes for identifiers and single quotes for literals.
            # AI often uses double quotes for strings like WHERE col = "value".
            # We fix this by replacing "value" with 'value' in simple WHERE clauses if it doesn't match a column name.
            try:
                # 1. Get available columns to avoid replacing actual column references
                available_cols = []
                try:
                    desc_res = conn.execute("DESCRIBE data").fetchall()
                    available_cols = [r[0].lower() for r in desc_res]
                except Exception:
                    pass

                # 2. Match double-quoted strings in common filter patterns: =, !=, <, >, <=, >=, LIKE, ILIKE.
                # Do not rewrite quoted table qualifiers in expressions like "table"."column".
                filter_pattern = r'(?i)(=|!=|<>|<|>|<=|>=|LIKE|ILIKE)\s*"([^"]+)"(?!\s*\.)'
                
                def fix_quoted_literal(match):
                    op = match.group(1)
                    val = match.group(2)
                    # If the value inside quotes is NOT a known column, it's likely a string literal
                    if val.lower() not in available_cols:
                        safe_val = val.replace("'", "''")
                        return f"{op} '{safe_val}'"
                    return match.group(0) # Keep as is (likely a column reference)

                duckdb_query = re.sub(filter_pattern, fix_quoted_literal, duckdb_query)
            except Exception as e:
                logger.debug(f"Failed to auto-fix double-quoted literals: {e}")
            
            # Execute query
            try:
                result = await _execute_duckdb_with_timeout(conn, duckdb_query)
                # Get column names from the result description
                columns = []
                if conn.description:
                    columns = [desc[0] for desc in conn.description]
                elif result and len(result) > 0:
                    # Fallback: infer columns from first row if description not available
                    first_row = result[0]
                    if isinstance(first_row, dict):
                        columns = list(first_row.keys())
                    elif isinstance(first_row, (list, tuple)):
                        # Try to get column names from query if possible (use module-level re)
                        select_match = re.search(r'select\s+(.+?)\s+from', duckdb_query, re.IGNORECASE)
                        if select_match:
                            select_clause = select_match.group(1)
                            # Parse column names from SELECT clause
                            cols = [c.strip().split(' AS ')[-1].strip().strip('"').strip("'") 
                                   for c in select_clause.split(',')]
                            columns = cols[:len(first_row)] if cols else [f'column_{i}' for i in range(len(first_row))]
                        else:
                            columns = [f'column_{i}' for i in range(len(first_row))]
            except Exception as query_error:
                logger.error(f"❌ DuckDB query execution error: {str(query_error)}")
                logger.error(f"❌ Query: {duckdb_query}")
                logger.error(f"❌ Original query: {query}")
                raise

            # Convert to list of dictionaries
            data = [dict(zip(columns, row)) for row in result]

            conn.close()
            # Clean up Google Sheets temp file if used
            if google_sheets_temp_path and os.path.exists(google_sheets_temp_path):
                try:
                    os.unlink(google_sheets_temp_path)
                except Exception as cleanup_err:
                    logger.debug("Failed to remove Google Sheets temp file: %s", cleanup_err)

            out = {
                "success": True,
                "data": data,
                "columns": columns,
                "row_count": len(data),
            }
            if data_source.get("analysis_based_on_sample_only"):
                out["analysis_based_on_sample_only"] = True
                out["analysis_based_on_sample_only_message"] = data_source.get(
                    "analysis_based_on_sample_only_message",
                    "Full file could not be loaded; analysis is based on a sample.",
                )
            return out

        except Exception as e:
            # Clean up Google Sheets temp file on error
            if google_sheets_temp_path and os.path.exists(google_sheets_temp_path):
                try:
                    os.unlink(google_sheets_temp_path)
                except Exception:
                    pass
            logger.error(f"❌ DuckDB query execution failed: {str(e)}")
            return {"success": False, "error": str(e)}

    async def _load_excel_all_sheets_into_duckdb(
        self, conn: duckdb.DuckDBPyConnection, tmp_path: str, schema: Dict[str, Any]
    ) -> None:
        """
        Load all Excel sheets into the execution DuckDB. Creates one table per sheet
        (sheet_0_Sheet1, etc.) and a view 'data' on the first sheet for backward compatibility.
        """
        import re
        import pandas as pd
        duckdb_tables = schema.get("duckdb_tables") if isinstance(schema, dict) else {}
        try:
            xl = pd.ExcelFile(tmp_path, engine="openpyxl")
            sheet_names = xl.sheet_names
        except Exception as e:
            logger.warning(f"Could not read Excel sheet names: {e}, using first sheet only")
            df = pd.read_excel(tmp_path, engine="openpyxl", sheet_name=0)
            df = df.replace({pd.NA: None, pd.NaT: None})
            conn.register("_excel_df", df)
            conn.execute("CREATE TABLE data AS SELECT * FROM _excel_df")
            return
        first_sheet_table = None
        for idx, sheet in enumerate(sheet_names):
            try:
                df = pd.read_excel(tmp_path, engine="openpyxl", sheet_name=sheet)
                df = df.replace({pd.NA: None, pd.NaT: None})
                df = df.where(pd.notnull(df), None)
                # Use name from schema if available, else same pattern as upload
                if isinstance(duckdb_tables, dict) and sheet in duckdb_tables:
                    table_name = duckdb_tables[sheet]
                else:
                    safe = re.sub(r"[^a-zA-Z0-9_]", "_", sheet.replace(" ", "_")[:50])
                    table_name = f"sheet_{idx}_{safe}"
                conn.register(f"_excel_{idx}", df)
                conn.execute(f'CREATE TABLE "{table_name}" AS SELECT * FROM _excel_{idx}')
                clean_sheet_safe = re.sub(r"[^a-zA-Z0-9_]", "_", sheet.strip())
                if clean_sheet_safe and clean_sheet_safe != table_name and clean_sheet_safe.lower() != "data":
                    try:
                        conn.execute(f'CREATE OR REPLACE VIEW "{clean_sheet_safe}" AS SELECT * FROM "{table_name}"')
                    except Exception as alias_err:
                        logger.debug("Could not create clean sheet view for '%s': %s", clean_sheet_safe, alias_err)
                if first_sheet_table is None:
                    first_sheet_table = table_name
                logger.debug(f"Loaded Excel sheet '{sheet}' as table '{table_name}'")
            except Exception as e:
                logger.warning(f"Failed to load Excel sheet '{sheet}': {e}")
        if first_sheet_table:
            conn.execute(f'CREATE OR REPLACE VIEW data AS SELECT * FROM "{first_sheet_table}"')
            logger.info(f"Created view 'data' from first sheet table '{first_sheet_table}' ({len(sheet_names)} sheets)")
        else:
            raise Exception("No Excel sheets could be loaded")

    def _detect_file_references(self, query: str) -> list:
        """
        Detect all file_* table references in a SQL query.
        Returns list of detected file IDs (e.g., ['file_1765031881', 'file_1765033843'])
        """
        import re
        # Pattern to match file_* table references (quoted or unquoted)
        # Matches: file_1234567890, "file_1234567890", `file_1234567890`
        pattern = r'(?:["\'`]?)?(file_\d+)(?:["\'`]?)'
        matches = re.findall(pattern, query, re.IGNORECASE)
        # Return unique file IDs
        return list(set(m.lower() for m in matches))
    
    async def _load_file_data_cached(
        self, conn: duckdb.DuckDBPyConnection, data_source: Dict[str, Any]
    ) -> None:
        """Load a file source from its extract (parsed once, see file_extracts), else parse the
        file and save the extract for the next query. Any extract problem falls back to parsing."""
        from src.modules.data.services import file_extracts

        path = file_extracts.extract_path(data_source) if file_extracts.enabled() else None
        if path and os.path.isfile(path):
            try:
                names = file_extracts.attach(conn, path)
                # Extracts saved before views were kept lack "data" (an Excel upload's
                # first sheet): every query needs it, so parse the upload again
                if "data" not in names:
                    raise ValueError("extract has no 'data' table")
                return
            except Exception as exc:
                logger.warning("File extract unusable, re-parsing the upload: %s", exc)
                try:
                    file_extracts.detach(conn)
                    os.remove(path)
                except Exception:
                    pass
        await self._load_file_data(conn, data_source)
        # A sample loaded because storage was unreachable is not this upload: cached, it
        # would keep serving 64 rows and no sheet tables after storage comes back.
        if path and not data_source.get("analysis_based_on_sample_only"):
            try:
                file_extracts.write(conn, path)
            except Exception as exc:
                logger.debug("File extract not saved: %s", exc)

    async def _load_file_data(
        self, conn: duckdb.DuckDBPyConnection, data_source: Dict[str, Any]
    ):
        """
        Load file data into DuckDB with multi-sheet Excel support.
        For Excel files, creates virtual tables for each sheet.
        Handles: (1) local file path (e.g. temp CSV from Google Sheets), (2) Azure Blob object_key + user_id, (3) sample_data fallback.
        """
        file_path = data_source.get("file_path")
        file_format = data_source.get("format", "csv")
        schema = data_source.get("schema", {})
        storage_format = (
            ((schema or {}).get("storage", {}) or {}).get("format")
            if isinstance(schema, dict)
            else None
        )
        blob_file_format = (storage_format or file_format or "csv").lower()

        # Fast path: a Bronze-backed source is read in place; no blob download.
        storage_uri = (data_source or {}).get("storage_uri") or ""
        if storage_uri.startswith("s3://"):
            try:
                from src.modules.pipeline.ingest.duckdb_s3 import (
                    bronze_scan_sql,
                    configure_duckdb_s3,
                )

                if configure_duckdb_s3(conn):
                    conn.execute(f"CREATE OR REPLACE TABLE data AS {bronze_scan_sql(storage_uri)}")
                    logger.info("Loaded Bronze asset in place from %s", storage_uri)
                    data_source["analysis_based_on_sample_only"] = False
                    return
            except Exception as exc:  # noqa: BLE001 - any failure falls through to the blob path
                logger.warning("Bronze in-place load failed, using blob path: %s", exc)

        # Local file path (e.g. temp file from Google Sheet CSV): load directly. No blob or user_id needed.
        if file_path and isinstance(file_path, str) and os.path.isfile(file_path):
            try:
                safe_path = file_path.replace("'", "''")
                if file_format == "csv":
                    conn.execute(f"CREATE TABLE data AS SELECT * FROM read_csv_auto('{safe_path}')")
                elif file_format == "parquet":
                    conn.execute(f"CREATE TABLE data AS SELECT * FROM read_parquet('{safe_path}')")
                elif file_format == "json":
                    conn.execute(f"CREATE TABLE data AS SELECT * FROM read_json_auto('{safe_path}')")
                elif file_format in ("xlsx", "xls"):
                    await self._load_excel_all_sheets_into_duckdb(conn, file_path, schema)
                elif file_format == "duckdb":
                    from src.modules.prep.clean_copy import load_into

                    load_into(conn, file_path)
                else:
                    conn.execute(f"CREATE TABLE data AS SELECT * FROM read_csv_auto('{safe_path}')")
                logger.info(f"✅ Loaded local file into DuckDB: {file_path[:80]}...")
                data_source["analysis_based_on_sample_only"] = False
                return
            except Exception as e:
                logger.warning(f"Failed to load local file {file_path}: {e}")

        # Excel multi-sheet: at execution we use a NEW DuckDB connection, so we must (re)load the file.
        # Schema.duckdb_tables from upload is only for table names; tables do not exist in this conn.
        # Prefer full file from object storage so SQL runs against entire dataset, not just sample
        object_key = data_source.get("file_path")
        project_id = data_source.get("project_id") or data_source.get("user_id")
        if object_key and not project_id:
            logger.warning(
                "⚠️ file_path present but project_id missing — cannot load from datasource storage. "
                "Ensure data_source has project_id. Falling back to sample_data."
            )
        if object_key and project_id:
            try:
                from src.modules.data.services.upload_datasource_storage_service import UploadDatasourceStorageService

                storage_service = UploadDatasourceStorageService()
                tmp_path = await storage_service.get_local_file_path(
                    object_key, project_id, suffix=f".{blob_file_format}"
                )
                safe_path = tmp_path.replace("'", "''")
                if blob_file_format == "csv":
                    conn.execute(f"CREATE TABLE data AS SELECT * FROM read_csv_auto('{safe_path}')")
                elif blob_file_format == "parquet":
                    conn.execute(f"CREATE TABLE data AS SELECT * FROM read_parquet('{safe_path}')")
                elif blob_file_format == "json":
                    conn.execute(f"CREATE TABLE data AS SELECT * FROM read_json_auto('{safe_path}')")
                elif blob_file_format in ("xlsx", "xls"):
                    await self._load_excel_all_sheets_into_duckdb(conn, tmp_path, schema)
                elif blob_file_format == "duckdb":
                    # A Prepare clean copy: several typed tables in one DuckDB file
                    from src.modules.prep.clean_copy import load_into

                    load_into(conn, tmp_path)
                logger.info("✅ Loaded full file from datasource storage into DuckDB")
                data_source["analysis_based_on_sample_only"] = False
                return
            except Exception as e:
                logger.error(f"❌ Failed to load full file from datasource storage, falling back to sample: {e}")

        # Fallback: use inline/sample data only when full file is unavailable
        data_source["analysis_based_on_sample_only"] = True
        data_source["analysis_based_on_sample_only_message"] = "Full file could not be loaded; analysis is based on a sample."
        inline_data = data_source.get("data") or data_source.get("sample_data")
        if not inline_data:
            try:
                def fetch_sample_from_db(source_id: str):
                    from src.db.session import get_sync_engine
                    import sqlalchemy as _sa
                    eng = get_sync_engine()
                    with eng.connect() as conn:
                        r = conn.execute(_sa.text("SELECT sample_data FROM data_sources WHERE id = :id LIMIT 1"), {"id": source_id})
                        row = r.fetchone()
                        if row:
                            return row[0]
                    return None

                sample = await asyncio.to_thread(fetch_sample_from_db, data_source.get('id'))
                if sample:
                    inline_data = sample
                    try:
                        data_source['sample_data'] = sample
                        data_source['data'] = sample
                    except Exception:
                        pass
            except Exception as e:
                logger.debug(f"Failed to fetch persisted sample_data for {data_source.get('id')}: {e}")
        if inline_data and isinstance(inline_data, (list, tuple)) and len(inline_data) > 0:
            try:
                import pandas as pd
                df = pd.DataFrame(inline_data)
                conn.register("_aiser_inline_df", df)
                conn.execute("CREATE TABLE data AS SELECT * FROM _aiser_inline_df")
                logger.info(f"✅ Loaded sample data into DuckDB (full file unavailable)")
                return
            except Exception as e:
                logger.warning(f"Failed to load sample data into DuckDB: {e}")

        raise Exception("No data available for file data source")

    async def _load_database_data(
        self, conn: duckdb.DuckDBPyConnection, data_source: Dict[str, Any]
    ):
        """Load database data into DuckDB"""
        # This would connect to the source database and load data
        # For now, we'll simulate loading data
        pass

    async def _load_lakehouse_iceberg(
        self, conn, data_source: Dict[str, Any], query: Optional[str] = None
    ) -> None:
        """Expose a pipeline-managed source's served (Silver/Gold) Iceberg tables
        under their real names, plus the primary one as "data" — the same
        convention file/sheet sources use, so single-table SQL keeps working.

        Only the tables `query` references are registered (all when it's None
        or unparseable), from a local copy when one is cached. Registering
        reads remote metadata, so it runs in a worker thread under a timeout
        rather than blocking the event loop."""
        from src.modules.pipeline.ingest.lakehouse_serving import register_served_tables

        # A routed source carries these at the top level; a Gold Lakehouse
        # DataSource record keeps them in its connection_config.
        cc = data_source.get("connection_config") or {}
        if isinstance(cc, str):
            try:
                cc = json.loads(cc)
            except (TypeError, ValueError):
                cc = {}
        storage_uri = data_source.get("storage_uri") or cc.get("storage_uri")
        if not storage_uri:
            raise ValueError("lakehouse_iceberg source is missing storage_uri")
        primary_name = data_source.get("source_table") or cc.get("source_table") or "data"

        # Every table the pipeline serves, under its real name. Older dicts
        # carry just the primary table.
        tables = (
            data_source.get("lakehouse_tables")
            or cc.get("lakehouse_tables")
            or [{"name": primary_name, "storage_uri": storage_uri}]
        )
        # "data" is the primary table -- what single-table SQL (and the RLS
        # alias in _enforce_row_security) refers to.
        primary = next(
            (t for t in tables if t.get("name") == primary_name and t.get("storage_uri") == storage_uri),
            {"name": primary_name, "storage_uri": storage_uri},
        )

        loop = asyncio.get_event_loop()
        try:
            await asyncio.wait_for(
                loop.run_in_executor(None, lambda: register_served_tables(conn, tables, primary, query)),
                timeout=LAKEHOUSE_LOAD_TIMEOUT_SECONDS,
            )
        except asyncio.TimeoutError:
            try:
                conn.interrupt()
            except Exception:
                pass
            raise TimeoutError(
                f"Loading lakehouse tables exceeded the {LAKEHOUSE_LOAD_TIMEOUT_SECONDS}s limit"
            )


class SparkEngine(BaseQueryEngine):
    """Apache Spark engine for big data processing.

    Connection priority (EE):
    1. Databricks Connect (DBR 16.4+) — DATABRICKS_HOST + DATABRICKS_TOKEN + DATABRICKS_CLUSTER_ID
    2. Spark Connect (Spark 3.4+)    — SPARK_CONNECT_URL  e.g. sc://spark-cluster:15002
    3. Local PySpark dev fallback     — no config required, spawns local JVM

    For real-time streaming, use RealTimeTrigger (AvailableNow) via Structured Streaming.
    """

    def __init__(self):
        self.spark = None
        self._connect_url: str | None = os.getenv("SPARK_CONNECT_URL")
        self._databricks_host: str | None = os.getenv("DATABRICKS_HOST")
        self._databricks_token: str | None = os.getenv("DATABRICKS_TOKEN")
        self._databricks_cluster_id: str | None = os.getenv("DATABRICKS_CLUSTER_ID")

    def _init_spark(self) -> None:
        """Initialise Spark session via Spark Connect, Databricks Connect, or local fallback."""
        if self.spark is not None:
            return
        try:
            if self._databricks_host and self._databricks_token:
                # Databricks Connect (enterprise EE path)
                try:
                    from databricks.connect import DatabricksSession  # type: ignore[import]
                    builder = DatabricksSession.builder.remote(
                        host=self._databricks_host,
                        token=self._databricks_token,
                        cluster_id=self._databricks_cluster_id or "",
                    )
                    self.spark = builder.getOrCreate()
                    logger.info("⚡ SparkEngine: connected via Databricks Connect")
                    return
                except ImportError:
                    logger.warning(
                        "Databricks Connect is an optional add-on and is not installed (see requirements-databricks.txt); "
                        "trying Spark Connect"
                    )

            if self._connect_url:
                # Open-source Spark Connect (Spark 3.4+)
                from pyspark.sql import SparkSession  # type: ignore[import]
                self.spark = SparkSession.builder.remote(self._connect_url).getOrCreate()
                logger.info(f"⚡ SparkEngine: connected via Spark Connect — {self._connect_url}")
                return

            # Dev fallback: local PySpark (requires Java + pyspark installed)
            from pyspark.sql import SparkSession  # type: ignore[import]
            self.spark = (
                SparkSession.builder.appName("AiserQueryEngine")
                .config("spark.sql.adaptive.enabled", "true")
                .config("spark.sql.adaptive.coalescePartitions.enabled", "true")
                .getOrCreate()
            )
            logger.info("⚡ SparkEngine: using local PySpark session (dev mode)")

        except Exception as e:
            raise RuntimeError(
                "Spark initialization failed. For enterprise, set SPARK_CONNECT_URL or "
                "DATABRICKS_HOST/TOKEN/CLUSTER_ID environment variables. "
                f"Error: {e}"
            ) from e

    async def execute(
        self, query: str, data_source: Dict[str, Any], analysis: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Execute query using Apache Spark"""
        try:
            logger.info("⚡ Executing query with Apache Spark")
            self._init_spark()

            # Load data into Spark
            df = await self._load_data_to_spark(data_source)

            # Register as temporary view
            df.createOrReplaceTempView("data")

            # Execute query; use RealTimeTrigger for streaming sources
            streaming_mode = (data_source.get("connection_config") or {}).get("streaming_mode")
            if streaming_mode == "realtime" and df.isStreaming:
                result_df = self.spark.sql(query)
                # AvailableNow processes all available data then stops (Spark 3.3+)
                query_handle = (
                    result_df.writeStream
                    .format("memory")
                    .queryName("aiser_realtime")
                    .trigger(availableNow=True)
                    .start()
                )
                query_handle.awaitTermination(timeout=30)
                result_df = self.spark.sql("SELECT * FROM aiser_realtime")
            else:
                result_df = self.spark.sql(query)

            data = [row.asDict() for row in result_df.collect()]
            columns = list(result_df.columns)

            return {
                "success": True,
                "data": data,
                "columns": columns,
                "row_count": len(data),
            }

        except Exception as e:
            logger.error(f"❌ Spark query execution failed: {str(e)}")
            return {"success": False, "error": str(e)}

    async def _load_data_to_spark(self, data_source: Dict[str, Any]):
        """Load data into Spark DataFrame"""
        if is_file_upload_duckdb(data_source.get("type"), data_source.get("format")):
            file_path = data_source.get("file_path")
            file_format = data_source.get("format", "csv")

            if file_format == "csv":
                return self.spark.read.option("header", "true").csv(file_path)
            elif file_format == "parquet":
                return self.spark.read.parquet(file_path)
            elif file_format == "json":
                return self.spark.read.json(file_path)

        # Streaming source: read from Kafka using Structured Streaming
        conn_cfg = data_source.get("connection_config") or {}
        if data_source.get("type") in ("kafka_stream", "streaming") and conn_cfg.get("kafka_brokers"):
            return (
                self.spark.readStream.format("kafka")
                .option("kafka.bootstrap.servers", conn_cfg["kafka_brokers"])
                .option("subscribe", conn_cfg.get("kafka_topic", ""))
                .load()
            )

        # For database sources, use JDBC
        return self.spark.read.format("jdbc").load()


class DirectSQLEngine(BaseQueryEngine):
    """Direct SQL engine for database queries"""

    async def execute(
        self, query: str, data_source: Dict[str, Any], analysis: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Execute query using direct SQL connection"""
        import re  # bind at method entry so all uses (read-only check, ClickHouse, etc.) see it
        try:
            logger.info("🗄️ Executing query with Direct SQL engine")

            # Extract connection info from data_source - check multiple possible locations
            conn_info = (
                data_source.get('connection_info') or 
                data_source.get('connection_config') or 
                data_source.get('metadata') or 
                data_source.get('config') or
                {}
            )
            
            # Also check if connection_config is a string (JSON)
            if isinstance(conn_info, str):
                try:
                    import json
                    conn_info = json.loads(conn_info)
                except:
                    conn_info = {}
            
            # CRITICAL: Decrypt credentials if encrypted
            if isinstance(conn_info, dict):
                try:
                    from src.modules.data.utils.credentials import decrypt_credentials
                    conn_info = decrypt_credentials(conn_info)
                except Exception as decrypt_error:
                    logger.debug(f"Could not decrypt credentials (may not be encrypted): {decrypt_error}")
            
            # If conn_info is still empty, try to parse from schema (where some connection details might be stored)
            if not conn_info or (isinstance(conn_info, dict) and not conn_info.get('host')):
                schema = data_source.get('schema')
                if isinstance(schema, str):
                    try:
                        import json
                        schema_dict = json.loads(schema)
                        # Schema might contain connection details
                        if schema_dict.get('host'):
                            conn_info = {**conn_info, **schema_dict} if isinstance(conn_info, dict) else schema_dict
                    except:
                        pass

            if not analysis.get("skip_read_only_check"):
                _safety_error = check_sql_read_only_safety(query)
                if _safety_error:
                    logger.error(f"❌ Blocked dangerous query operation: {query[:200]}")
                    return {"success": False, "error": _safety_error}
            
            # Prefer a full connection URI if provided
            conn_uri = conn_info.get('uri') or conn_info.get('connection_string') or conn_info.get('connection_string_uri')

            # Check if this is ClickHouse - use HTTP API instead of SQLAlchemy
            db_type = (conn_info.get('db_type') or conn_info.get('type') or data_source.get('db_type') or 'postgresql').lower()
            
            if db_type == 'clickhouse':
                # Use HTTP API for ClickHouse queries
                try:
                    import aiohttp
                    import os
                    # re is module-level (used above for read-only check)
                    # Extract from connection string/URI if present
                    if conn_uri:
                        # Parse clickhouse://user:pass@host:port/database format
                        match = re.match(r'clickhouse(?:[+]http)?://(?:([^:]+):([^@]+)@)?([^:/]+)(?::(\d+))?(?:/(.+))?', conn_uri)
                        if match:
                            uri_user, uri_pass, uri_host, uri_port, uri_db = match.groups()
                            username = uri_user or conn_info.get('username') or conn_info.get('user') or 'default'
                            password = uri_pass or conn_info.get('password') or conn_info.get('pass') or ''
                            host = uri_host or conn_info.get('host') or conn_info.get('hostname')
                            port = int(uri_port) if uri_port else (conn_info.get('port') or 8123)
                            database = (uri_db or conn_info.get('database') or conn_info.get('db') or conn_info.get('catalog') or '').strip()
                            if not database and isinstance(conn_info.get('custom_fields'), dict):
                                cf = conn_info['custom_fields']
                                database = (cf.get('database') or cf.get('db') or cf.get('catalog') or '').strip()
                            database = database or 'default'
                        else:
                            # Fallback to extracting from conn_info
                            host = conn_info.get('host') or conn_info.get('hostname')
                            port = conn_info.get('port') or 8123
                            database = (conn_info.get('database') or conn_info.get('db') or conn_info.get('catalog') or '').strip()
                            if not database and isinstance(conn_info.get('custom_fields'), dict):
                                cf = conn_info['custom_fields']
                                database = (cf.get('database') or cf.get('db') or cf.get('catalog') or '').strip()
                            database = database or 'default'
                            username = conn_info.get('username') or conn_info.get('user') or 'default'
                            password = conn_info.get('password') or conn_info.get('pass') or ''
                    else:
                        # Extract directly from conn_info (same semantics as data_connectivity: top-level then custom_fields)
                        host = conn_info.get('host') or conn_info.get('hostname')
                        port = conn_info.get('port') or 8123
                        database = (conn_info.get('database') or conn_info.get('db') or conn_info.get('catalog') or '').strip()
                        if not database and isinstance(conn_info.get('custom_fields'), dict):
                            cf = conn_info['custom_fields']
                            database = (cf.get('database') or cf.get('db') or cf.get('catalog') or '').strip()
                        database = database or 'default'
                        username = conn_info.get('username') or conn_info.get('user') or 'default'
                        password = conn_info.get('password') or conn_info.get('pass') or ''
                    
                    # When database is still "default", try parsing URI/connection_string (path = database) so we can rewrite default. in SQL
                    if not database or database.strip().lower() == 'default':
                        uri_raw = conn_info.get('uri') or conn_info.get('connection_string')
                        if uri_raw and isinstance(uri_raw, str) and uri_raw.strip():
                            try:
                                from urllib.parse import urlparse
                                parsed = urlparse(uri_raw.strip())
                                if parsed.path and parsed.path.strip('/'):
                                    database = parsed.path.strip('/')
                                    logger.info("DirectSQL ClickHouse: resolved database from URI: %s", database)
                            except Exception as e:
                                logger.debug("Could not parse URI for database: %s", e)
                        database = database or 'default'
                    
                    # Use Docker service name as default if in Docker environment
                    if not host:
                        # Check if we're in Docker (common indicators)
                        if os.path.exists('/.dockerenv') or os.getenv('DOCKER_CONTAINER'):
                            host = 'clickhouse'  # Docker service name
                        else:
                            host = 'localhost'
                    
                    # SECURITY: Do not log host, port, database, username, or password (enterprise/regulated).
                    logger.debug("ClickHouse connection attempt (details redacted)")
                    
                    # Use connection database in SQL: if SQL references default. but connection uses another database, rewrite
                    if database and database.strip().lower() != 'default' and re.search(r'\bdefault\s*\.\s*\w', query, re.IGNORECASE):
                        query = re.sub(r'\bdefault\s*\.\s*', f'{database}.', query, flags=re.IGNORECASE)
                        logger.info("DirectSQL ClickHouse: rewrote default. to connection database in query")
                    
                    # Verify we have credentials (do not log config or key names)
                    if not password:
                        logger.error("ClickHouse credentials missing or decryption failed; check ENCRYPTION_KEY and stored credentials")
                        # Try to get password from environment as fallback for ClickHouse
                        import os
                        if not password and db_type == 'clickhouse':
                            password = os.getenv('CLICKHOUSE_PASSWORD', '')
                            logger.debug("Using CLICKHOUSE_PASSWORD from environment: %s", bool(password))
                    
                    http_url = f"http://{host}:{port}"
                    # Ensure query ends with FORMAT JSON for ClickHouse
                    formatted_query = query.rstrip(';').strip()
                    
                    # ClickHouse doesn't support lag() window function - convert to neighbor() or arrayElement()
                    # Replace lag(column) OVER (ORDER BY ...) with neighbor(column, -1) OVER (ORDER BY ...)
                    # Pattern to match lag(column) OVER (ORDER BY ...)
                    lag_pattern = r'\blag\s*\(\s*([^)]+)\s*\)\s+OVER\s*\([^)]*ORDER\s+BY\s+([^)]+)\)'
                    if re.search(lag_pattern, formatted_query, re.IGNORECASE):
                        logger.warning("⚠️ Query contains lag() window function - ClickHouse doesn't support lag(). Converting to neighbor()...")
                        # Replace lag(column) OVER (ORDER BY ...) with neighbor(column, -1) OVER (ORDER BY ...)
                        formatted_query = re.sub(
                            r'\blag\s*\(\s*([^)]+)\s*\)\s+OVER\s*\(([^)]*ORDER\s+BY\s+[^)]+)\)',
                            r'neighbor(\1, -1) OVER (\2)',
                            formatted_query,
                            flags=re.IGNORECASE
                        )
                        logger.info(f"✅ Converted lag() to neighbor(): {formatted_query[:200]}...")
                    
                    if not formatted_query.upper().endswith('FORMAT JSON'):
                        formatted_query = f"{formatted_query} FORMAT JSON"
                    
                    async with aiohttp.ClientSession() as session:
                        auth = aiohttp.BasicAuth(username, password) if password else None
                        async with session.post(f"{http_url}/", data=formatted_query, auth=auth) as resp:
                            if resp.status == 200:
                                data = await resp.json()
                                # ClickHouse JSON format: {"meta": [...], "data": [...], "rows": N}
                                meta = data.get('meta', [])
                                columns = [col.get('name', '') for col in meta] if meta else []
                                rows_data = data.get('data', [])
                                rows = []
                                
                                # Parse rows - ClickHouse returns list of dicts or list of lists
                                for row_data in rows_data:
                                    if isinstance(row_data, dict):
                                        rows.append(row_data)
                                    elif isinstance(row_data, list) and columns:
                                        rows.append(dict(zip(columns, row_data)))
                                    else:
                                        rows.append({'value': row_data})
                                
                                return {
                                    "success": True,
                                    "data": rows,
                                    "columns": columns,
                                    "row_count": len(rows),
                                }
                            else:
                                error_text = await resp.text()
                                return {"success": False, "error": f"ClickHouse HTTP error {resp.status}: {error_text}"}
                except ImportError:
                    return {"success": False, "error": "aiohttp package required for ClickHouse queries"}
                except Exception as clickhouse_error:
                    logger.error(f"❌ ClickHouse query execution failed: {str(clickhouse_error)}")
                    return {"success": False, "error": f"ClickHouse query failed: {str(clickhouse_error)}"}

            # Warehouses and enterprise databases (Databricks, Oracle, Trino, Athena, Snowflake,
            # BigQuery, Redshift): one URL builder shared with the connection test and schema.
            from src.modules.data.services import warehouse_urls

            warehouse_kwargs: Dict[str, Any] = {}
            if db_type in warehouse_urls.get_url_types():
                try:
                    if not conn_uri:
                        conn_uri = warehouse_urls.build_url(db_type, conn_info)
                    warehouse_kwargs = warehouse_urls.engine_kwargs(db_type, conn_info)
                except ValueError as url_error:
                    return {"success": False, "error": str(url_error)}
            if warehouse_urls.sqlglot_dialect(db_type) == "oracle":
                # Oracle has no LIMIT (FETCH FIRST instead) and its own date functions.
                try:
                    import sqlglot

                    query = sqlglot.transpile(query, read="postgres", write="oracle")[0]
                except Exception as oracle_err:
                    logger.debug("Oracle rewrite skipped: %s", oracle_err)

            if not conn_uri:
                # Try to build a SQLAlchemy URL from common fields
                user = conn_info.get('username') or conn_info.get('user')
                password = conn_info.get('password') or conn_info.get('pass')
                host = conn_info.get('host') or conn_info.get('hostname')
                port = conn_info.get('port')
                database = conn_info.get('database') or conn_info.get('db') or conn_info.get('database_name') or conn_info.get('initial_database')
                
                # Use Docker service names as defaults when in Docker environment
                if not host:
                    import os
                    if os.path.exists('/.dockerenv') or os.getenv('DOCKER_CONTAINER'):
                        # Use environment variables or Docker service names
                        if db_type == 'postgresql':
                            host = os.getenv('POSTGRES_SERVER', 'postgres')
                        elif db_type == 'mysql':
                            host = os.getenv('MYSQL_SERVER', 'mysql')
                        elif db_type == 'clickhouse':
                            host = os.getenv('CLICKHOUSE_HOST', 'clickhouse')
                        else:
                            host = 'localhost'
                    else:
                        host = 'localhost'

                if not database:
                    # Last resort: try to extract from stored schema
                    stored_schema = data_source.get('schema')
                    if isinstance(stored_schema, str):
                        try:
                            import json
                            schema_dict = json.loads(stored_schema)
                            database = schema_dict.get('database') or schema_dict.get('db')
                        except:
                            pass
                    
                    if not database:
                        raise Exception("Direct SQL requires a database name in connection_info. Please provide one of: 'database', 'db', or a full 'uri/connection_string' in the data source connection_info")

                driver = 'psycopg2' if db_type.startswith('postgres') else ''
                if driver:
                    scheme = f"postgresql+{driver}"
                elif db_type == 'mysql':
                    scheme = "mysql+pymysql"
                elif db_type == 'sqlserver':
                    scheme = "mssql+pyodbc"
                else:
                    scheme = db_type

                from urllib.parse import quote_plus
                auth = ''
                if user:
                    user_enc = quote_plus(user)
                    password_enc = quote_plus(password) if password else ''
                    auth = f"{user_enc}:{password_enc}@"
                else:
                    auth = ''

                hostpart = host
                if port:
                    hostpart = f"{host}:{port}"

                conn_uri = f"{scheme}://{auth}{hostpart}/{database}"

                # Add SQL Server specific query parameters
                if db_type in ['sqlserver', 'mssql']:
                    # Get ODBC driver from connection_info or use default (never None)
                    odbc_driver = conn_info.get('driver') or 'ODBC Driver 18 for SQL Server'
                    odbc_driver_encoded = odbc_driver.replace(' ', '+')
                    
                    query_params = [f"driver={odbc_driver_encoded}"]
                    
                    # Add TrustServerCertificate if not explicitly disabled
                    trust_cert = conn_info.get('trust_server_certificate', True)
                    if trust_cert:
                        query_params.append("TrustServerCertificate=yes")
                    
                    conn_uri = f"{conn_uri}?{'&'.join(query_params)}"


            # SQL Server / T-SQL: TOP N must come after DISTINCT; LIMIT is not supported (use TOP only)
            if db_type in ("sqlserver", "mssql", "tsql"):
                _orig = query
                query = re.sub(r"\bSELECT\s+TOP\s+(\d+)\s+DISTINCT\b", r"SELECT DISTINCT TOP \1", query, flags=re.IGNORECASE)
                query = re.sub(r"\bSELECT\s+TOP\s+(\(\d+\))\s+DISTINCT\b", r"SELECT DISTINCT TOP \1", query, flags=re.IGNORECASE)
                # SECURITY/CORRECTNESS: this used to just delete a trailing
                # LIMIT N via regex ("SQL Server uses TOP N, not LIMIT") --
                # silently turning a bounded query unbounded rather than
                # converting the bound. cap_query_row_limit does the same job
                # `execute_query` already applies upstream, but calling it
                # again here is defense-in-depth for callers that reach this
                # engine directly (confirmed: streaming_ingestion_service.py
                # instantiates DirectSQLEngine without going through the
                # guarded execute_query entry point) -- it's a no-op if the
                # query was already capped/TOP-ified upstream.
                if re.search(r"\bLIMIT\s+\(?\s*\d+\s*\)?\s*;?\s*$", query, flags=re.IGNORECASE):
                    query = cap_query_row_limit(query, db_type)
                if query != _orig:
                    logger.debug("SQL Server: applied T-SQL rewrites (TOP/DISTINCT normalization, LIMIT->TOP)")

            if db_type.startswith("postgres"):
                postgres_schema_aliases = []
                database_alias = (
                    conn_info.get('database')
                    or conn_info.get('db')
                    or conn_info.get('database_name')
                    or conn_info.get('initial_database')
                )
                if database_alias:
                    postgres_schema_aliases.append(str(database_alias))
                normalized_query = quote_known_table_refs_for_sql(
                    query,
                    data_source.get("schema") or {},
                    schema_aliases=postgres_schema_aliases,
                )
                if normalized_query != query:
                    logger.info("DirectSQL PostgreSQL: quoted known mixed-case table references in query")
                    query = normalized_query

            # CRITICAL: Enforce read-only mode for database connections
            # User-scoped queries only (no tenant isolation needed)
            
            # Run blocking DB calls in a thread to avoid blocking the event loop
            from src.modules.data.services.direct_sql_pool import get_sync_engine

            def run_sync_query(source: Dict[str, Any], uri: str, sql: str) -> Dict[str, Any]:
                try:
                    eng = get_sync_engine(source, uri, warehouse_kwargs)
                    with eng.connect() as conn:
                        family = apply_session_identity(conn, source.get("db_type"))
                        try:
                            res = conn.execute(sa.text(sql))
                        finally:
                            clear_session_identity(conn, family)
                        try:
                            cols = list(res.keys())
                        except Exception:
                            cols = []
                        rows = []
                        try:
                            fetched = res.fetchall()
                            for row in fetched:
                                if hasattr(row, '_mapping'):
                                    rows.append(dict(row._mapping))
                                else:
                                    rows.append(dict(zip(cols, row)))
                        except Exception:
                            rows = []
                    return {"success": True, "data": rows, "columns": cols, "row_count": len(rows)}
                except Exception as e:
                    return {"success": False, "error": str(e)}

            # Belt-and-braces alongside direct_sql_pool's server-side statement_timeout
            # (Postgres/MySQL only) — this bound applies to every dialect, and stops
            # the request itself from hanging forever even for dialects with no
            # clean connect-time timeout knob (e.g. SQL Server/pyodbc).
            from src.modules.data.services.direct_sql_pool import DEFAULT_STATEMENT_TIMEOUT_SECONDS

            try:
                result = await asyncio.wait_for(
                    asyncio.to_thread(run_sync_query, data_source, conn_uri, query),
                    timeout=DEFAULT_STATEMENT_TIMEOUT_SECONDS + 5,
                )
            except asyncio.TimeoutError:
                logger.error("❌ Direct SQL query exceeded %ss timeout", DEFAULT_STATEMENT_TIMEOUT_SECONDS)
                return {"success": False, "error": f"Query exceeded the {DEFAULT_STATEMENT_TIMEOUT_SECONDS}s execution limit"}

            if result.get('success'):
                return {
                    "success": True,
                    "data": result.get('data', []),
                    "columns": result.get('columns', []),
                    "row_count": result.get('row_count', 0),
                }
            else:
                return {"success": False, "error": result.get('error')}

        except Exception as e:
            logger.error(f"❌ Direct SQL query execution failed: {str(e)}")
            return {"success": False, "error": str(e)}


class DirectSQLArrowExecutor:
    """A CDCSource-compatible executor bound to one data source's live connection —
    used only by the pipeline's watermark/CDC ingest path (server/ee/modules/pipeline/),
    never by chat/chart queries (those stay on DirectSQLEngine.execute).

    Deliberately does not share code with DirectSQLEngine.execute: that method is the
    production query path for every already-connected database customer today, and this
    narrower helper keeps changes here from risking it.

    Supports Postgres, MySQL and SQL Server (the dialects SQLAlchemy connects to directly).
    ClickHouse (HTTP-only) is not supported here yet.
    """

    def __init__(self, data_source: Dict[str, Any]):
        self.data_source = data_source

    def _connection_uri(self) -> str:
        conn_info = (
            self.data_source.get('connection_info')
            or self.data_source.get('connection_config')
            or self.data_source.get('metadata')
            or self.data_source.get('config')
            or {}
        )
        if isinstance(conn_info, str):
            try:
                conn_info = json.loads(conn_info)
            except Exception:
                conn_info = {}
        if isinstance(conn_info, dict):
            try:
                from src.modules.data.utils.credentials import decrypt_credentials
                conn_info = decrypt_credentials(conn_info)
            except Exception:
                pass

        conn_uri = conn_info.get('uri') or conn_info.get('connection_string')
        if conn_uri:
            return conn_uri

        db_type = (
            conn_info.get('db_type') or conn_info.get('type')
            or self.data_source.get('db_type') or 'postgresql'
        ).lower()

        from src.modules.data.services import warehouse_urls

        if db_type in warehouse_urls.get_url_types():
            return warehouse_urls.build_url(db_type, conn_info)

        if db_type == 'clickhouse':
            user = conn_info.get('username') or conn_info.get('user') or 'default'
            password = conn_info.get('password') or ''
            host = conn_info.get('host') or conn_info.get('hostname') or 'localhost'
            port = conn_info.get('port') or 8123
            database = conn_info.get('database') or 'default'
            from urllib.parse import quote_plus
            auth = f"{quote_plus(user)}:{quote_plus(password)}@" if password else f"{quote_plus(user)}@"
            return f"clickhouse+http://{auth}{host}:{port}/{database}"

        user = conn_info.get('username') or conn_info.get('user')
        password = conn_info.get('password') or conn_info.get('pass')
        host = conn_info.get('host') or conn_info.get('hostname')
        port = conn_info.get('port')
        database = (
            conn_info.get('database') or conn_info.get('db')
            or conn_info.get('database_name') or conn_info.get('initial_database')
        )
        if not host or not database:
            raise ValueError(
                "Pipeline ingest requires a database connection with 'host' and "
                "'database' (or a full 'uri'/'connection_string') in connection_info"
            )

        scheme = {
            'postgresql': 'postgresql+psycopg2',
            'postgres': 'postgresql+psycopg2',
            'mysql': 'mysql+pymysql',
            'sqlserver': 'mssql+pyodbc',
            'mssql': 'mssql+pyodbc',
            'clickhouse': 'clickhouse+http',
        }.get(db_type, db_type)

        from urllib.parse import quote_plus
        auth = f"{quote_plus(user)}:{quote_plus(password or '')}@" if user else ""
        hostpart = f"{host}:{port}" if port else host
        uri = f"{scheme}://{auth}{hostpart}/{database}"
        if db_type in ('sqlserver', 'mssql'):
            # pyodbc needs the driver named, and a self-signed server certificate trusted unless
            # the connection says otherwise (as the query path does).
            driver = (conn_info.get('driver') or 'ODBC Driver 18 for SQL Server').replace(' ', '+')
            query = [f"driver={driver}"]
            if conn_info.get('trust_server_certificate', True):
                query.append("TrustServerCertificate=yes")
            uri = f"{uri}?{'&'.join(query)}"
        return uri

    async def fetch_arrow(self, sql: str, params: Dict[str, Any]) -> List[Any]:
        import pyarrow as pa

        conn_info = (
            self.data_source.get('connection_info')
            or self.data_source.get('connection_config')
            or self.data_source.get('metadata')
            or self.data_source.get('config')
            or {}
        )
        if isinstance(conn_info, str):
            try:
                conn_info = json.loads(conn_info)
            except Exception:
                conn_info = {}
        db_type = (
            (conn_info.get('db_type') or conn_info.get('type') or self.data_source.get('db_type') or '')
        ).lower()
        if db_type == 'clickhouse' and not (conn_info.get('uri') or conn_info.get('connection_string')):
            return await self._fetch_clickhouse_http_arrow(sql, conn_info)

        from src.modules.data.services.direct_sql_pool import dispose_engine, get_sync_engine

        conn_uri = self._connection_uri()
        warehouse_kwargs: Dict[str, Any] = {}
        from src.modules.data.services import warehouse_urls
        if db_type in warehouse_urls.get_url_types():
            warehouse_kwargs = warehouse_urls.engine_kwargs(db_type, conn_info)

        def run_sync() -> List[Dict[str, Any]]:
            import time
            max_retries = 3
            for attempt in range(max_retries):
                try:
                    eng = get_sync_engine(
                        self.data_source, conn_uri, extra_engine_kwargs=warehouse_kwargs or None
                    )
                    with eng.connect() as conn:
                        family = apply_session_identity(conn, self.data_source.get("db_type"))
                        try:
                            result = conn.execute(sa.text(sql), params or {})
                            cols = list(result.keys())
                            return [dict(zip(cols, row)) for row in result.fetchall()]
                        finally:
                            clear_session_identity(conn, family)
                except Exception as exc:
                    err_msg = str(exc).lower()
                    is_transient = any(
                        t in err_msg
                        for t in (
                            "lost connection",
                            "connection reset",
                            "gone away",
                            "can't connect",
                            "timeout",
                            "broken pipe",
                            "2013",
                            "2006",
                        )
                    )
                    if attempt < max_retries - 1 and is_transient:
                        logger.warning(
                            "Transient DB error during fetch_arrow (attempt %d/%d): %s. Discarding stale pool and reconnecting in %ss...",
                            attempt + 1,
                            max_retries,
                            exc,
                            attempt + 1,
                        )
                        try:
                            dispose_engine(self.data_source, conn_uri)
                        except Exception:
                            pass
                        time.sleep(attempt + 1)
                        continue
                    raise
            return []

        rows = await asyncio.to_thread(run_sync)
        if not rows:
            return []
        return pa.Table.from_pylist(rows).to_batches()

    async def _fetch_clickhouse_http_arrow(self, sql: str, conn_info: Dict[str, Any]) -> List[Any]:
        import pyarrow as pa

        from src.modules.data.services.database_connector_service import DatabaseConnectorService

        svc = DatabaseConnectorService()
        cfg = dict(conn_info)
        cfg.setdefault('type', 'clickhouse')
        result = await svc._execute_clickhouse_query(cfg, sql)
        if not result.get('success'):
            raise ValueError(result.get('error') or 'ClickHouse query failed')
        rows = result.get('data') or []
        if not rows:
            return []
        return pa.Table.from_pylist(rows).to_batches()


class PandasEngine(BaseQueryEngine):
    """Pandas engine for small dataset operations"""

    async def execute(
        self, query: str, data_source: Dict[str, Any], analysis: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Execute query using Pandas"""
        try:
            logger.info("🐼 Executing query with Pandas")

            # Load data into Pandas DataFrame (returns (df, error_msg); error_msg only for API failures)
            df, load_error = await self._load_data_to_pandas(data_source)
            if load_error:
                return {"success": False, "error": load_error}
            if df is None or (hasattr(df, "empty") and df.empty):
                return {"success": False, "error": "No data available to run the query (empty DataFrame)"}

            # If SQL is provided, run it against the DataFrame via DuckDB (API/file single-table use "data")
            q_lower = (query or "").lower()
            if "select" in q_lower:
                conn = duckdb_connect()
                try:
                    conn.register("data", df)
                    lock_duckdb(conn)
                    sql = query
                    if "default.data" in sql or "default .data" in sql:
                        import re as _re
                        sql = _re.sub(r"\bdefault\.data\b", "data", sql, flags=_re.IGNORECASE)
                        sql = _re.sub(r'"default"\.data\b', "data", sql, flags=_re.IGNORECASE)
                    try:
                        result_df = conn.execute(sql).df()
                    except Exception:
                        import re as _re
                        m = _re.search(r"from\s+([a-zA-Z0-9_\.\"']+)", sql, _re.IGNORECASE)
                        if m:
                            tbl = m.group(1).strip('"\'')
                            rewritten = _re.sub(rf"\b{_re.escape(tbl)}\b", "data", sql, flags=_re.IGNORECASE)
                            rewritten = _re.sub(rf'"default"\.data\b', "data", rewritten, flags=_re.IGNORECASE)
                            result_df = conn.execute(rewritten).df()
                        else:
                            raise
                finally:
                    conn.close()
            else:
                # No SQL - return the loaded dataframe as-is (unified limit)
                result_df = df.head(PANDAS_FALLBACK_MAX_ROWS)

            # Convert to list of dictionaries
            data = result_df.to_dict("records")
            columns = result_df.columns.tolist()

            return {
                "success": True,
                "data": data,
                "columns": columns,
                "row_count": len(data),
            }

        except Exception as e:
            logger.error(f"❌ Pandas query execution failed: {str(e)}")
            return {"success": False, "error": str(e)}

    async def _load_data_to_pandas(
        self, data_source: Dict[str, Any]
    ) -> Tuple[Optional[pd.DataFrame], Optional[str]]:
        """Load data into Pandas DataFrame. Returns (df, error_msg); error_msg is set only for API failures."""
        _pd_ds_type = (data_source.get("type") or "").lower()
        _pd_is_api = is_single_table_source(_pd_ds_type) and _pd_ds_type not in (
            "file",
            "csv",
            "excel",
            "parquet",
        )
        # API-based sources: optional cache, then fetch with clear errors and max_rows
        if _pd_is_api:
            source_id = (data_source.get("id") or "").strip()
            _cfg = data_source.get("connection_config") or data_source.get("config") or {}
            if isinstance(_cfg, dict):
                max_rows = int(_cfg.get("max_rows") or API_MAX_ROWS_DEFAULT)
            else:
                max_rows = API_MAX_ROWS_DEFAULT
            # Check cache
            if source_id:
                async with _api_cache_lock:
                    if source_id in API_RESPONSE_CACHE:
                        expiry_ts, cached_df = API_RESPONSE_CACHE[source_id]
                        if time.monotonic() < expiry_ts and cached_df is not None:
                            logger.debug("API response cache hit for %s", source_id)
                            return (cached_df, None)
                        else:
                            del API_RESPONSE_CACHE[source_id]
            try:
                import aiohttp

                config = data_source.get("connection_config") or data_source.get("config") or {}
                base = (
                    config.get("url")
                    or config.get("base_url")
                    or config.get("endpoint")
                    or data_source.get("api_url")
                    or ""
                ).strip().rstrip("/")
                path = (config.get("path") or "").strip().lstrip("/")
                api_url = f"{base}/{path}" if path else base
                if not api_url:
                    return (None, "API data source missing URL/endpoint. Set Base URL in connection settings.")

                try:
                    from src.modules.data.utils.credentials import decrypt_credentials

                    config = decrypt_credentials(config)
                except Exception:
                    pass

                headers = config.get("headers", {})
                if isinstance(headers, str):
                    try:
                        import json as _json

                        headers = _json.loads(headers)
                    except Exception:
                        headers = {}
                method = (config.get("method") or "GET").upper()
                params = config.get("params", {})
                auth = None

                # Apply auth by auth_type so switching type is respected
                auth_type = (config.get("auth_type") or "").strip().lower() or "api_key"
                if auth_type == "basic" and config.get("username") is not None and config.get("password") is not None:
                    auth = aiohttp.BasicAuth(str(config["username"]), str(config["password"]))
                elif auth_type == "bearer" and config.get("bearer_token"):
                    headers["Authorization"] = f"Bearer {config['bearer_token']}"
                elif auth_type == "api_key" and config.get("api_key"):
                    api_key_header = config.get("api_key_header", "X-API-Key")
                    headers[api_key_header] = config["api_key"]
                elif auth_type != "none":
                    # Fallback: legacy or missing auth_type
                    if config.get("api_key"):
                        headers[config.get("api_key_header", "X-API-Key")] = config["api_key"]
                    elif config.get("bearer_token"):
                        headers["Authorization"] = f"Bearer {config['bearer_token']}"
                    elif config.get("username") and config.get("password"):
                        auth = aiohttp.BasicAuth(config["username"], config["password"])

                timeout_sec = config.get("timeout", 60)
                timeout = aiohttp.ClientTimeout(
                    total=min(max(int(timeout_sec), 5), 300)
                )
                async with aiohttp.ClientSession() as session:
                    async with session.request(
                        method, api_url, headers=headers, params=params, auth=auth, timeout=timeout
                    ) as response:
                        if response.status != 200:
                            try:
                                body = (await response.text())[:500]
                            except Exception:
                                body = ""
                            msg = f"API request failed: {response.status} {response.reason or ''}".strip()
                            if body and "json" in (response.headers.get("Content-Type") or "").lower():
                                try:
                                    err = json.loads(body)
                                    if isinstance(err, dict) and err.get("error"):
                                        msg = f"{msg} — {err.get('error')}"
                                    elif isinstance(err, dict) and err.get("message"):
                                        msg = f"{msg} — {err.get('message')}"
                                except Exception:
                                    pass
                            return (None, msg)

                        content_type = (response.headers.get("Content-Type") or "").lower()
                        text = await response.text()

                        if "json" in content_type:
                            try:
                                data = json.loads(text)
                            except json.JSONDecodeError as e:
                                return (None, f"API returned invalid JSON: {e}")
                            if isinstance(data, list):
                                data = data[:max_rows]
                                df = pd.DataFrame(data)
                            elif isinstance(data, dict):
                                if "data" in data:
                                    lst = data["data"][:max_rows] if isinstance(data["data"], list) else data["data"]
                                    df = pd.DataFrame(lst)
                                elif "results" in data:
                                    lst = data["results"][:max_rows] if isinstance(data["results"], list) else data["results"]
                                    df = pd.DataFrame(lst)
                                elif "items" in data:
                                    lst = data["items"][:max_rows] if isinstance(data["items"], list) else data["items"]
                                    df = pd.DataFrame(lst)
                                else:
                                    df = pd.DataFrame([data])
                            else:
                                return (None, "API response format not supported (expected JSON array or object).")
                        elif "csv" in content_type:
                            import io

                            df = pd.read_csv(io.StringIO(text), nrows=max_rows)
                        else:
                            try:
                                data = json.loads(text)
                                if isinstance(data, list):
                                    df = pd.DataFrame(data[:max_rows])
                                elif isinstance(data, dict):
                                    df = pd.DataFrame([data])
                                else:
                                    return (None, "API response format not supported.")
                            except json.JSONDecodeError:
                                try:
                                    import io

                                    df = pd.read_csv(io.StringIO(text), nrows=max_rows)
                                except Exception as e:
                                    return (None, f"Could not parse API response as JSON or CSV: {e}")

                        if df is not None and not df.empty and source_id:
                            async with _api_cache_lock:
                                # Expired entries are otherwise only dropped when the same
                                # source is read again, holding up to API_MAX_ROWS_DEFAULT
                                # rows per idle source for the life of the process.
                                _now = time.monotonic()
                                for _sid in [k for k, (exp, _) in API_RESPONSE_CACHE.items() if exp <= _now]:
                                    del API_RESPONSE_CACHE[_sid]
                                API_RESPONSE_CACHE[source_id] = (
                                    time.monotonic() + API_RESPONSE_CACHE_TTL_SEC,
                                    df,
                                )
                        return (df, None)
            except asyncio.TimeoutError:
                return (None, "API request timed out. Increase timeout in connection settings or check the endpoint.")
            except Exception as e:
                logger.exception("Failed to load API data source")
                return (None, f"API data source error: {str(e)}")
        
        # File-based sources: prefer full file from object storage, then fall back to sample data
        _pd_is_file = uses_duckdb_for_execution(_pd_ds_type, (data_source.get("db_type") or ""))
        if _pd_is_file:
            object_key = data_source.get("file_path")
            file_format = data_source.get("format", "csv")
            schema_obj = data_source.get("schema", {})
            storage_format = (
                ((schema_obj or {}).get("storage", {}) or {}).get("format")
                if isinstance(schema_obj, dict)
                else None
            )
            blob_file_format = (storage_format or file_format or "csv").lower()
            project_id = data_source.get("project_id") or data_source.get("user_id")

            if object_key and project_id:
                try:
                    from src.modules.data.services.upload_datasource_storage_service import UploadDatasourceStorageService

                    storage_service = UploadDatasourceStorageService()
                    tmp_path = await storage_service.get_local_file_path(
                        object_key, project_id, suffix=f".{blob_file_format}"
                    )
                    if blob_file_format == "csv":
                        return (pd.read_csv(tmp_path), None)
                    elif blob_file_format == "parquet":
                        return (pd.read_parquet(tmp_path), None)
                    elif blob_file_format == "json":
                        return (pd.read_json(tmp_path), None)
                    elif blob_file_format in ("xlsx", "xls"):
                        return (pd.read_excel(tmp_path), None)
                    elif blob_file_format == "duckdb":
                        from src.modules.prep.clean_copy import load_into

                        _conn = duckdb_connect()
                        try:
                            load_into(_conn, tmp_path)
                            return (_conn.execute("SELECT * FROM data").df(), None)
                        finally:
                            _conn.close()
                    elif blob_file_format == "txt":
                        return (pd.read_csv(tmp_path, names=["text"]), None)
                except Exception as e:
                    logger.warning(f"Failed to load full file from datasource storage, falling back to sample: {e}")

            # Fallback: inline/sample data only when full file unavailable
            inline_data = data_source.get("data") or data_source.get("sample_data")
            if inline_data is not None:
                try:
                    if isinstance(inline_data, (list, tuple)):
                        return (pd.DataFrame(inline_data), None)
                    if isinstance(inline_data, dict):
                        return (pd.DataFrame([inline_data]), None)
                    if isinstance(inline_data, str):
                        import io, json as _json
                        try:
                            return (pd.read_csv(io.StringIO(inline_data)), None)
                        except Exception:
                            try:
                                parsed = _json.loads(inline_data)
                                if isinstance(parsed, (list, dict)):
                                    return (pd.DataFrame(parsed), None)
                            except Exception:
                                logger.warning("Inline string data could not be parsed as CSV or JSON")
                except Exception as e:
                    logger.warning(f"Failed to convert inline sample data to DataFrame: {e}")

            try:
                def fetch_sample_from_db(source_id: str):
                    from src.db.session import get_sync_engine
                    import sqlalchemy as _sa
                    eng = get_sync_engine()
                    with eng.connect() as conn:
                        r = conn.execute(_sa.text("SELECT sample_data FROM data_sources WHERE id = :id LIMIT 1"), {"id": source_id})
                        row = r.fetchone()
                        if row:
                            return row[0]
                    return None

                sample = await asyncio.to_thread(fetch_sample_from_db, data_source.get("id"))
                if sample is not None:
                    try:
                        if isinstance(sample, (list, tuple)):
                            return (pd.DataFrame(sample), None)
                        if isinstance(sample, dict):
                            return (pd.DataFrame([sample]), None)
                        if isinstance(sample, str):
                            import io, json as _json
                            try:
                                return (pd.read_csv(io.StringIO(sample)), None)
                            except Exception:
                                try:
                                    parsed = _json.loads(sample)
                                    return (pd.DataFrame(parsed), None)
                                except Exception:
                                    logger.warning("Persisted sample_data string could not be parsed")
                    except Exception as e:
                        logger.warning(f"Failed to convert persisted sample_data to DataFrame: {e}")
            except Exception:
                logger.debug("Failed to fetch persisted sample_data")

            return (None, "No data available for file data source")

        # Database sources: try to use SQLAlchemy connection and load a table or run provided query
        elif data_source.get("type") == "database" or data_source.get("type") == "enterprise_connector":
            conn_info = data_source.get('connection_info') or data_source.get('metadata') or {}

            # Prefer a full connection URI
            conn_uri = conn_info.get('uri') or conn_info.get('connection_string') or conn_info.get('connection_string_uri')
            if not conn_uri:
                db_type = (conn_info.get('db_type') or conn_info.get('type') or data_source.get('db_type') or 'postgresql').lower()
                user = conn_info.get('username') or conn_info.get('user')
                password = conn_info.get('password') or conn_info.get('pass')
                host = conn_info.get('host') or conn_info.get('hostname') or 'localhost'
                port = conn_info.get('port')
                database = conn_info.get('database') or conn_info.get('db')

                if not database:
                    return (None, "Database data source requires a 'database' in connection_info or a full connection URI")

                driver = 'psycopg2' if db_type.startswith('postgres') else ''
                scheme = f"postgresql+{driver}" if driver else db_type

                auth = ''
                if user:
                    auth = user
                    if password:
                        auth += f":{password}"
                    auth += '@'

                hostpart = host
                if port:
                    hostpart = f"{host}:{port}"

                conn_uri = f"{scheme}://{auth}{hostpart}/{database}"

            # If a default table is provided, load it, otherwise attempt to run a lightweight SELECT (expecting user to pick table)
            table = data_source.get("table") or conn_info.get("table")
            try:
                eng = sa.create_engine(conn_uri)
                if table:
                    df = pd.read_sql_table(table, eng)
                else:
                    df = pd.read_sql_query("SELECT * FROM information_schema.tables LIMIT 0", eng)
                try:
                    eng.dispose()
                except Exception:
                    pass
                return (df, None)
            except Exception as e:
                return (None, f"Failed to load data from database source: {str(e)}")

        else:
            return (None, f"Unsupported data source type for Pandas engine: {data_source.get('type')}")


class QueryPerformanceMonitor:
    """Monitor query performance across engines"""

    def __init__(self):
        self.performance_metrics = {}

    def record_query_performance(
        self,
        engine: QueryEngine,
        execution_time: float,
        data_size: int,
        query_complexity: str,
    ):
        """Record query performance metrics"""
        if engine.value not in self.performance_metrics:
            self.performance_metrics[engine.value] = {
                "total_queries": 0,
                "total_time": 0,
                "avg_time": 0,
                "min_time": float("inf"),
                "max_time": 0,
            }

        metrics = self.performance_metrics[engine.value]
        metrics["total_queries"] += 1
        metrics["total_time"] += execution_time
        metrics["avg_time"] = metrics["total_time"] / metrics["total_queries"]
        metrics["min_time"] = min(metrics["min_time"], execution_time)
        metrics["max_time"] = max(metrics["max_time"], execution_time)

    def get_performance_report(self) -> Dict[str, Any]:
        """Get performance report for all engines"""
        return {
            "engines": self.performance_metrics,
            "generated_at": datetime.now().isoformat(),
        }
