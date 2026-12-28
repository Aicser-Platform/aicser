"""Running the understanding pass and keeping its result.

The result lives in the connection's schema under ``understanding`` (next to ``business_metadata``, which
schema refreshes keep). Every write takes the row lock and changes only its own keys, so a refresh and
this pass never overwrite each other. Each step stands alone: one that fails is left out of the
result, never the whole pass. Steps that need the enterprise edition (the starter metrics model,
suggested descriptions and checks) are reached through ``src.modules.*`` and skipped in Community.

Security: the pass acts as the connection's owner (their row security applies to the queries it runs)
and AI it uses is billed and governed for that owner; only column names, types and counts are sent to a
model, never row values. A table inherits meaning only from a source in the same organization.
Scale: it runs in the background, one queued pass per connection at a time (the job id dedupes, a short
delay folds bursts of triggers into one), with caps on how many tables and joins each step looks at.
"""

from __future__ import annotations

import asyncio
import importlib
import logging
import os
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Sequence

from sqlalchemy import select, text
from sqlalchemy.orm.attributes import flag_modified

from src.core.edition import is_ee_enabled
from src.modules.data.services import linked_sources
from src.modules.data.understanding import facts

logger = logging.getLogger(__name__)

JOB = "understand_data"
VERSION = 1
REASONS = ("connected", "uploaded", "refreshed", "derived", "manual", "sample")
MAX_JOIN_CHECKS = 25
WEAK_MATCH = 0.5  # fewer keys than this found on the other side: the join is kept off until someone looks
MAX_PEER_FILES = 20
MAX_DESCRIBED_TABLES = 12
MAX_CHECKED_TABLES = 3
STEP_TIMEOUT = float(os.getenv("UNDERSTANDING_STEP_TIMEOUT", "60"))
MAX_PENDING_DESCRIPTIONS = 400
VALUES_SECONDS = float(os.getenv("UNDERSTANDING_VALUES_SECONDS", "120"))

_local_runs: set = set()
_local_slots = asyncio.Semaphore(2)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------- queueing


async def queue_understanding(data_source_id: Any, reason: str = "connected", *, defer_seconds: int = 2,
                              inline_fallback: bool = False) -> None:
    """Ask for a pass on this connection. Never raises: the connection works without it. Automatic triggers only
    queue (like every background job); ``inline_fallback`` (a person pressing "Check again") runs it in this
    process when no queue is reachable, a couple at a time."""
    ds = str(data_source_id or "").strip()
    if not ds:
        return
    reason = reason if reason in REASONS else "manual"
    try:
        from arq import create_pool
        from arq.connections import RedisSettings

        from src.shared.jobs.client import REDIS_URL

        settings = RedisSettings.from_dsn(REDIS_URL)
        settings.conn_retries = 0  # no queue answers at once: an upload or connect never waits on it
        settings.conn_timeout = 2
        redis = await create_pool(settings)
        try:
            # None means a pass is already queued or running for this connection: it reads the latest state.
            await redis.enqueue_job(JOB, data_source_id=ds, reason=reason, _job_id=f"understand:{ds}",
                                    _defer_by=defer_seconds)
        finally:
            await redis.aclose()
        return
    except Exception as exc:  # noqa: BLE001 - no queue reachable
        if not inline_fallback:
            logger.info("Understanding not queued for %s: %s", ds, exc)
            return
        logger.info("Understanding runs in-process for %s: %s", ds, exc)
    if ds in _local_runs:
        return
    _local_runs.add(ds)

    async def _run() -> None:
        try:
            await asyncio.sleep(defer_seconds)
            async with _local_slots:
                await run_understanding(ds, reason)
        except Exception:  # noqa: BLE001
            logger.exception("Understanding failed for %s", ds)
        finally:
            _local_runs.discard(ds)

    asyncio.get_running_loop().create_task(_run())


async def record_origin(data_source_id: str, origin: Dict[str, Any]) -> None:
    """Say which table a saved result was built from (``{data_source_id, table, recipe_id?}``), so it inherits that
    table's meaning, then queue a pass."""
    if not data_source_id or not isinstance(origin, dict) or not origin.get("data_source_id"):
        return
    keep = {k: str(origin[k]) for k in ("data_source_id", "table", "recipe_id") if origin.get(k)}

    def change(schema: Dict[str, Any]) -> Dict[str, Any]:
        schema["derived_from"] = keep
        return schema

    await _update_schema(str(data_source_id), change)
    await queue_understanding(data_source_id, "derived")


# ---------------------------------------------------------------- storage


async def _update_schema(data_source_id: str, change: Callable[[Dict[str, Any]], Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Apply ``change`` to the stored schema under the row lock; returns the new schema."""
    from src.db.session import async_session
    from src.modules.data.models import DataSource

    async with async_session() as db:
        row = (await db.execute(select(DataSource).where(DataSource.id == str(data_source_id)).with_for_update())).scalar_one_or_none()
        if row is None:
            return None
        schema = dict(row.schema) if isinstance(row.schema, dict) else {}
        schema = change(schema)
        row.schema = schema
        flag_modified(row, "schema")
        await db.commit()
        return schema


def _set_understanding(patch: Dict[str, Any]) -> Callable[[Dict[str, Any]], Dict[str, Any]]:
    def change(schema: Dict[str, Any]) -> Dict[str, Any]:
        schema["understanding"] = {**(schema.get("understanding") or {}), **patch, "version": VERSION}
        return schema

    return change


async def _load(data_source_id: str):
    from src.db.session import async_session
    from src.modules.data.models import DataSource

    async with async_session() as db:
        return (await db.execute(select(DataSource).where(DataSource.id == str(data_source_id)))).scalar_one_or_none()


async def _metrics(data_source_id: str) -> List[tuple]:
    from src.db.session import async_session

    try:
        async with async_session() as db:
            rows = (await db.execute(text(
                "SELECT name, COALESCE(expression, '') FROM semantic_metrics WHERE data_source_id = :d AND is_active = true"),
                {"d": data_source_id})).all()
        return [(r[0], r[1]) for r in rows]
    except Exception:  # noqa: BLE001 - Community without the semantic tables
        return []


# ---------------------------------------------------------------- the pass


async def run_understanding(data_source_id: str, reason: str = "connected") -> Dict[str, Any]:
    ds = await _load(data_source_id)
    for _ in range(3):  # queued from inside the request that creates it: give that request time to commit
        if ds is not None:
            break
        await asyncio.sleep(2)
        ds = await _load(data_source_id)
    linked = ds is not None and linked_sources.is_linked(ds)
    if ds is None or (ds.is_active is False and not linked):
        return {"skipped": "not found"}
    from src.shared.llm_principal import act_for_source

    await act_for_source(data_source_id)
    stored = dict(ds.schema) if isinstance(ds.schema, dict) else {}
    previous = stored.get("understanding") if isinstance(stored.get("understanding"), dict) else {}
    first_pass = not previous.get("finished_at")
    await _update_schema(data_source_id, _set_understanding({"status": "working", "reason": reason, "started_at": _now()}))
    result: Dict[str, Any] = {"reason": reason}
    try:
        schema = await _detection_schema(ds)
        tables = facts.tables_of(schema, ds.name or "data")
        seen = facts.inventory(tables)
        result["found"] = {"tables": len(tables), "columns": sum(len(t.get("columns") or []) for t in tables)}
        result["changes"] = facts.schema_changes(previous.get("seen"), seen, await _metrics(data_source_id))

        meaning = await _meaning_step(ds, stored, tables)
        result.update(meaning)

        result.update(await _values_step(ds, stored, tables, previous))  # first: joins use the keys it finds
        result["joins"] = await _step("joins", _joins_step(ds, tables, result.get("keys") or []), [])
        if is_ee_enabled() and not linked:  # each member of a linked source has its own metrics and suggestions
            new_tables = None if first_pass else set((result["changes"] or {}).get("tables_added") or [])
            result["model"] = await _step("model", _model_step(ds, schema, tables, new_tables, first_pass), None)
            descs = await _step("descriptions", _descriptions_step(ds, stored, tables, new_tables), {})
            pending = {**(previous.get("descriptions") or {}), **descs} if not first_pass else descs
            result["descriptions"] = dict(list(pending.items())[:MAX_PENDING_DESCRIPTIONS])
            result["checks"] = await _step("checks", _checks_step(ds, tables, new_tables, result["joins"]),
                                           previous.get("checks") or [])
            await _warm_classifier(data_source_id)
        result.update({"status": "ready", "seen": seen, "finished_at": _now()})
    except Exception as exc:  # noqa: BLE001 - a broken pass says so; the connection itself is fine
        logger.exception("Understanding pass failed for %s", data_source_id)
        result.update({"status": "failed", "finished_at": _now(), "error": type(exc).__name__})
    await _update_schema(data_source_id, _set_understanding(result))
    return result


async def _step(name: str, work, fallback):
    try:
        return await asyncio.wait_for(work, timeout=STEP_TIMEOUT)
    except Exception as exc:  # noqa: BLE001 - each step stands alone
        logger.info("Understanding step %s skipped: %s", name, exc)
        return fallback


async def _detection_schema(ds) -> Dict[str, Any]:
    from src.modules.data.model_service import _schema_for_detection

    return facts.as_table_schema(await _schema_for_detection(ds), ds.name or "data")


async def _meaning_step(ds, stored: Dict[str, Any], tables: Sequence[Dict[str, Any]]) -> Dict[str, Any]:
    """Roles, personal data and what a derived table inherits, written in one locked update."""
    from src.modules.data.services.pii_policy import classify_pii_columns, columns_from_pii_policy, pii_policy_is_fresh
    from src.modules.data.services.pii_settings import is_pii_detection_enabled

    bm = dict(stored.get("business_metadata") or {})
    roles = facts.guess_roles(tables, bm.get("column_roles") or {})
    inherited, parent_name = await _inherited(ds, stored, tables, bm)
    policy = None
    if is_pii_detection_enabled() and not pii_policy_is_fresh(stored):
        policy = classify_pii_columns(facts.as_table_schema(stored, ds.name or "data"))
        # The freshness fingerprint is of the stored schema, so the next read sees this policy as current.
        from src.modules.data.services.pii_policy import schema_column_fingerprint

        policy["fingerprint"] = schema_column_fingerprint(stored)

    def change(schema: Dict[str, Any]) -> Dict[str, Any]:
        from src.modules.data.services.business_metadata import merge_column_meaning

        current = dict(schema.get("business_metadata") or {})
        have = {str(k).lower() for k in (current.get("column_roles") or {})}
        current["column_roles"] = {**(current.get("column_roles") or {}),
                                   **{k: v for k, v in roles.items() if k.lower() not in have}}
        if inherited:
            keep = {}
            for col, m in inherited.items():
                keep[col] = {"description": m.get("description") or facts._entry(current.get("column_descriptions"), col) or "",
                             "role": m.get("role") or facts._entry(current.get("column_roles"), col),
                             "personal": bool(m.get("personal")) or col.lower() in
                             {str(p).lower() for p in current.get("personal_columns") or []}}
            current = merge_column_meaning(current, keep)
        schema["business_metadata"] = current
        if policy is not None:
            schema["pii_policy"] = policy
        return schema

    changed = bool(roles or inherited or policy is not None)
    schema = await _update_schema(str(ds.id), change) if changed else stored
    if changed and schema is not None:
        await _refresh_caches(str(ds.id), schema)
    personal = sorted(set(columns_from_pii_policy(schema or {})))
    out: Dict[str, Any] = {"roles_guessed": len(roles), "personal": personal[:100], "personal_count": len(personal)}
    if inherited:
        out["inherited"] = {"from": parent_name, "columns": len(inherited),
                            "personal": sum(1 for m in inherited.values() if m.get("personal"))}
    return out


async def _refresh_caches(data_source_id: str, schema: Dict[str, Any]) -> None:
    from src.db.session import async_session
    from src.modules.data.services.business_metadata import refresh_after_metadata_change, sync_dimension_types

    try:
        async with async_session() as db:
            await sync_dimension_types(db, data_source_id, (schema.get("business_metadata") or {}).get("column_roles") or {})
            await refresh_after_metadata_change(db, data_source_id, schema)
    except Exception as exc:  # noqa: BLE001
        logger.info("Caches not refreshed after understanding %s: %s", data_source_id, exc)


def _origins(stored: Dict[str, Any], tables: Sequence[Dict[str, Any]]) -> tuple:
    """(parent connection id, [(own table or None, parent table, recipe id)]) from where this connection says it
    came from: ``prepared_from`` (a Prepare clean copy, one link per table) or ``derived_from`` (a saved result)."""
    prepared = stored.get("prepared_from")
    if isinstance(prepared, dict) and prepared.get("data_source_id"):
        links = prepared.get("tables") if isinstance(prepared.get("tables"), dict) else {}
        pairs = []
        for t in tables:
            link = links.get(t["name"])
            if isinstance(link, dict):
                pairs.append((t["name"], str(link.get("source_table") or t["name"]), link.get("recipe_id")))
        return str(prepared["data_source_id"]), pairs
    derived = stored.get("derived_from")
    if isinstance(derived, dict) and derived.get("data_source_id"):
        own = tables[0]["name"] if len(tables) == 1 else None
        return str(derived["data_source_id"]), [(own, str(derived.get("table") or ""), derived.get("recipe_id"))]
    return None, []


async def _inherited(ds, stored: Dict[str, Any], tables: Sequence[Dict[str, Any]], own_bm: Dict[str, Any]):
    """What this connection's tables take from the tables they were built from."""
    parent_id, pairs = _origins(stored, tables)
    if not parent_id or not pairs:
        return {}, None
    parent = await _load(parent_id)
    if parent is None or str(parent.organization_id or "") != str(ds.organization_id or ""):
        return {}, None
    from src.modules.data.services.pii_policy import columns_from_pii_policy

    parent_schema = dict(parent.schema) if isinstance(parent.schema, dict) else {}
    parent_tables = facts.tables_of(parent_schema, parent.name or "data")
    by_name = {str(t["name"]).split(".")[-1].lower(): t for t in parent_tables}
    own_by_name = {t["name"]: t for t in tables}
    single_out = len(tables) == 1
    sources: Dict[str, List[str]] = {}
    for own_table, parent_table, recipe_id in pairs:
        ptable = by_name.get(parent_table.split(".")[-1].lower()) or (parent_tables[0] if len(parent_tables) == 1 else None)
        if ptable is None and not parent_table and parent_tables:
            # Rows read by a query (no single table): columns match by name across the source's tables.
            ptable = {"name": "", "columns": [c for t in parent_tables for c in t.get("columns") or []]}
        otable = own_by_name.get(own_table) if own_table else (tables[0] if single_out else None)
        if ptable is None or otable is None:
            continue
        parent_cols = {facts.column_name(c): facts.column_type(c) for c in ptable.get("columns") or [] if facts.column_name(c)}
        own_cols = [facts.column_name(c) for c in otable.get("columns") or [] if facts.column_name(c)]
        mapping = await _column_sources(recipe_id, parent_cols, own_cols)
        sources.update(facts.qualify(mapping, None if single_out else otable["name"],
                                     None if len(parent_tables) == 1 or not ptable["name"] else str(ptable["name"])))
    meaning = facts.inherited_meaning(parent_schema.get("business_metadata") or {}, columns_from_pii_policy(parent_schema),
                                      sources, own_bm)
    return meaning, parent.name


async def _column_sources(recipe_id: Any, parent_cols: Dict[str, str], own_cols: List[str]) -> Dict[str, List[str]]:
    """Output column -> parent columns: traced through a Prepare recipe's steps when it can be, else by name."""
    by_name = facts.same_name_sources(own_cols, parent_cols)
    if recipe_id and is_ee_enabled():
        try:
            from src.db.session import async_session
            from src.modules.prep.models import PrepRecipe

            async with async_session() as db:
                recipe = await db.get(PrepRecipe, uuid.UUID(str(recipe_id)))
            if recipe is not None:
                lineage = importlib.import_module("src.modules.catalog.column_lineage")
                traced = await asyncio.to_thread(lineage.recipe_column_sources, list(recipe.steps or []), parent_cols)
                own = set(own_cols)
                mapped = {c: list(v) for c, v in (traced.get("columns") or {}).items() if c in own and v}
                # Columns past a step that can't be traced fall back to their name.
                return {**by_name, **mapped}
        except Exception as exc:  # noqa: BLE001
            logger.info("Recipe lineage not traced for inheritance: %s", exc)
    return by_name


async def _joins_step(ds, tables: Sequence[Dict[str, Any]] = (), keys: Sequence[str] = ()) -> List[Dict[str, Any]]:
    """Find joins (with other files in the project for a file), check the new ones against the data, turn round one
    that only holds the other way, and keep a weak or row-multiplying one off until someone looks."""
    from src.db.session import async_session
    from src.modules.data.model_service import DataModelService
    from src.modules.data.models import DataModelRelationship

    sid = str(ds.id)
    peers: List[str] = []
    if str(ds.type or "") == "file" and ds.project_id and not linked_sources.is_linked(ds):
        async with async_session() as db:
            rows = (await db.execute(text(
                "SELECT CAST(id AS text) FROM data_sources WHERE CAST(project_id AS text) = :p AND type = 'file' "
                "AND is_active = true AND CAST(id AS text) <> :d "
                "AND COALESCE(CAST(organization_id AS text), '') = :o ORDER BY created_at DESC LIMIT :n"),
                {"p": str(ds.project_id), "d": sid, "o": str(ds.organization_id or ""), "n": MAX_PEER_FILES})).all()
        peers = [r[0] for r in rows]
    async with async_session() as db:
        svc = DataModelService(db)
        before = {r["id"] for r in await svc.list_relationships(sid)}
        await svc.auto_detect_project(sid, [sid, *peers])
        by_key = facts.key_joins(tables, keys)
        if by_key:
            known = await svc.list_relationships(sid)
            pairs = {frozenset(((r["from_table"], r["from_column"]), (r["to_table"], r["to_column"]))) for r in known}
            await svc._persist_detected(sid, [
                j for j in by_key
                if frozenset(((j["from_table"], j["from_column"]), (j["to_table"], j["to_column"]))) not in pairs])
        await db.commit()
        after = await svc.list_relationships(sid)
    new = [r for r in after if r["id"] not in before][:MAX_JOIN_CHECKS]
    if not new:
        return []
    from src.modules.data.services.governed_sql import caller_for_user_id, load_source_for
    from src.modules.data.services.join_check import check_join

    caller = source = None
    if ds.user_id:
        try:
            caller = await caller_for_user_id(str(ds.user_id), str(ds.project_id) if ds.project_id else None)
            source = await load_source_for(caller, sid)
        except Exception as exc:  # noqa: BLE001 - joins stay, unchecked
            logger.info("Joins not checked for %s: %s", sid, exc)
    out: List[Dict[str, Any]] = []
    weak: List[str] = []
    turned: Dict[str, Dict[str, Any]] = {}
    for r in new:
        item = {"id": r["id"], "from": f"{r['from_table']}.{r['from_column']}", "to": f"{r['to_table']}.{r['to_column']}",
                "across": bool(r.get("to_data_source_id"))}
        if caller is not None and source is not None and not item["across"]:
            check = await _step("join check", check_join(caller, source, r["from_table"], r["from_column"],
                                                         r["to_table"], r["to_column"]), {})
            if check.get("to_unique") is False or (check.get("match_rate") or 0) < WEAK_MATCH:
                # Few loans have a dispute, but every dispute has its loan: the join runs from the disputes.
                back = await _step("join check", check_join(caller, source, r["to_table"], r["to_column"],
                                                            r["from_table"], r["from_column"]), {})
                if back.get("to_unique") and (back.get("match_rate") or 0) >= WEAK_MATCH:
                    check, turned[r["id"]] = back, r
                    item["from"], item["to"] = item["to"], item["from"]
            item.update({k: check[k] for k in ("match_rate", "to_unique", "warnings") if k in check})
            if check.get("match_rate") is not None and check["match_rate"] < WEAK_MATCH:
                weak.append(r["id"])
                item["kept_off"] = True
        out.append(item)
    for item in facts.multiplying_joins(out):  # both sides have their own way to the table that owns the key
        weak.append(item["id"])
        item["kept_off"] = True
    if turned:
        async with async_session() as db:
            for rel in (await db.execute(select(DataModelRelationship).where(
                    DataModelRelationship.id.in_([uuid.UUID(t) for t in turned])))).scalars().all():
                rel.from_table, rel.to_table = rel.to_table, rel.from_table
                rel.from_column, rel.to_column = rel.to_column, rel.from_column
            await db.commit()
    if weak:
        async with async_session() as db:
            for rel in (await db.execute(select(DataModelRelationship).where(
                    DataModelRelationship.id.in_([uuid.UUID(w) for w in weak])))).scalars().all():
                rel.is_active = False
            await db.commit()
    return out


async def _values_step(ds, stored: Dict[str, Any], tables, previous: Dict[str, Any]) -> Dict[str, Any]:
    """The stored codes of each short column, what they mean, and which columns identify rows (value_dictionary).
    Read as the owner, never personal or secured columns; a pass that can't read them keeps the last ones."""
    keep = {k: previous[k] for k in ("values", "identifiers", "keys", "complete_tables", "code_tables", "ranges")
            if k in previous}
    if not ds.user_id:
        return keep
    from src.modules.data.services import value_dictionary as V
    from src.modules.data.services.governed_sql import caller_for_user_id, load_source_for
    from src.modules.data.services.pii_policy import columns_from_pii_policy

    sid = str(ds.id)
    try:
        skip = {c.lower() for c in columns_from_pii_policy(stored)}
        for i in [sid, *linked_sources.member_ids(ds)]:  # a linked source keeps its members' policies
            skip |= await V._restricted_columns(i)
        caller = await caller_for_user_id(str(ds.user_id), str(ds.project_id) if ds.project_id else None)
        source = await load_source_for(caller, sid)
        found = await asyncio.wait_for(
            V.profile_values(caller, source, tables, skip, time.monotonic() + VALUES_SECONDS - 5),
            timeout=VALUES_SECONDS + 15)
    except Exception as exc:  # noqa: BLE001 - each step stands alone
        logger.info("Understanding step values skipped: %s", exc)
        return keep
    return found if (found.get("values") or found.get("identifiers") or found.get("keys")) else keep


async def _model_step(ds, schema: Dict[str, Any], tables, new_tables: Optional[set], first_pass: bool) -> Optional[Dict[str, Any]]:
    """The starter metrics model: on the first pass when the connection has none, later only for new tables (so a
    draft someone deleted doesn't come back)."""
    sid = str(ds.id)
    if first_pass:
        if await _metrics(sid):
            return None
        draft_schema = schema
    else:
        if not new_tables or schema.get("duckdb_tables"):
            return None
        draft_schema = {**schema, "tables": [t for t in tables if t["name"] in new_tables]}
    layer = importlib.import_module("src.modules.ai.services.semantic_layer_db").semantic_layer_db
    res = await layer.auto_generate_from_schema(data_source_id=sid, schema=draft_schema,
                                                project_id=str(ds.project_id) if ds.project_id else None)
    if not res.get("success"):
        return None
    return {"metrics": int(res.get("metrics_imported") or 0), "dimensions": int(res.get("dimensions_imported") or 0)}


async def _descriptions_step(ds, stored: Dict[str, Any], tables, new_tables: Optional[set]) -> Dict[str, str]:
    have = (stored.get("business_metadata") or {}).get("column_descriptions") or {}
    pick = [t for t in tables if new_tables is None or t["name"] in new_tables][:MAX_DESCRIBED_TABLES]
    if not pick:
        return {}
    describe = importlib.import_module("src.modules.ai.column_descriptions").suggest_descriptions
    return await describe(pick, have, single=len(tables) == 1, source_name=ds.name or "")


async def _checks_step(ds, tables, new_tables: Optional[set], joins: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Checks the data already passes, on the tables that matter most: join targets first, then new tables."""
    if not ds.user_id or not ds.organization_id:
        return []
    from src.db.session import async_session
    from src.modules.data.services.governed_sql import caller_for_user_id

    qt = importlib.import_module("src.modules.catalog.quality_tests")
    targets = [j["to"].rsplit(".", 1)[0] for j in joins if not j.get("across")]
    names = [t["name"] for t in tables if new_tables is None or t["name"] in new_tables]
    order = list(dict.fromkeys([n for n in targets if n in names] + names))[:MAX_CHECKED_TABLES]
    if not order:
        return []
    caller = await caller_for_user_id(str(ds.user_id), str(ds.project_id) if ds.project_id else None)
    out: List[Dict[str, Any]] = []
    for table in order:
        async with async_session() as db:
            existing = (await db.execute(select(qt.QualityTest).where(
                qt.QualityTest.data_source_id == str(ds.id), qt.QualityTest.table_name == table,
                qt.QualityTest.deleted_at.is_(None)))).scalars().all()
        found = await _step("checks on " + table, qt.suggest(caller, str(ds.id), table, list(existing)), [])
        out += [{"table": table, **s} for s in found[:8]]
    return out


async def _warm_classifier(data_source_id: str) -> None:
    """Ask's own column classification, ready before the first question instead of after it."""
    try:
        from src.shared.jobs.client import enqueue_job

        await enqueue_job("classify_data_source_columns", data_source_id=data_source_id,
                          _job_id=f"classify-columns:{data_source_id}")
    except Exception:  # noqa: BLE001
        pass


# ---------------------------------------------------------------- reading and acting on it


def needs_pass(schema: Any, name: str = "data") -> bool:
    """True when the tables or columns differ from what the last pass saw (or none ran): refreshes queue a pass
    only then, so reading a schema often costs nothing."""
    u = understanding_of(schema)
    if not u.get("finished_at"):
        return True
    return facts.inventory(facts.tables_of(schema, name)) != u.get("seen")


def understanding_of(schema: Any) -> Dict[str, Any]:
    u = schema.get("understanding") if isinstance(schema, dict) else None
    return dict(u) if isinstance(u, dict) else {}


async def accept(data_source_id: str, *, descriptions: Optional[List[str]] = None, dismiss_descriptions: bool = False,
                 checks_done: Optional[List[int]] = None, dismiss_checks: bool = False,
                 changes_seen: bool = False) -> Dict[str, Any]:
    """Accept suggested descriptions (``["*"]`` for all), drop the rest when asked, and clear checks that were added
    or dismissed and changes that were seen."""
    accepted: Dict[str, str] = {}

    def change(schema: Dict[str, Any]) -> Dict[str, Any]:
        u = understanding_of(schema)
        pending = dict(u.get("descriptions") or {})
        keys = list(pending) if descriptions == ["*"] else [k for k in descriptions or [] if k in pending]
        if keys:
            bm = dict(schema.get("business_metadata") or {})
            current = dict(bm.get("column_descriptions") or {})
            for k in keys:
                if not str(current.get(k) or "").strip():  # never over what someone wrote meanwhile
                    current[k] = pending[k]
                    accepted[k] = pending[k]
                pending.pop(k, None)
            bm["column_descriptions"] = current
            schema["business_metadata"] = bm
        u["descriptions"] = {} if dismiss_descriptions else pending
        checks = list(u.get("checks") or [])
        if dismiss_checks:
            checks = []
        elif checks_done:
            drop = {i for i in checks_done if isinstance(i, int)}
            checks = [c for i, c in enumerate(checks) if i not in drop]
        u["checks"] = checks
        if changes_seen:
            u["changes"] = None
        schema["understanding"] = u
        return schema

    schema = await _update_schema(data_source_id, change)
    if schema is None:
        return {}
    if accepted:
        await _refresh_caches(data_source_id, schema)
    return {"accepted": len(accepted), "understanding": understanding_of(schema)}
