"""What a failed query teaches, for the next query on the same data.

Two small loops around the one query entry point (multi_engine_query_service.execute_query), so Ask, the Agent, the
SQL editor and MCP all benefit:

- repair hint: a query that names a column or table the source doesn't have gets the closest real names added to its
  error ("There is no column amount. Closest: principal_amount, amount_due"). The writer, a model or a person, fixes
  it in one try instead of guessing.
- lesson: when the same person's next query on that source works and uses one of those names, the pair is kept on
  the source (business_metadata.query_notes: {"amount": {"use": "principal_amount", "seen": 3}}). Ask's SQL writer
  and the Agent read it with the rest of what people wrote about the columns, so the same wrong guess isn't made twice.

Only names are kept, never values or the queries themselves. Hints and lessons never fail or slow a query.
"""

from __future__ import annotations

import asyncio
import difflib
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

MAX_NOTES = 30
PAIR_WINDOW_S = 600  # a fix comes within minutes of its failure
_MAX_PENDING = 2000

# The name the engine couldn't find, and whether it was a column or a table, from each engine's wording.
_UNKNOWN: List[Tuple[str, "re.Pattern[str]"]] = [
    ("column", re.compile(r'column\s+"?([\w.]+)"?\s+does not exist', re.I)),                       # PostgreSQL, Redshift
    ("column", re.compile(r'Referenced column\s+"?([\w.]+)"?\s+not found', re.I)),                  # DuckDB
    ("column", re.compile(r'column with name\s+"?([\w.]+)"?\s+does not exist', re.I)),              # DuckDB
    ("column", re.compile(r"Unknown column\s+'([\w.]+)'", re.I)),                                  # MySQL
    ("column", re.compile(r"no such column:\s*([\w.]+)", re.I)),                                    # SQLite
    ("column", re.compile(r"invalid identifier\s+'([\w.]+)'", re.I)),                               # Snowflake, Oracle
    ("column", re.compile(r'"?([\w.]+)"?:\s*invalid identifier', re.I)),                            # Oracle
    ("column", re.compile(r"Unrecognized name:\s*([\w.]+)", re.I)),                                 # BigQuery
    ("column", re.compile(r"Missing columns:\s*'([\w.]+)'", re.I)),                                 # ClickHouse
    ("column", re.compile(r"Invalid column name\s+'([\w.]+)'", re.I)),                              # SQL Server
    ("column", re.compile(r"Column '([\w.]+)' cannot be resolved", re.I)),                          # Trino, Athena
    ("table", re.compile(r'relation\s+"?([\w.]+)"?\s+does not exist', re.I)),                       # PostgreSQL
    ("table", re.compile(r'Table with name\s+"?([\w.]+)"?\s+does not exist', re.I)),                # DuckDB
    ("table", re.compile(r"Table\s+'([\w.]+)'\s+doesn't exist", re.I)),                             # MySQL
    ("table", re.compile(r"no such table:\s*([\w.]+)", re.I)),                                      # SQLite
    ("table", re.compile(r"Invalid object name\s+'([\w.]+)'", re.I)),                               # SQL Server
    ("table", re.compile(r"Table '?([\w.]+)'? (?:does not exist|not found|was not found)", re.I)),  # BigQuery, Trino
    ("table", re.compile(r"Object '([\w.]+)' does not exist", re.I)),                               # Snowflake
]

# The person's last failed query on a source: (user, source) -> (kind, wrong name, closest names, when).
_pending: Dict[Tuple[str, str], Tuple[str, str, List[str], float]] = {}


def unknown_name(error: Any) -> Optional[Tuple[str, str]]:
    """("column" | "table", the name) when the error says a name doesn't exist."""
    text = str(error or "")
    for kind, pattern in _UNKNOWN:
        m = pattern.search(text)
        if m:
            return kind, m.group(1).split(".")[-1].strip('"`[]')
    return None


def _names(schema: Any, kind: str) -> List[str]:
    from src.modules.data.services.pii_policy import columns_from_pii_policy
    from src.modules.data.understanding.facts import tables_of

    tables = tables_of(schema)
    if kind == "table":
        return [str(t["name"]) for t in tables]
    # Personal columns are never offered: a hint must not tell anyone a column exists that they may not read.
    personal = {c.lower() for c in columns_from_pii_policy(schema)}
    out: List[str] = []
    for t in tables:
        for c in t.get("columns") or []:
            name = c.get("name") if isinstance(c, dict) else c
            if name and str(name) not in out and str(name).lower() not in personal:
                out.append(str(name))
    return out


def closest(name: str, schema: Any, kind: str, n: int = 3) -> List[str]:
    """The source's real names nearest to a wrong one: close spellings first, then names that contain it."""
    names = _names(schema, kind)
    if not names or not name:
        return []
    low = {x.lower(): x for x in names}
    found = [low[m] for m in difflib.get_close_matches(name.lower(), list(low), n=n, cutoff=0.6)]
    words = [w for w in re.split(r"[_\W]+", name.lower()) if len(w) > 2]
    for x in names:
        if len(found) >= n:
            break
        if x not in found and words and all(w in x.lower() for w in words):
            found.append(x)
    return found[:n]


def repair_hint(error: Any, schema: Any) -> Optional[str]:
    hit = unknown_name(error)
    if not hit:
        return None
    kind, name = hit
    near = closest(name, schema, kind)
    if not near:
        return None
    return f"There is no {kind} {name}. Closest: {', '.join(near)}."


def lesson(kind: str, wrong: str, near: List[str], fixed_sql: str) -> Optional[str]:
    """The name the working query used instead, when it used one of the suggested ones and not the wrong one."""
    sql = str(fixed_sql or "")
    def used(x: str) -> bool:
        return re.search(rf'(?<![\w]){re.escape(x)}(?![\w])', sql, re.I) is not None
    if used(wrong):
        return None
    return next((x for x in near if used(x)), None)


def notes_line(bm: Any, max_items: int = 15) -> Optional[str]:
    """For prompts: the wrong names people's queries used and the right ones, most often seen first."""
    notes = bm.get("query_notes") if isinstance(bm, dict) else None
    if not isinstance(notes, dict) or not notes:
        return None
    ranked = sorted(notes.items(), key=lambda kv: -int((kv[1] or {}).get("seen") or 0))[:max_items]
    pairs = [f"{wrong} → {v.get('use')}" for wrong, v in ranked if isinstance(v, dict) and v.get("use")]
    return ("Names checked against this data (use the right one): " + "; ".join(pairs)) if pairs else None


def merge_note(bm: Dict[str, Any], wrong: str, right: str) -> Dict[str, Any]:
    out = dict(bm or {})
    notes = dict(out.get("query_notes") or {})
    prev = notes.get(wrong) if isinstance(notes.get(wrong), dict) else {}
    seen = int(prev.get("seen") or 0) + 1 if prev.get("use") == right else 1
    notes[wrong] = {"use": right, "seen": seen, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    if len(notes) > MAX_NOTES:
        # Keep the ones seen most; among equals, the newest.
        keep = sorted(notes.items(), key=lambda kv: (int(kv[1].get("seen") or 0), str(kv[1].get("at") or "")),
                      reverse=True)[:MAX_NOTES]
        notes = dict(keep)
    out["query_notes"] = notes
    return out


async def _secured(db: Any, data_source_id: str) -> bool:
    """Column security switched on since the failed query: the fix is not kept."""
    from sqlalchemy import select

    from src.modules.data.models import DataSourceAccessGrant, DataSourceCLSPolicy

    for model in (DataSourceCLSPolicy, DataSourceAccessGrant):
        hit = await db.execute(select(model.id).where(model.data_source_id == data_source_id, model.is_active == True,  # noqa: E712
                                                      model.is_deleted == False).limit(1))  # noqa: E712
        if hit.first() is not None:
            return True
    return False


async def _record(data_source_id: str, wrong: str, right: str) -> None:
    from sqlalchemy import select

    from src.db.session import async_session
    from src.modules.data.models import DataSource
    from src.modules.data.services.business_metadata import refresh_after_metadata_change

    async with async_session() as db:
        row = (await db.execute(select(DataSource).where(DataSource.id == data_source_id).with_for_update())).scalar_one_or_none()
        if row is None or await _secured(db, data_source_id):
            return
        schema = dict(row.schema or {})
        schema["business_metadata"] = merge_note(schema.get("business_metadata") or {}, wrong, right)
        row.schema = schema
        await db.commit()
        await refresh_after_metadata_change(db, data_source_id, schema)


def needs_hint(result: Any) -> bool:
    return isinstance(result, dict) and not result.get("success") and unknown_name(result.get("error")) is not None


def after_query(query: str, data_source: Any, result: Any, user_id: Optional[str], hints: bool = True) -> Any:
    """Add a repair hint to a failed read; keep a lesson when a person's fix follows a failure. Never raises.
    ``hints`` is False on a source with column security: what someone may not see is not named to them."""
    try:
        if not isinstance(result, dict) or not isinstance(data_source, dict):
            return result
        ds_id = str(data_source.get("id") or "")
        key = (str(user_id or ""), ds_id)
        if not ds_id:
            return result
        if not result.get("success"):
            hit = unknown_name(result.get("error"))
            if not hit or not hints:
                return result
            near = closest(hit[1], data_source.get("schema"), hit[0])
            if near:
                result = {**result, "error": f"{result.get('error')} — There is no {hit[0]} {hit[1]}. "
                                             f"Closest: {', '.join(near)}.", "did_you_mean": near}
                if user_id:
                    if len(_pending) >= _MAX_PENDING:
                        _pending.clear()
                    _pending[key] = (hit[0], hit[1], near, time.monotonic())
            return result
        pending = _pending.pop(key, None) if user_id else None
        if pending and time.monotonic() - pending[3] <= PAIR_WINDOW_S:
            right = lesson(pending[0], pending[1], pending[2], query)
            if right:
                asyncio.get_running_loop().create_task(_safe_record(ds_id, pending[1], right))
    except Exception as exc:  # noqa: BLE001 - a hint is a help, never a failure
        logger.debug("query note skipped: %s", exc)
    return result


async def _safe_record(data_source_id: str, wrong: str, right: str) -> None:
    try:
        await _record(data_source_id, wrong, right)
    except Exception as exc:  # noqa: BLE001
        logger.debug("query note not kept: %s", exc)
