"""Several data sources asked together.

A person ticks T01_BORROWER, T03_AGRMT and T10_CODES in the source list and asks one question across them. The set
becomes one *linked source*: a row in ``data_sources`` holding no data of its own, only which table comes from which
source. Everything that takes one data source (Ask, Agent, charts, dashboards, the understanding pass) then works on
the set unchanged. The row is inactive, so it never shows in a list or counts towards a plan's limit.

Each query reads its tables live from their own sources, as the person asking, through
``MultiEngineQueryService.execute_query``: row and column security, connector gates and lakehouse routing apply to
every member exactly as when it is asked alone. A query that needs one member only is run there as it is; one that
spans members reads the columns it names and joins them in DuckDB.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import uuid
from typing import Any, Dict, List, NamedTuple, Optional, Sequence, Set

logger = logging.getLogger(__name__)

FORMAT = "linked"
MAX_SOURCES = 20
READY_SECONDS = (
    45.0  # how long a question waits for a new set's codes and joins to be read
)
WORKER_SECONDS = 8.0  # a queued pass nobody started by then runs here instead
_NAMESPACE = uuid.UUID("6f0f3c1e-5f0a-4c62-9d55-0a4b8f0f3b11")
_UNSAFE = re.compile(r"[^A-Za-z0-9_]+")  # governed_sql accepts plain names only
# "data" is the query engine's name for a file's table; "file_…" is how it names whole uploads.
_RESERVED = re.compile(r"^(data|file_.*|sheet_\d+_.*)$", re.I)
_DATA_FILE = re.compile(r"\.(csv|tsv|xlsx?|parquet|json)$", re.I)
_FLAT = {"file", "google_sheets", "api"}  # with one table, the engine calls it "data"
_UNLINKABLE = {"knowledge_base", "cube"}


class LinkError(ValueError):
    """Why these sources can't be asked together, in words for the person."""


class Member(NamedTuple):
    source: str
    table: str  # as a query on the source names it
    schema: Optional[str] = None


def is_linked(source: Any) -> bool:
    get = source.get if isinstance(source, dict) else lambda k: getattr(source, k, None)
    return str(get("format") or "").lower() == FORMAT


def members(source: Any) -> Dict[str, Member]:
    """{table in the set: where it lives}."""
    schema = (
        source.get("schema")
        if isinstance(source, dict)
        else getattr(source, "schema", None)
    )
    linked = (schema or {}).get("linked_tables") if isinstance(schema, dict) else None
    return {
        str(name): Member(str(m["source"]), str(m["table"]), m.get("schema"))
        for name, m in (linked or {}).items()
    }


def member_ids(source: Any) -> List[str]:
    return list(dict.fromkeys(m.source for m in members(source).values()))


def table_name(label: str, taken: Set[str]) -> str:
    """A table name from a source or table name: letters, digits and _, unique whatever the case."""
    base = _UNSAFE.sub("_", label).strip("_")[:100] or "table"
    if base[0].isdigit() or _RESERVED.match(base):
        base = f"t_{base}"
    name, n = base, 2
    while name.lower() in taken:
        name, n = f"{base}_{n}", n + 1
    taken.add(name.lower())
    return name


# ---------------------------------------------------------------- building the set


def merged_schema(sources: Sequence[Dict[str, Any]]) -> Dict[str, Any]:
    """One schema over every source's tables, with what people wrote about their columns kept under the new names."""
    from src.modules.data.services.pii_policy import columns_from_pii_policy
    from src.modules.data.understanding.facts import tables_of

    tables: List[Dict[str, Any]] = []
    linked: Dict[str, Dict[str, Any]] = {}
    meaning: Dict[str, Any] = {
        "column_roles": {},
        "column_descriptions": {},
        "personal_columns": [],
    }
    taken: Set[str] = set()
    for source in sources:
        schema = source.get("schema") if isinstance(source.get("schema"), dict) else {}
        title = _DATA_FILE.sub("", str(source.get("name") or "")) or "table"
        found = [t for t in tables_of(schema, title) if t.get("columns")]
        flat = len(found) == 1 and str(source.get("type") or "").lower() in _FLAT
        bm = schema.get("business_metadata") or {}
        private = {c.lower() for c in columns_from_pii_policy(schema)}
        for t in found:
            own = "data" if flat else t["name"]
            bare = str(t["name"]).split(".")[-1]
            label = title if flat else bare
            name = (
                table_name(label, taken)
                if flat or label.lower() not in taken
                else table_name(f"{title}_{label}", taken)
            )
            keep = {
                k: t[k]
                for k in ("columns", "row_count", "rowCount", "description")
                if t.get(k) is not None
            }
            tables.append({**keep, "name": name})
            linked[name] = {
                "source": str(source["id"]),
                "table": own,
                **({"schema": t["schema"]} if t.get("schema") else {}),
            }
            for kind in ("column_roles", "column_descriptions"):
                for key, value in (bm.get(kind) or {}).items():
                    table, _, column = str(key).rpartition(".")
                    if (not table and len(found) == 1) or table.lower() == bare.lower():
                        meaning[kind][f"{name}.{column}"] = value
            for c in t["columns"]:
                column = str((c.get("name") if isinstance(c, dict) else c) or "")
                if column.lower() in private:
                    meaning["personal_columns"].append(f"{name}.{column}")
    if not tables:
        raise LinkError(
            "These data sources have no tables to ask about yet. Refresh them and try again."
        )
    return {
        "tables": tables,
        "linked_tables": linked,
        "business_metadata": meaning,
        "duckdb_tables": {t["name"]: t["name"] for t in tables},
        "storage": {
            "format": "duckdb"
        },  # several typed tables under their own names, as in a DuckDB file
    }


def _signature(sources: Sequence[Dict[str, Any]], schema: Dict[str, Any]) -> str:
    seen = [
        [s["id"], s.get("name"), s.get("row_count"), s.get("file_path")]
        for s in sources
    ]
    return hashlib.sha256(
        json.dumps([seen, schema], sort_keys=True, default=str).encode()
    ).hexdigest()


def _title(sources: Sequence[Dict[str, Any]]) -> str:
    names = [str(s.get("name") or "") for s in sources]
    return ", ".join(names) if len(names) <= 3 else f"{names[0]} + {len(names) - 1}"


async def _member_source(caller: Any, source_id: str) -> Dict[str, Any]:
    """A source the caller may query, with its tables."""
    from src.modules.data.services.data_connectivity_service import (
        DataConnectivityService,
    )
    from src.modules.data.services.governed_sql import load_source_for
    from src.modules.data.understanding.facts import tables_of

    source = await load_source_for(caller, source_id)
    if is_linked(source) or str(source.get("type") or "").lower() in _UNLINKABLE:
        raise LinkError(
            f"{source.get('name')} can't be asked together with other data sources."
        )
    if not tables_of(source.get("schema")):
        live = await DataConnectivityService().get_database_schema(source_id)
        if live.get("success") and isinstance(live.get("schema"), dict):
            source = {**source, "schema": live["schema"]}
    return source


async def link(
    caller: Any, source_ids: Sequence[str], project_id: Optional[str]
) -> str:
    """The id to ask these sources by: the source itself for one, their linked source for several (made on first use,
    brought up to date when a member changed). The caller must be allowed to query every member.
    """
    from sqlalchemy import select
    from sqlalchemy.dialects.postgresql import insert

    from src.db.session import async_session
    from src.modules.data.models import DataSource
    from src.modules.data.services.project_scope import ensure_source_in_project
    from src.modules.data.understanding.service import queue_understanding

    ids = list(
        dict.fromkeys(str(i).strip() for i in source_ids if str(i or "").strip())
    )
    if len(ids) > MAX_SOURCES:
        raise LinkError(f"Ask up to {MAX_SOURCES} data sources at a time.")
    if len(ids) < 2:
        if not ids:
            raise LinkError("Choose a data source.")
        return ids[0]
    sources = [await _member_source(caller, i) for i in ids]
    project = project_id or sources[0].get("project_id")
    async with async_session() as db:
        for i in ids:
            await ensure_source_in_project(db, i, project)

    sources.sort(
        key=lambda s: (str(s.get("name") or "").lower(), str(s["id"]))
    )  # ticked in any order, the same set
    schema = merged_schema(sources)
    signature = _signature(sources, schema)
    key = f"{caller.organization_id}:{project}:{caller.user_id}:{','.join(sorted(ids))}"
    linked_id = str(uuid.uuid5(_NAMESPACE, key))
    values = {
        "name": _title(sources),
        "schema": {**schema, "signature": signature},
        "row_count": sum(int(s.get("row_count") or 0) for s in sources),
    }
    async with async_session() as db:
        row = (
            await db.execute(select(DataSource).where(DataSource.id == linked_id))
        ).scalar_one_or_none()
        if row is not None and (row.schema or {}).get("signature") == signature:
            return linked_id
        before = (row.schema or {}) if row is not None else {}
        if (
            before.get("understanding")
            and before.get("linked_tables") == schema["linked_tables"]
        ):
            # The same tables with newer rows or notes: what was read stays in use while it is read again.
            values["schema"]["understanding"] = before["understanding"]
        new = insert(DataSource).values(
            id=linked_id,
            type="file",
            format=FORMAT,
            is_active=False,
            user_id=uuid.UUID(str(caller.user_id)),
            project_id=uuid.UUID(str(project)) if project else None,
            organization_id=(
                uuid.UUID(str(caller.organization_id))
                if caller.organization_id
                else None
            ),
            **values,
        )
        await db.execute(
            new.on_conflict_do_update(index_elements=[DataSource.id], set_=values)
        )
        await db.commit()
    await queue_understanding(
        linked_id, "connected", defer_seconds=0, inline_fallback=True
    )
    return linked_id


async def wait_until_ready(source_id: str) -> None:
    """Let a new set's first pass finish (what its codes mean, how its tables join): asked before that, "written off"
    means nothing to the model. Never raises, and gives up after a while: the set can be asked without it.
    """
    from src.modules.data.understanding.service import (
        _load,
        run_understanding,
        understanding_of,
    )

    loop = asyncio.get_running_loop()
    began = loop.time()
    try:
        while loop.time() - began < READY_SECONDS:
            row = await _load(source_id)
            if row is None or not is_linked(row):
                return
            state = understanding_of(row.schema)
            if state.get("finished_at"):
                return
            if not state.get("started_at") and loop.time() - began > WORKER_SECONDS:
                left = READY_SECONDS - (loop.time() - began)
                await asyncio.wait_for(run_understanding(source_id), timeout=left)
                return
            await asyncio.sleep(0.5)
    except Exception as exc:  # noqa: BLE001 - asked without it
        logger.info("Linked source %s asked before it was read: %s", source_id, exc)


async def for_question(
    caller: Any, source_ids: Sequence[str], project_id: Optional[str]
) -> str:
    """``link``, ready to be asked."""
    source_id = await link(caller, source_ids, project_id)
    if len(set(source_ids)) > 1:
        await wait_until_ready(source_id)
    return source_id


# ---------------------------------------------------------------- running a query


def _failed(message: str) -> Dict[str, Any]:
    return {
        "success": False,
        "error": message,
        "data": [],
        "columns": [],
        "row_count": 0,
    }


def _as_table(rows: List[Dict[str, Any]], columns: Sequence[str]) -> Any:
    import pyarrow as pa

    out = {}
    for c in columns:
        values = [r.get(c) for r in rows]
        try:
            out[c] = pa.array(values)
        except (
            pa.ArrowInvalid,
            pa.ArrowTypeError,
            pa.ArrowNotImplementedError,
            OverflowError,
        ):
            out[c] = pa.array(
                [None if v is None else str(v) for v in values], pa.string()
            )
    return pa.table(out)


def _typed(
    con: Any,
    name: str,
    rows: List[Dict[str, Any]],
    columns: Sequence[str],
    types: Dict[str, str],
) -> None:
    """Register rows as table ``name``. Dates and numbers a driver returned as text get their declared type back,
    unless a value wouldn't survive it."""
    from src.modules.data.understanding.facts import _NUMERIC

    def q(n: str) -> str:
        return '"' + n.replace('"', '""') + '"'

    table = _as_table(rows, columns)
    con.register("_incoming", table)
    picked = []
    for c in columns:
        declared, kind = types.get(c.lower(), ""), str(table.schema.field(c).type)
        want = None
        if kind == "null":
            want = "VARCHAR"
            if re.search(r"date|time", declared, re.I):
                want = "TIMESTAMP"
            elif _NUMERIC.search(declared):
                want = "DOUBLE"
        elif kind == "string":
            if re.fullmatch(r"date(32)?", declared.strip(), re.I):
                want = "DATE"
            elif re.search(r"timestamp|datetime", declared, re.I):
                want = "TIMESTAMP"
            elif _NUMERIC.search(declared):
                want = "DOUBLE"
            if want:
                lost = con.execute(
                    f"SELECT COUNT(*) FROM _incoming WHERE {q(c)} IS NOT NULL AND TRY_CAST({q(c)} AS {want}) IS NULL"
                ).fetchone()[0]
                want = None if lost else want
        picked.append(f"CAST({q(c)} AS {want}) AS {q(c)}" if want else q(c))
    con.execute(f"CREATE TABLE {q(name)} AS SELECT {', '.join(picked)} FROM _incoming")
    con.unregister("_incoming")


async def execute(
    service: Any,
    query: str,
    source: Dict[str, Any],
    identity: Any,
    max_rows: Optional[int] = None,
) -> Dict[str, Any]:
    """Run ``query`` (DuckDB SQL over the set's tables) as ``identity``. Answers like ``execute_query``."""
    import sqlglot
    from sqlglot import exp

    from src.modules.data.services import multi_engine_query_service as M
    from src.modules.data.services.data_connectivity_service import (
        DataConnectivityService,
    )
    from src.modules.data.services.query_routing import (
        LakehouseNotReady,
        resolve_query_source,
    )
    from src.modules.data.services.sql_engines import dialect_of
    from src.modules.data.understanding.facts import column_name, column_type, tables_of
    from src.shared.duckdb_conn import connect
    from src.shared.sql_guard import lock_duckdb

    refused = M.check_sql_read_only_safety(query, "duckdb")
    if refused:
        return _failed(refused)
    query = M.cast_date_trunc_args_for_duckdb(query)
    try:
        tree = sqlglot.parse_one(query, read="duckdb")
    except Exception as exc:  # noqa: BLE001 - the parser's own words say where
        return _failed(f"The query could not be read: {exc}")

    where = {name.lower(): (name, m) for name, m in members(source).items()}
    ctes = {c.alias_or_name.lower() for c in tree.find_all(exp.CTE)}
    refs: List[Any] = []
    for node in tree.find_all(exp.Table):
        if not isinstance(node.this, exp.Identifier):
            return _failed(
                "Read-only mode: queries can only use this data source's own tables."
            )
        if node.name.lower() in ctes and node.name.lower() not in where:
            continue
        if node.name.lower() not in where:
            known = ", ".join(name for name, _ in where.values())
            return _failed(
                f"Table {node.name} is not in the chosen data. Its tables are: {known}."
            )
        refs.append(node)
    if ctes & set(where):
        return _failed("Give each WITH block a name that isn't one of the tables.")
    needed = {node.name.lower() for node in refs}

    loader = DataConnectivityService()
    sources: Dict[str, Dict[str, Any]] = {}
    for sid in dict.fromkeys(where[n][1].source for n in needed):
        member = await loader.get_data_source_by_id(sid)
        if not member:
            return _failed(
                "One of the chosen data sources was removed. Choose the data again."
            )
        sources[sid] = member

    def in_member(m: Member) -> Any:
        parts = m.table.split(".")
        db = parts[-2] if len(parts) > 1 else m.schema
        return exp.table_(parts[-1], db=db or None, quoted=True)

    if len(sources) == 1:
        sid, member = next(iter(sources.items()))
        for node in refs:
            name, m = where[node.name.lower()]
            table = in_member(m)
            table.set(
                "alias",
                node.args.get("alias")
                or exp.TableAlias(this=exp.to_identifier(name, quoted=True)),
            )
            for key in ("joins", "pivots", "sample"):
                if node.args.get(key):
                    table.set(key, node.args[key])
            node.replace(table)
        try:
            dialect = dialect_of(await resolve_query_source(member))
        except LakehouseNotReady:
            dialect = None  # the member's own run says why
        return await service.execute_query(
            tree.sql(dialect=dialect or "duckdb"),
            member,
            identity=identity,
            max_rows=max_rows,
        )

    # Only the columns the query names are read (all of them when it says *).
    everything = any(
        not isinstance(s.parent, exp.Count) for s in tree.find_all(exp.Star)
    )
    named = {c.name.lower() for c in tree.find_all(exp.Column)}
    named |= {
        i.name.lower()
        for j in tree.find_all(exp.Join)
        for i in j.args.get("using") or []
    }
    described = {str(t["name"]).lower(): t for t in tables_of(source.get("schema"))}

    async def read(low: str) -> Any:
        name, m = where[low]
        cols = {
            str(column_name(c)): column_type(c)
            for c in described.get(low, {}).get("columns") or []
            if column_name(c)
        }
        pick = [c for c in cols if everything or c.lower() in named] or list(cols)[:1]
        sql = exp.select(*[exp.column(c, quoted=True) for c in pick]).from_(
            in_member(m)
        )
        member = sources[m.source]
        got = await service.execute_query(
            sql.sql(dialect=dialect_of(await resolve_query_source(member)) or "duckdb"),
            member,
            identity=identity,
            max_rows=M.BULK_ROW_LIMIT_CAP,
        )
        return name, got, {c.lower(): t for c, t in cols.items()}

    try:
        parts = await asyncio.gather(*[read(n) for n in sorted(needed)])
    except LakehouseNotReady:
        return _failed(
            "One of the chosen data sources is still being prepared. Try again shortly."
        )
    for name, got, _ in parts:
        if not got.get("success"):
            return _failed(f"{name}: {got.get('error')}")
        if got.get(
            "row_cap"
        ):  # part of a table would give a wrong answer, not a partial one
            return _failed(
                f"{name} has more than {M.BULK_ROW_LIMIT_CAP:,} rows, too many to combine with other data "
                "sources. Ask about it alone, or prepare a smaller table first."
            )

    cap = min(int(max_rows), M.BULK_ROW_LIMIT_CAP) if max_rows else M.HARD_ROW_LIMIT_CAP
    asked = M.own_row_limit(query, "duckdb")
    for node in refs:
        node.set("db", None)
        node.set("catalog", None)
    final = M.cap_query_row_limit(tree.sql(dialect="duckdb"), "duckdb", cap=cap)
    con = connect(":memory:")
    try:

        def load() -> None:
            for name, got, types in parts:
                rows = got.get("data") or []
                cols = [
                    c.get("name") if isinstance(c, dict) else c
                    for c in got.get("columns") or []
                ]
                _typed(con, name, rows, cols or [c for c in types], types)
            lock_duckdb(con)

        await asyncio.to_thread(load)
        rows = await M._execute_duckdb_with_timeout(con, final)
        columns = [d[0] for d in con.description or []]
    except (
        Exception
    ) as exc:  # noqa: BLE001 - the engine's message is what gets the query corrected
        return _failed(str(exc))
    finally:
        con.close()
    result = {
        "success": True,
        "data": [dict(zip(columns, r)) for r in rows],
        "columns": columns,
        "row_count": len(rows),
        "engine": "linked",
    }
    if any(got.get("rls_applied") for _, got, _ in parts):
        result["rls_applied"] = True
    M.mark_row_cap(result, asked, cap)
    return result
