"""Reading a very large database's schema (tens of thousands to millions of tables) in pages.

One query for every column of every table, kept in memory and stored as one JSON value, works for thousands of
tables. Past LARGE_SCHEMA_TABLES it doesn't: the connection then stores a preview (the first PREVIEW_TABLES with their
columns) and the real count, and a background job reads every table page by page (keyset paging on schema and
name, never OFFSET) into the schema index, which is where questions find their tables (ai/schema_retrieval_service).

Postgres, Redshift, MySQL and SQL Server: they all have information_schema. Never reads table rows.
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, Iterator, List, Optional, Tuple

from sqlalchemy import text

logger = logging.getLogger(__name__)

LARGE_SCHEMA_TABLES = int(os.getenv("AICSER_LARGE_SCHEMA_TABLES", "20000") or "20000")
PREVIEW_TABLES = int(os.getenv("AICSER_SCHEMA_PREVIEW_TABLES", "2000") or "2000")
PAGE = 1000
TYPES = ("postgresql", "redshift", "mysql", "sqlserver")
SYSTEM = {
    "postgresql": ("information_schema", "pg_catalog", "pg_toast"),
    "redshift": ("information_schema", "pg_catalog", "pg_toast"),
    "mysql": ("information_schema", "performance_schema", "mysql", "sys"),
    "sqlserver": ("INFORMATION_SCHEMA", "sys", "guest"),
}


def _excluded(db_type: str) -> Tuple[str, Dict[str, str]]:
    names = SYSTEM.get(db_type, ("information_schema",))
    params = {f"x{i}": n for i, n in enumerate(names)}
    return "table_schema NOT IN (" + ", ".join(f":x{i}" for i in range(len(names))) + ")", params


def count_tables(engine: Any, db_type: str) -> int:
    """Tables and views, without reading any of them."""
    where, params = _excluded(db_type)
    with engine.connect() as conn:
        return int(conn.execute(text(f"SELECT COUNT(*) FROM information_schema.tables WHERE {where} "
                                     "AND table_type IN ('BASE TABLE', 'VIEW')"), params).scalar() or 0)


def _page(conn: Any, db_type: str, after: Optional[Tuple[str, str]], size: int) -> List[Tuple[str, str, str]]:
    where, params = _excluded(db_type)
    keyset = ""
    if after:
        keyset = " AND (table_schema > :s OR (table_schema = :s AND table_name > :t))"
        params = {**params, "s": after[0], "t": after[1]}
    limit = f"OFFSET 0 ROWS FETCH NEXT {int(size)} ROWS ONLY" if db_type == "sqlserver" else f"LIMIT {int(size)}"
    return [(str(r[0]), str(r[1]), str(r[2])) for r in conn.execute(text(
        f"SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE {where}"
        f" AND table_type IN ('BASE TABLE', 'VIEW'){keyset} ORDER BY table_schema, table_name {limit}"), params)]


def _columns(conn: Any, keys: List[Tuple[str, str, str]]) -> Dict[Tuple[str, str], List[Dict[str, Any]]]:
    """Columns of one page of tables, one query per schema in the page."""
    out: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}
    by_schema: Dict[str, List[str]] = {}
    for s, t, _ in keys:
        by_schema.setdefault(s, []).append(t)
    for schema, names in by_schema.items():
        params = {"s": schema, **{f"n{i}": n for i, n in enumerate(names)}}
        rows = conn.execute(text(
            "SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns "
            "WHERE table_schema = :s AND table_name IN (" + ", ".join(f":n{i}" for i in range(len(names))) + ") "
            "ORDER BY table_name, ordinal_position"), params)
        for r in rows:
            out.setdefault((schema, str(r[0])), []).append(
                {"name": str(r[1]), "type": str(r[2]), "nullable": str(r[3]).upper() == "YES"})
    return out


def iter_table_batches(engine: Any, db_type: str, *, size: int = PAGE, limit: Optional[int] = None) -> Iterator[List[Dict[str, Any]]]:
    """Every table with its columns, a page at a time: {name, schema_name, columns, kind?}."""
    after: Optional[Tuple[str, str]] = None
    seen = 0
    with engine.connect() as conn:
        while True:
            want = size if limit is None else min(size, limit - seen)
            if want <= 0:
                return
            keys = _page(conn, db_type, after, want)
            if not keys:
                return
            cols = _columns(conn, keys)
            yield [{"name": t, "schema_name": s, "columns": cols.get((s, t), []),
                    **({"kind": "view"} if kind.upper() == "VIEW" else {})} for s, t, kind in keys]
            seen += len(keys)
            after = (keys[-1][0], keys[-1][1])


def preview(engine: Any, db_type: str, total: int) -> Dict[str, Any]:
    """What a very large connection stores: the first PREVIEW_TABLES with their columns, and the real count."""
    tables: List[Dict[str, Any]] = []
    for batch in iter_table_batches(engine, db_type, limit=PREVIEW_TABLES):
        tables += [{"schema": t["schema_name"], "name": t["name"], "columns": t["columns"], "rowCount": 0,
                    **({"kind": "view"} if t.get("kind") else {})} for t in batch]
    logger.info("Large schema: %d tables; storing a preview of %d, the rest go to the index", total, len(tables))
    return {"success": True, "tables": tables, "schemas": sorted({t["schema"] for t in tables}), "total_rows": 0,
            "table_count": total, "index_only": True}
