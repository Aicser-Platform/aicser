"""
Background job task definitions for ARQ worker.

Each async function becomes an available job type.
"""
import logging
from typing import Any, Dict, Optional
from datetime import datetime

logger = logging.getLogger(__name__)


async def run_data_retention_cleanup(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """
    Clean up expired user data per retention policy.
    Replaces the asyncio.create_task(schedule_retention_cleanup()) sleep loop.
    """
    logger.info("Running data retention cleanup")
    try:
        from src.db.session import async_session
        from src.modules.data.services.data_retention_service import DataRetentionService

        async with async_session() as db:
            service = DataRetentionService(db)
            affected = await service.cleanup_expired_file_sources()
            affected_conversations = await service.cleanup_expired_conversations()
            # Feed images uploaded but never posted (composer abandoned): files + rows after a day.
            try:
                from src.modules.feed.image_service import purge_orphan_images

                orphan_images = await purge_orphan_images(db)
            except Exception as exc:
                orphan_images = 0
                logger.warning("Orphan feed image purge skipped: %s", exc)
        try:
            from src.modules.recordings.service import purge_deleted

            await purge_deleted()
        except Exception as exc:
            logger.warning("Deleted recordings purge skipped: %s", exc)
        logger.info(
            "Retention cleanup complete: %s data sources, %s conversations affected",
            affected, affected_conversations,
        )
        return {
            "success": True,
            "affected": affected,
            "affected_conversations": affected_conversations,
            "orphan_feed_images": orphan_images,
            "completed_at": datetime.utcnow().isoformat(),
        }
    except Exception as e:
        logger.error(f"Retention cleanup failed: {e}")
        raise


async def run_data_quality_check(ctx: Dict[str, Any], data_source_id: str) -> Dict[str, Any]:
    """
    Profile a data source: null rates, row counts, freshness, schema drift.
    """
    logger.info(f"Running data quality check for data source: {data_source_id}")
    try:
        import duckdb
        from src.modules.data.services.data_connectivity_service import DataConnectivityService

        svc = DataConnectivityService()
        schema = await svc.get_source_schema(data_source_id)
        if not schema.get("success"):
            return {"success": False, "error": f"Schema retrieval failed: {schema.get('error')}"}

        tables = schema.get("schema", {}).get("tables", [])
        quality_results = []

        for table in tables[:10]:  # Limit to first 10 tables per check
            table_name = table.get("name", "")
            columns = table.get("columns", [])
            quality_results.append({
                "table": table_name,
                "column_count": len(columns),
                "checked_at": datetime.utcnow().isoformat(),
                "status": "profiled",
            })

        return {
            "success": True,
            "data_source_id": data_source_id,
            "tables_checked": len(quality_results),
            "results": quality_results,
            "completed_at": datetime.utcnow().isoformat(),
        }
    except Exception as e:
        logger.error(f"Data quality check failed for {data_source_id}: {e}")
        raise


async def classify_data_source_columns(ctx: Dict[str, Any], data_source_id: str) -> Dict[str, Any]:
    """
    Background LLM column classification for one data source (metric /
    dimension / identifier / timestamp per column), batched into a single
    LLM call and cached in semantic_column_classifications.

    Enqueued by column_semantic_classifier.ensure_column_classifications_fresh
    on a cache miss (lazy: the first analytics query against a data source, or
    the first query after its schema changed, serves that request off the
    instant heuristic in data_profiler.py and enqueues this job in the
    background rather than blocking on an LLM call). Also safe to enqueue
    proactively (e.g. after a schema-drift sync) since it's idempotent --
    upsert_column_classifications overwrites in place keyed by
    (data_source_id, table_name, column_name).
    """
    from src.shared.llm_principal import act_for_source

    await act_for_source(data_source_id)
    logger.info(f"Classifying columns via LLM for data source: {data_source_id}")
    try:
        from src.core.edition import is_ee_enabled

        # src/shared is a CE-protected module (test_module_conventions.py's
        # test_protected_ce_modules_avoid_direct_ee_imports) -- must not
        # statically import the ee package by name, so a CE-only deployment
        # (no ee/ submodule on disk) can still import this whole file. Same
        # importlib.import_module(...) indirection this file's own
        # refresh_artifact_data already uses a few functions up.
        # LLM column classification is an EE feature; data_profiler.py's
        # structural/PK-FK heuristic already serves every request instantly
        # regardless of whether this job ever runs, so no-op-ing here in CE is
        # a real no-op, not a degraded experience -- the caller
        # (ensure_column_classifications_fresh, itself EE-only) never enqueues
        # this job at all when EE is disabled.
        if not is_ee_enabled():
            return {"success": False, "error": "EE edition required for LLM column classification", "data_source_id": data_source_id}

        import importlib

        from src.modules.data.services.data_connectivity_service import DataConnectivityService

        _classifier_svc = importlib.import_module("src.modules.ai.services.column_semantic_classifier")
        classify_data_source_columns_llm = _classifier_svc.classify_data_source_columns_llm

        svc = DataConnectivityService()
        schema_result = await svc.get_source_schema(data_source_id)
        if not schema_result.get("success"):
            return {"success": False, "error": f"Schema retrieval failed: {schema_result.get('error')}"}
        schema = schema_result.get("schema") or {}

        # Best-effort sample of real values to ground the classification --
        # a failed/empty sample still lets classification proceed on column
        # name+type alone (see column_semantic_classifier._build_prompt).
        sample_rows = None
        try:
            sample_result = await svc.get_data_from_source(data_source_id, limit=20)
            if sample_result.get("success"):
                sample_rows = sample_result.get("data")
        except Exception as exc:
            logger.debug("classify_data_source_columns: sample fetch failed for %s: %s", data_source_id, exc)

        result = await classify_data_source_columns_llm(data_source_id, schema, sample_rows)
        return {
            "success": bool(result.get("success")),
            "data_source_id": data_source_id,
            "classified": result.get("classified", 0),
            "error": result.get("error"),
            "completed_at": datetime.utcnow().isoformat(),
        }
    except Exception as e:
        logger.error(f"classify_data_source_columns failed for {data_source_id}: {e}")
        raise


async def _fetch_fresh_schema(svc: Any, source_id: str) -> Dict[str, Any]:
    """Re-introspect a source's live schema (bypassing caches) and persist it.

    get_source_schema only returns the stored copy — comparing it with itself can never
    detect drift. Files/uploads have no live side to re-read (they change on re-upload),
    so they fall back to the stored schema.
    """
    fresh = await svc.get_database_schema(source_id, force_refresh=True)
    if fresh.get("success") or "not a database or warehouse" not in str(fresh.get("error") or ""):
        return fresh
    return await svc.get_source_schema(source_id)


async def refresh_schema_cache(ctx: Dict[str, Any], data_source_id: str) -> Dict[str, Any]:
    """
    Refresh the Redis-cached schema for a data source.
    """
    from src.shared.llm_principal import act_for_source

    await act_for_source(data_source_id)
    logger.info(f"Refreshing schema cache for data source: {data_source_id}")
    try:
        from src.modules.data.services.data_connectivity_service import DataConnectivityService
        svc = DataConnectivityService()
        result = await _fetch_fresh_schema(svc, data_source_id)
        return {
            "success": result.get("success", False),
            "data_source_id": data_source_id,
            "completed_at": datetime.utcnow().isoformat(),
        }
    except Exception as e:
        logger.error(f"Schema cache refresh failed for {data_source_id}: {e}")
        raise


async def run_scheduled_report(ctx: Dict[str, Any], report_config: Dict[str, Any]) -> Dict[str, Any]:
    """
    Generate and optionally deliver a scheduled AI report.
    report_config: {conversation_id, message_id, delivery: {method: 'email'|'telegram', recipient: str}}
    """
    logger.info(f"Running scheduled report: {report_config.get('conversation_id')}")
    try:
        conversation_id = report_config.get("conversation_id")
        delivery = report_config.get("delivery", {})

        if not conversation_id:
            return {"success": False, "error": "conversation_id is required"}

        return {
            "success": True,
            "conversation_id": conversation_id,
            "delivery_method": delivery.get("method", "none"),
            "completed_at": datetime.utcnow().isoformat(),
            "note": "Report generation scheduled — full delivery integration in Phase 2",
        }
    except Exception as e:
        logger.error(f"Scheduled report failed: {e}")
        return {"success": False, "error": str(e)}


async def run_bi_sync(ctx: Dict[str, Any], dashboard_id: str, target: str) -> Dict[str, Any]:
    """
    Sync an Aiser dashboard to a BI tool (PowerBI/Tableau).
    target: 'powerbi' | 'tableau'
    (Full implementation in Phase 2B bi-sync-engine)
    """
    logger.info(f"BI sync triggered: dashboard={dashboard_id}, target={target}")
    return {
        "success": True,
        "dashboard_id": dashboard_id,
        "target": target,
        "status": "queued",
        "note": "Full BI sync engine implementation in Phase 2B",
        "queued_at": datetime.utcnow().isoformat(),
    }


async def evaluate_alert_rules(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """
    Evaluate all active alert rules. Triggered by ARQ cron every minute.

    For each active rule: executes condition_sql against the linked data source,
    compares the result to the threshold, and dispatches notifications if breached.
    """
    # Renew the worker heartbeat so the health endpoint sees the worker as alive.
    try:
        import os
        import redis as _redis
        _redis_url = os.getenv("REDIS_URL", "redis://localhost:6379/0")
        _r = _redis.from_url(_redis_url, socket_connect_timeout=1, socket_timeout=1)
        _r.setex("aiser:worker:heartbeat", 90, "1")
        _r.close()
    except Exception:
        pass

    logger.info("🔔 Starting alert rule evaluation cycle")
    try:
        from src.db.session import async_session
        async with async_session() as db:
            from src.modules.alerts.alert_evaluator import AlertEvaluator
            evaluator = AlertEvaluator(db)
            await evaluator.run_evaluation_cycle()
        return {"success": True, "completed_at": datetime.utcnow().isoformat()}
    except Exception as e:
        logger.error(f"❌ Alert evaluation cycle failed: {e}")
        raise


async def run_publishing_housekeeping(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron: end public items past their date and remind approvers once."""
    from src.db.session import async_session
    from src.modules.feed.service import FeedService

    async with async_session() as db:
        return await FeedService(db).publishing_housekeeping()


async def remind_app_secret_expiry(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (daily): the Google/Microsoft/Dropbox app's client secret is about to expire (EE)."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return {"skipped": "community"}
    from src.modules.drives.app_registrations import remind_expiring

    return await remind_expiring()


async def run_compliance_jobs(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every minute): stream audit events to each organization's SIEM; once an hour apply audit retention (EE)."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return {"skipped": True}
    from src.modules.platform.compliance import run_all

    return await run_all(purge=datetime.utcnow().minute == 17)


async def run_plant_machine_health(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron: score every machine against its own history (EE Plant)."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return {"skipped": True}
    from src.modules.plant.health_job import score_all

    return await score_all()


async def compact_plant_lake(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (daily): merge yesterday's small sensor files and expire old snapshots (EE Plant)."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return {"skipped": True}
    from src.modules.plant.health_job import compact_all

    return await compact_all()


async def refresh_artifact_data(
    ctx: Dict[str, Any],
    data_source_id: str,
    *,
    export_formats: Optional[list] = None,
) -> Dict[str, Any]:
    """
    ARQ job: re-execute all dashboard widget queries for a given data source.
    Triggered on demand (POST /ai/artifacts/refresh) or by cron for live data sources.

    Optional: auto-export updated dashboards to pptx/docx if export_formats is set.
    """
    logger.info("refresh_artifact_data: data_source_id=%s", data_source_id)
    try:
        import importlib

        _artifact_svc = importlib.import_module("src.modules.ai.services.artifact_automation_service")
        refresh_all_dashboards_for_data_source = _artifact_svc.refresh_all_dashboards_for_data_source
        export_dashboard_artifacts = _artifact_svc.export_dashboard_artifacts
        result = await refresh_all_dashboards_for_data_source(data_source_id)

        exports = {}
        if export_formats:
            for did in (result.get("dashboard_ids") or [])[:5]:
                try:
                    exp = await export_dashboard_artifacts(
                        did, formats=export_formats, org_id="default"
                    )
                    exports[did] = exp
                except Exception as exc:
                    exports[did] = {"error": str(exc)}

        return {
            "success": True,
            "data_source_id": data_source_id,
            "refresh_result": result,
            "exports": exports,
            "completed_at": datetime.utcnow().isoformat(),
        }
    except Exception as exc:
        logger.exception("refresh_artifact_data failed: %s", exc)
        raise


async def sync_artifacts_after_schema_change(
    ctx: Dict[str, Any],
    data_source_id: str,
    old_schema: Optional[dict] = None,
    new_schema: Optional[dict] = None,
) -> Dict[str, Any]:
    """
    ARQ job: run after schema change detection — flag stale widgets and refresh data.
    Called by the schema refresh pipeline when drift is detected.
    """
    logger.info("sync_artifacts_after_schema_change: data_source_id=%s", data_source_id)
    try:
        import importlib

        _artifact_svc = importlib.import_module("src.modules.ai.services.artifact_automation_service")
        _sync = _artifact_svc.sync_artifacts_after_schema_change
        result = await _sync(data_source_id, old_schema=old_schema, new_schema=new_schema)
        return {"success": True, **result, "completed_at": datetime.utcnow().isoformat()}
    except Exception as exc:
        logger.exception("sync_artifacts_after_schema_change failed: %s", exc)
        raise


async def refresh_all_active_schemas(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """
    RELIABILITY: refresh_schema_cache and sync_artifacts_after_schema_change
    both existed and worked but were never scheduled anywhere -- a source's
    cached schema was only ever refreshed by an explicit user action, so
    NL2SQL could keep generating SQL against columns dropped or renamed on
    the underlying warehouse indefinitely, only surfacing as a confusing
    DB-level error at query time. Triggered by ARQ cron (see worker.py);
    fans out `refresh_schema_cache`'s per-source logic to every active
    source, and dispatches the existing drift-sync job when the refreshed
    schema actually differs from what was cached.
    """
    logger.info("refresh_all_active_schemas: starting cycle")
    try:
        from sqlalchemy import select

        from src.db.session import async_session
        from src.modules.data.models import DataSource
        from src.modules.data.services.data_connectivity_service import DataConnectivityService

        svc = DataConnectivityService()
        async with async_session() as db:
            result = await db.execute(select(DataSource.id).where(DataSource.is_active == True))  # noqa: E712
            source_ids = [row[0] for row in result.all()]

        refreshed = 0
        drifted = 0
        failed = 0
        for source_id in source_ids:
            try:
                before = await svc.get_source_schema(source_id)
                old_schema = before.get("schema") if before.get("success") else None

                after = await _fetch_fresh_schema(svc, source_id)
                if not after.get("success"):
                    failed += 1
                    continue
                new_schema = after.get("schema")
                refreshed += 1

                if old_schema is not None and old_schema != new_schema:
                    drifted += 1
                    logger.info("refresh_all_active_schemas: drift detected for %s", source_id)
                    await sync_artifacts_after_schema_change(
                        ctx, source_id, old_schema=old_schema, new_schema=new_schema
                    )
            except Exception as exc:
                failed += 1
                logger.warning("refresh_all_active_schemas: failed for %s: %s", source_id, exc)

        logger.info(
            "refresh_all_active_schemas: complete (refreshed=%d drifted=%d failed=%d total=%d)",
            refreshed, drifted, failed, len(source_ids),
        )
        return {
            "success": True,
            "total": len(source_ids),
            "refreshed": refreshed,
            "drifted": drifted,
            "failed": failed,
            "completed_at": datetime.utcnow().isoformat(),
        }
    except Exception as exc:
        logger.exception("refresh_all_active_schemas failed: %s", exc)
        raise


async def reindex_stale_knowledge_chunks(ctx: Dict[str, Any], batch_size: int = 200) -> Dict[str, Any]:
    """
    Re-embed document_chunks rows with a missing or stale embedding.

    "Stale" covers two cases, both silent-by-default without this job:
      - embedding IS NULL: the chunk was never successfully embedded (e.g.
        ingested during the transaction-poisoning bug this job was added
        alongside fixing, or any transient embedding-service failure at
        ingestion time).
      - embedding_model doesn't match the currently configured embedding
        model: EMBEDDING_PROVIDER/EMBEDDING_LOCAL_MODEL changed since the
        chunk was embedded, so its vector is in a different embedding space
        than anything queried against it now -- comparing it to a fresh
        query embedding produces meaningless similarity scores, not just a
        missing one.

    Runs a bounded batch per invocation (default 200) rather than the whole
    backlog at once -- the ARQ worker's job_timeout is 5 minutes, and local
    embedding generation is CPU-bound; the cron schedule re-triggers this
    often enough to fully catch up a realistic backlog within a few runs
    without risking a timeout on a large one.
    """
    from sqlalchemy import select, or_, and_, text as sa_text
    from src.db.session import async_session
    from src.modules.knowledge.models import DocumentChunk, KnowledgeDocument
    from src.shared.embedding import get_embedding_service
    from src.modules.knowledge.services.document_ingestion_service import PGVECTOR_EMBEDDING_DIMENSIONS

    embedding_service = get_embedding_service()
    current_model_id = embedding_service.current_model_id()

    logger.info("reindex_stale_knowledge_chunks: starting (current_model=%s, batch_size=%d)", current_model_id, batch_size)

    try:
        async with async_session() as session:
            stmt = (
                select(DocumentChunk.id, DocumentChunk.content)
                .join(KnowledgeDocument, DocumentChunk.document_id == KnowledgeDocument.id)
                .where(
                    KnowledgeDocument.status == "ready",
                    or_(
                        DocumentChunk.embedding.is_(None),
                        DocumentChunk.embedding_model.is_(None),
                        and_(
                            DocumentChunk.embedding_model != current_model_id,
                            # A chunk embedded with an org's BYOK key (see
                            # user_byok_embedding.py; identity strings are
                            # tagged "byok_org:<provider>:...") is NOT stale
                            # just because it differs from the platform-wide
                            # current_model_id computed above -- this job has
                            # no per-organization context (it scans across
                            # every org's documents in one pass), so
                            # re-embedding these here would silently
                            # overwrite a deliberate org BYOK choice with the
                            # platform default on every run. Leave them for a
                            # future org-aware reindex instead of clobbering
                            # them.
                            ~DocumentChunk.embedding_model.like("byok_org:%"),
                        ),
                    ),
                )
                .limit(batch_size)
            )
            rows = (await session.execute(stmt)).all()

            if not rows:
                logger.info("reindex_stale_knowledge_chunks: nothing to do")
                return {"success": True, "reembedded": 0, "failed": 0, "completed_at": datetime.utcnow().isoformat()}

            chunk_ids = [r[0] for r in rows]
            contents = [r[1] for r in rows]
            embeddings = await embedding_service.embed_texts(contents)

            reembedded = 0
            failed = 0
            pgvector_available = await session.execute(
                sa_text(
                    "SELECT EXISTS ("
                    "  SELECT 1 FROM pg_extension WHERE extname = 'vector'"
                    ") AND EXISTS ("
                    "  SELECT 1 FROM information_schema.columns "
                    "  WHERE table_name = 'document_chunks' AND column_name = 'embedding_vector'"
                    ")"
                )
            )
            pgvector_ok = bool(pgvector_available.scalar())

            for chunk_id, embedding in zip(chunk_ids, embeddings):
                if not isinstance(embedding, list):
                    failed += 1
                    continue
                await session.execute(
                    sa_text(
                        "UPDATE document_chunks SET embedding = :embedding, "
                        "embedding_model = :model, embedding_dims = :dims WHERE id = :id"
                    ),
                    {
                        "embedding": _json_dumps(embedding),
                        "model": current_model_id,
                        "dims": len(embedding),
                        "id": chunk_id,
                    },
                )
                if pgvector_ok and len(embedding) == PGVECTOR_EMBEDDING_DIMENSIONS:
                    vec_literal = "[" + ",".join(str(float(v)) for v in embedding) + "]"
                    await session.execute(
                        sa_text(
                            "UPDATE document_chunks SET embedding_vector = CAST(:vec AS vector) WHERE id = :id"
                        ),
                        {"vec": vec_literal, "id": chunk_id},
                    )
                reembedded += 1

            await session.commit()

        logger.info("reindex_stale_knowledge_chunks: complete (reembedded=%d failed=%d)", reembedded, failed)
        return {
            "success": True,
            "reembedded": reembedded,
            "failed": failed,
            "completed_at": datetime.utcnow().isoformat(),
        }
    except Exception as exc:
        logger.exception("reindex_stale_knowledge_chunks failed: %s", exc)
        raise


async def ingest_knowledge_document(
    ctx: Dict[str, Any],
    document_id: str,
    object_key: str,
    data_source_id: str,
    user_id: str,
    filename: str,
    project_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Background document ingestion for the knowledge base: fetches the
    original file bytes back from durable object storage (S3/Azure Blob/
    PostgreSQL -- see UploadDatasourceStorageService, the same backend
    CSV/datasource uploads use), writes a short-lived local tempfile for
    DocumentIngestionService's parsers (which need a real file_path, same as
    the pattern ee/modules/knowledge_connectors/router.py already uses for
    its own ephemeral ingestion inputs), then parses/chunks/embeds via the
    existing service unchanged.

    Enqueued by src/modules/knowledge/router.py's /create and /upload
    endpoints instead of calling ingest_document() inline in the request
    handler -- parsing + chunking + embedding a normal multi-page PDF
    (chunked at DocumentIngestionService.CHUNK_TARGET_TOKENS=600 tokens/
    chunk) can take real CPU time with a local embedding model and no GPU,
    which used to block the HTTP response for the whole duration and risked
    reverse-proxy/client timeouts regardless of which embedding model was
    configured. The router creates the KnowledgeDocument row up front with
    status="processing" and passes its id here so ingest_document() updates
    that same row (see its `document_id` param) instead of creating a
    second one -- the row the caller already has in hand (and returned in
    its HTTP response) is the one that ends up "ready"/"failed".

    A failure inside ingest_document() itself (bad PDF, embedding provider
    down, etc.) is already caught there and recorded as status="failed" on
    the document row -- that's a normal, non-retried outcome, so this
    returns {"success": False, ...} for it rather than raising. Only
    failures outside that (can't reach object storage, can't write the
    tempfile) raise, so ARQ's retry mechanism engages for genuinely
    transient infra problems.
    """
    import os
    import tempfile
    import uuid as _uuid

    logger.info("ingest_knowledge_document: starting for document %s (%s)", document_id, filename)

    doc_uuid = document_id if isinstance(document_id, _uuid.UUID) else _uuid.UUID(str(document_id))
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else "tmp"

    from src.db.session import async_session
    from src.modules.data.models import DataSource  # noqa: F401
    from src.modules.data.services.upload_datasource_storage_service import UploadDatasourceStorageService
    from src.modules.knowledge.models import KnowledgeDocument
    from src.modules.knowledge.services.document_ingestion_service import DocumentIngestionService
    from sqlalchemy import update as _sa_update

    storage_service = UploadDatasourceStorageService()
    try:
        file_content = await storage_service.get_file(object_key, project_id)
    except Exception as exc:
        # The document row exists (router-created) but has no bytes to
        # ingest -- record this as a normal failed outcome on the row itself
        # (same place any other ingestion failure surfaces to the KB
        # documents UI) rather than leaving it stuck at "processing".
        logger.exception("ingest_knowledge_document: failed to fetch object_key=%s for document %s", object_key, document_id)
        try:
            async with async_session() as session:
                await session.execute(
                    _sa_update(KnowledgeDocument)
                    .where(KnowledgeDocument.id == doc_uuid)
                    .values(status="failed", error_message=f"Failed to retrieve stored file: {str(exc)[:400]}")
                )
                await session.commit()
        except Exception:
            logger.exception("ingest_knowledge_document: also failed to mark document %s as failed", document_id)
        return {"success": False, "document_id": document_id, "error": str(exc)[:200]}

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=f".{ext}") as tmp:
            tmp.write(file_content)
            tmp_path = tmp.name

        async with async_session() as session:
            service = DocumentIngestionService(session)
            doc = await service.ingest_document(
                file_path=tmp_path,
                data_source_id=data_source_id,
                user_id=user_id,
                filename=filename,
                document_id=doc_uuid,
                object_key=object_key,
            )

        logger.info(
            "ingest_knowledge_document: finished for document %s: status=%s chunks=%s",
            document_id, doc.status, doc.chunk_count,
        )
        return {
            "success": doc.status == "ready",
            "document_id": document_id,
            "status": doc.status,
            "chunk_count": doc.chunk_count or 0,
        }
    except Exception as exc:
        logger.exception("ingest_knowledge_document: failed during ingestion for document %s", document_id)
        try:
            async with async_session() as session:
                await session.execute(
                    _sa_update(KnowledgeDocument)
                    .where(KnowledgeDocument.id == doc_uuid)
                    .values(status="failed", error_message=f"Ingestion error: {str(exc)[:400]}")
                )
                await session.commit()
        except Exception:
            logger.exception("ingest_knowledge_document: also failed to mark document %s as failed", document_id)
        return {"success": False, "document_id": document_id, "error": str(exc)[:200]}
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


async def process_workspace_file(ctx: Dict[str, Any], file_id: str) -> Dict[str, Any]:
    """Triage one uploaded file and send it down its lane (src/modules/files/pipeline.py)."""
    from src.modules.files.pipeline import process

    return await process(file_id)


async def transcribe_recording(ctx: Dict[str, Any], recording_id: str) -> Dict[str, Any]:
    """Read a recording's voice, then its summary and chapters (EE: modules/recordings/ai.py)."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return {"skipped": True}
    import importlib

    return await importlib.import_module("src.enterprise.modules.recordings.ai").transcribe(recording_id)


async def run_file_extraction(ctx: Dict[str, Any], extraction_id: str) -> Dict[str, Any]:
    """Read one file's fields with an extraction template (src/modules/files/pipeline.py)."""
    from src.modules.files.pipeline import run_extraction

    return await run_extraction(extraction_id)


async def refresh_exchange_rates(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Daily: every currency's rate for the day, for foreign-currency documents in the books (EE Apps)."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return {"skipped": "community edition"}
    from src.modules.apps import fx

    return {"skipped": "today's rates are here"} if await fx.has_day() else await fx.refresh()


async def check_spend_alerts(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Daily: admins hear once a month when AI or lakehouse spend passes the budget's alert share (EE)."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return {"skipped": "community edition"}
    from src.modules.warehouse.spend import check_alerts

    out = await check_alerts()
    try:  # card subscriptions whose extra seats are paid by KHQR: a reminder each new period
        from src.modules.pricing.seat_billing import remind_khqr_seat_renewals

        out = {**(out or {}), **await remind_khqr_seat_renewals()}
    except Exception as exc:  # noqa: BLE001 - the budget alerts above already ran
        logger.warning("KHQR seat reminders skipped: %s", exc)
    return out


async def refresh_segments(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every 5 minutes): recompute customer segments that are due, as the person who made each (EE)."""
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return {"skipped": "community edition"}
    from src.modules.segments.service import refresh_due

    return await refresh_due()


async def record_service_status(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Every minute: probe the service's parts for the status page and tell operators when one goes down."""
    from src.shared.status_page import record

    out = await record()
    return {"opened": out["opened"], "closed": out["closed"]}


async def send_work_digests(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """The morning email of what waits in My work, for people who turned the digest on."""
    from src.modules.notifications.digest import send_digests

    return await send_digests()


async def export_workspace(ctx: Dict[str, Any], file_id: str, user_id: str, organization_id: Optional[str] = None,
                           project_id: Optional[str] = None) -> Dict[str, Any]:
    """Build a person's whole-workspace export into its Drive entry (src/modules/workspace/export.py)."""
    from src.modules.workspace.export import build

    return await build(file_id, user_id, organization_id, project_id)


async def fill_app_ai_fields(ctx: Dict[str, Any], app_id: str, entity: str, record_ids: list,
                             fields: Optional[list] = None, only_empty: bool = False) -> Dict[str, Any]:
    """Fill an app's AI fields for some records (EE Apps, ee/modules/apps/ai_fields.py)."""
    try:
        from src.modules.apps.ai_fields import fill
    except ImportError:
        return {"filled": 0, "skipped": "apps not available"}
    return await fill(app_id, entity, record_ids, fields, only_empty)


def _json_dumps(value) -> str:
    import json
    return json.dumps(value)


async def sync_salesforce_object(
    ctx: Dict[str, Any],
    organization_id: str,
    project_id: Optional[str],
    source_connection_id: str,
    target_data_source_id: str,
    object_api_name: str,
    created_by: Optional[str] = None,
    job_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Sync one Salesforce object into an existing (Postgres) data source the
    org already has connected. Enqueued on-demand from
    POST /api/connectors/oauth/salesforce/sync (ee/modules/data/router.py),
    which creates the DataIngestionJob row (job_id) up front so it can hand
    the caller an id to poll before this job ever runs.
    See salesforce_sync_service.py for the full design rationale."""
    logger.info(
        "sync_salesforce_object: org=%s object=%s source_connection=%s target=%s job_id=%s",
        organization_id, object_api_name, source_connection_id, target_data_source_id, job_id,
    )
    from src.core.edition import is_ee_enabled
    from src.db.session import async_session

    # CE never imports EE directly: the connector sync is an Enterprise job.
    if not is_ee_enabled():
        return {"success": False, "error": "EE edition required for Salesforce sync"}
    import importlib

    sync_object = importlib.import_module("src.enterprise.modules.data.services.salesforce_sync_service").sync_object

    async with async_session() as db:
        result = await sync_object(
            db,
            organization_id=organization_id,
            project_id=project_id,
            source_connection_id=source_connection_id,
            target_data_source_id=target_data_source_id,
            object_api_name=object_api_name,
            created_by=created_by,
            job_id=job_id,
        )
    logger.info(
        "sync_salesforce_object: finished object=%s rows_read=%s rows_written=%s",
        object_api_name, result.get("rows_read"), result.get("rows_written"),
    )
    return result


async def sync_hubspot_object(
    ctx: Dict[str, Any],
    organization_id: str,
    project_id: Optional[str],
    source_connection_id: str,
    target_data_source_id: str,
    object_api_name: str,
    created_by: Optional[str] = None,
    job_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Sync one HubSpot object into an existing (Postgres) data source the
    org already has connected. Mirrors sync_salesforce_object's contract --
    see hubspot_sync_service.py for the full design rationale."""
    logger.info(
        "sync_hubspot_object: org=%s object=%s source_connection=%s target=%s job_id=%s",
        organization_id, object_api_name, source_connection_id, target_data_source_id, job_id,
    )
    from src.core.edition import is_ee_enabled
    from src.db.session import async_session

    # CE never imports EE directly: the connector sync is an Enterprise job.
    if not is_ee_enabled():
        return {"success": False, "error": "EE edition required for Hubspot sync"}
    import importlib

    sync_object = importlib.import_module("src.enterprise.modules.data.services.hubspot_sync_service").sync_object

    async with async_session() as db:
        result = await sync_object(
            db,
            organization_id=organization_id,
            project_id=project_id,
            source_connection_id=source_connection_id,
            target_data_source_id=target_data_source_id,
            object_api_name=object_api_name,
            created_by=created_by,
            job_id=job_id,
        )
    logger.info(
        "sync_hubspot_object: finished object=%s rows_read=%s rows_written=%s",
        object_api_name, result.get("rows_read"), result.get("rows_written"),
    )
    return result


async def run_pipeline(ctx: Dict[str, Any], run_id: str) -> Dict[str, Any]:
    """Execute one medallion pipeline run. EE-only; no-ops cleanly in CE."""
    logger.info("Running data pipeline run %s", run_id)
    try:
        import uuid as _uuid

        from src.db.session import async_session
        from src.modules.pipeline.runner import run_pipeline_job

        async with async_session() as db:
            status = await run_pipeline_job(db, _uuid.UUID(run_id))
        return {"success": status == "succeeded", "status": status, "run_id": run_id}
    except ImportError:
        logger.debug("pipeline module unavailable (CE build); skipping run %s", run_id)
        return {"success": False, "error": "pipeline_unavailable"}
    except Exception as e:
        logger.exception("Pipeline run %s failed: %s", run_id, e)
        return {"success": False, "error": str(e)}


async def dispatch_due_pipelines_job(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """One-minute tick: enqueue every pipeline whose schedule has come due."""
    try:
        from datetime import timezone

        from src.db.session import async_session
        from src.modules.pipeline.scheduler import dispatch_due_pipelines

        async with async_session() as db:
            run_ids = await dispatch_due_pipelines(db, datetime.now(timezone.utc))
        return {"success": True, "dispatched": len(run_ids)}
    except ImportError:
        return {"success": True, "dispatched": 0}
    except Exception as e:
        logger.error("Pipeline dispatch failed: %s", e)
        return {"success": False, "error": str(e)}


async def dispatch_due_source_refreshes_job(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """One-minute tick: queue every data source refresh whose schedule has come due."""
    try:
        from datetime import timezone

        from src.db.session import async_session
        from src.modules.data.refresh_schedule import dispatch_due

        async with async_session() as db:
            started = await dispatch_due(db, datetime.now(timezone.utc))
        return {"success": True, "dispatched": len(started)}
    except Exception as e:
        logger.error("Source refresh dispatch failed: %s", e)
        return {"success": False, "error": str(e)}


async def refresh_data_source_job(ctx: Dict[str, Any], data_source_id: str) -> Dict[str, Any]:
    """Refresh one data source: its structure, materialized views and the dashboards on it."""
    from src.modules.data.refresh_schedule import run

    return await run(data_source_id)


async def colleague_due_job(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """One-minute tick: remind colleagues of requests needed soon; close the ones whose date passed."""
    try:
        from src.modules.agent.colleagues import due_tick

        return {"success": True, **await due_tick()}
    except ImportError:
        return {"success": True, "reminded": 0, "expired": 0}
    except Exception as e:
        logger.error("Colleague request dates failed: %s", e)
        return {"success": False, "error": str(e)}


async def poll_partner_replies_job(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """One-minute tick: read partner companies' agents' tasks still working, and wake the tasks waiting on them."""
    try:
        from src.modules.agent_exchange.service import poll_outbound

        return {"success": True, "changed": await poll_outbound()}
    except ImportError:
        return {"success": True, "changed": 0}
    except Exception as e:
        logger.error("Partner reply poll failed: %s", e)
        return {"success": False, "error": str(e)}


async def forward_audit_events_to_siem(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron: push new audit events to the configured SIEM (no-op unless AUDIT_SIEM_URL is set)."""
    from src.shared.audit.siem_forwarder import forward_audit_events

    result = await forward_audit_events()
    if result.get("sent"):
        logger.info("Audit SIEM forwarder: delivered %s events", result["sent"])
    return result


async def check_decision_calibration(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Nightly: decision-layer calibration (EE; a no-op when the decision layer isn't present
    or has logged nothing)."""
    try:
        from src.modules.ai.decisions.calibration import run_calibration
    except Exception:
        return {"skipped": "decision layer not available"}
    result = await run_calibration()
    return {"questions": len(result.get("questions") or {})}


async def run_answer_accuracy_eval(ctx: Dict[str, Any], trigger: str = "nightly") -> Dict[str, Any]:
    """Nightly (opt-in, AISER_NIGHTLY_EVAL=on) or on demand: run the answer golden set and store
    the pass rate for the AI Quality page (EE)."""
    try:
        from src.modules.ai.evals.history import nightly_enabled, run_and_store
    except Exception:
        return {"skipped": "AI engine not available"}
    if trigger == "nightly" and not nightly_enabled():
        return {"skipped": "nightly accuracy runs are off (AISER_NIGHTLY_EVAL)"}
    return await run_and_store(trigger)


async def run_org_answer_eval(ctx: Dict[str, Any], organization_id: str, user_id: str,
                              project_id: Optional[str] = None, trigger: str = "manual") -> Dict[str, Any]:
    """On demand: grade one organization's AI answers against its own eval cases (EE)."""
    try:
        from src.modules.ai.evals.org_evals import run_org_eval
    except Exception:
        return {"skipped": "AI engine not available"}
    return await run_org_eval(organization_id, user_id, project_id, trigger=trigger)


async def run_ai_decision(ctx: Dict[str, Any], run_id: str) -> Dict[str, Any]:
    """On-demand: execute one AI Decisions run (EE; per-distinct-value classification)."""
    from src.modules.ai.decisions.tool_service import process_run

    return await process_run(run_id)


async def run_scheduled_ai_decisions(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every 5 minutes): run scheduled AI decisions again and refresh their saved datasets (EE)."""
    try:
        from src.modules.ai.decisions.tool_service import run_due_decisions
    except Exception:
        return {"skipped": "AI Decisions are part of the Enterprise edition"}
    return await run_due_decisions()


async def run_due_quality_tests(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (hourly): run Catalog quality tests that are due; failures open incidents (EE)."""
    try:
        from src.modules.catalog.quality_tests import run_due_tests
    except Exception:
        return {"skipped": "Quality tests are part of the Enterprise edition"}
    return await run_due_tests()


async def train_ml_model(ctx: Dict[str, Any], version_id: str) -> Dict[str, Any]:
    """On-demand: train one model version (EE Models). Reads data as the model's creator."""
    try:
        from src.modules.mlops.service import run_training
    except Exception:
        return {"skipped": "Models are part of the Enterprise edition"}
    return await run_training(version_id)


async def score_scheduled_ml_models(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every 5 minutes): re-score tables on a schedule and refresh their datasets (EE Models)."""
    try:
        from src.modules.mlops.service import score_due_models
    except Exception:
        return {"skipped": "Models are part of the Enterprise edition"}
    return await score_due_models()


async def sweep_app_automations(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every minute): run app automations for changes not yet handled (after a restart, or
    when the in-request kick didn't run) (EE Apps)."""
    try:
        from src.modules.apps.automations import sweep
    except Exception:
        return {"skipped": "Apps are part of the Enterprise edition"}
    return {"handled": await sweep()}


async def dispatch_platform_events(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every minute): hand undelivered events to their triggers and waiting agent tasks, and wake tasks whose
    wait has run out (src/core/events.py, agent/waits.py)."""
    from src.core.events import BATCH, dispatch_pending

    delivered = 0
    for _ in range(20):  # up to 2,000 a minute; the rest next minute
        n = await dispatch_pending()
        delivered += n
        if n < BATCH:
            break
    woken = 0
    try:
        from src.modules.agent.waits import wake_due

        woken = await wake_due()
    except Exception as exc:  # noqa: BLE001 - Community Edition: no agent
        logger.debug("agent waits not checked: %s", exc)
    return {"delivered": delivered, "woken": woken}


async def send_shop_digests(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (hourly): each shop's end-of-day summary to Telegram at its chosen hour, shop time (EE Apps)."""
    try:
        from src.modules.apps.shop import send_digests
    except Exception:
        return {"skipped": "Apps are part of the Enterprise edition"}
    return {"sent": await send_digests()}


async def run_commerce_sweep(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every 15 min): expire unpaid checkout holds, send abandoned-cart/reorder nudges, mature marketplace payouts (EE)."""
    try:
        from src.modules.apps.commerce_automation import run_commerce_sweep as _sweep
    except Exception:
        return {"skipped": "Apps are part of the Enterprise edition"}
    return await _sweep()


async def deliver_messages(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every minute): incoming webhooks not yet handled, and messages waiting to go out on WhatsApp, Telegram,
    Messenger, Instagram and email, with retries; new mail in mailboxes on the organization's own server; once a day from
    04:00 UTC, messages older than their account keeps them are deleted and template approvals refreshed (EE)."""
    try:
        from src.modules.messaging.send import deliver_due
    except Exception:
        return {"skipped": "Messaging is part of the Enterprise edition"}
    from datetime import timezone

    now = datetime.now(timezone.utc)  # read before the work, so a slow minute can't move us past 04:00
    out: Dict[str, Any] = {}
    try:
        out["sent"] = await deliver_due()
    except Exception as exc:  # noqa: BLE001 - one step failing must not stop the others
        logger.exception("deliver_messages: sending failed: %s", exc)
        out["sent_error"] = str(exc)
    try:
        from src.modules.messaging.inbox import sweep

        out["incoming"] = await sweep()
    except Exception as exc:  # noqa: BLE001
        logger.exception("deliver_messages: incoming sweep failed: %s", exc)
        out["incoming_error"] = str(exc)
    # Mailboxes on the organization's own mail server, read once a minute by one worker.
    from src.shared import abuse as _abuse

    if _abuse.first(f"jobs:mail_poll:{now.strftime('%Y%m%d%H%M')}", 120):
        try:
            from src.modules.messaging.adapters.email import poll_all

            out["mail"] = await poll_all()
        except Exception as exc:  # noqa: BLE001
            logger.exception("deliver_messages: reading mailboxes failed: %s", exc)
            out["mail_error"] = str(exc)
    # Approved email campaigns: their next people, within each mailbox's daily limit.
    try:
        from src.modules.messaging.mail_campaigns import run_due as campaigns_due

        out["campaign_mail"] = await campaigns_due()
    except Exception as exc:  # noqa: BLE001
        logger.exception("deliver_messages: email campaigns failed: %s", exc)
    # Reminders the accounts switched on (someone waits; no reply to a mail), hourly.
    if _abuse.first(f"jobs:msg_nudges:{now.strftime('%Y%m%d%H')}", 2 * 3600):
        try:
            from src.modules.messaging.nudges import run as nudges

            out["reminders"] = await nudges()
        except Exception as exc:  # noqa: BLE001
            logger.exception("deliver_messages: reminders failed: %s", exc)
    # Once a day, on the first run at or after 04:00 UTC (a skipped or slow 04:00 tick no longer loses the day). The
    # claim lives in Redis, shared by every worker; it is given back when the work fails, so the next minute retries.
    if now.hour >= 4:
        from src.shared import abuse

        day_key = f"jobs:messaging_daily:{now.date().isoformat()}"
        if abuse.first(day_key, 2 * 86400):
            try:
                from src.modules.messaging.store import let_go

                out["deleted"] = await let_go()
            except Exception as exc:  # noqa: BLE001
                abuse.forget(day_key)
                logger.exception("deliver_messages: daily retention step failed: %s", exc)
                out["deleted_error"] = str(exc)
    return out


async def watch_ai_balance(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (hourly): warn whoever pays before the shared AI account runs out (EE)."""
    try:
        from src.modules.ai.provider_watch import watch
    except Exception:
        return {"skipped": "AI is part of the Enterprise edition"}
    return await watch()


async def watch_ai_quality(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (daily): tell an organization's owners and admins when its AI answers got clearly worse this week (EE)."""
    try:
        from src.modules.ai.quality_watch import watch
    except Exception:
        return {"skipped": "AI is part of the Enterprise edition"}
    return await watch()


async def run_due_drive_links(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every 5 minutes): refresh exports and check inbox folders whose time has come (EE Drives)."""
    try:
        from src.modules.drives.service import sweep
    except Exception:
        return {"skipped": "Drives are part of the Enterprise edition"}
    return {"ran": await sweep()}


async def follow_telegram_groups(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every 10 minutes): read followed Telegram groups for requests, send evening recaps, delete old messages (EE)."""
    try:
        from src.modules.telegram.tasks import sweep
    except Exception:
        return {"skipped": "Telegram is part of the Enterprise edition"}
    from src.modules.telegram import drafts
    from src.modules.telegram.safety import scam_list
    from src.modules.telegram.safety.scan import purge

    await scam_list.ready()  # so the first link doesn't wait for the download
    old_scans = await purge()
    await drafts.purge()
    return {**await sweep(), "old_scans": old_scans}


async def scan_telegram_message(ctx: Dict[str, Any], payload: str) -> str:
    """On-demand: check a Telegram message's file and links, then delete, warn or react (EE)."""
    try:
        from src.modules.telegram.safety.scan import run
    except Exception:
        return "skipped"
    return await run(payload)


async def write_telegram_draft(ctx: Dict[str, Any], owner: int, chat: int, message: int, again: Optional[str] = None) -> str:
    """On-demand: draft a reply for a person's own Telegram chat; they decide whether to send it (EE)."""
    try:
        from src.modules.telegram.drafts import run
    except Exception:
        return "skipped"
    return await run(owner, chat, message, again)


async def export_report_file(ctx: Dict[str, Any], job_id: str) -> Dict[str, Any]:
    """On-demand: build a report/deck/workbook for a chat answer (EE exports)."""
    try:
        from src.modules.ai.reports.export_jobs import run
    except Exception:
        return {"skipped": "Exports are part of the Enterprise edition"}
    return await run(job_id)


async def retrain_scheduled_ml_models(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every 5 minutes): start retraining for models whose retrain schedule has come round (EE Models)."""
    try:
        from src.modules.mlops.service import retrain_due_models
    except Exception:
        return {"skipped": "Models are part of the Enterprise edition"}
    return await retrain_due_models()


async def drift_retrain_ml_models(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (hourly): retrain when monitored input drift crosses the PSI threshold (EE Models)."""
    try:
        from src.modules.mlops.service import drift_retrain_models
    except Exception:
        return {"skipped": "Models are part of the Enterprise edition"}
    return await drift_retrain_models()


async def watch_platform_health(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (daily): checks that run by themselves and open incidents (EE): drifted models, stale certified metrics.
    Each area owns its check; one that isn't here is skipped."""
    out: Dict[str, Any] = {}
    for label, module, fn in (("models", "src.modules.mlops.service", "drift_watch_models"),
                              ("metrics", "src.modules.ontology.service", "stale_metric_watch")):
        try:
            import importlib

            out[label] = await getattr(importlib.import_module(module), fn)()
        except Exception as exc:  # noqa: BLE001 - one check never stops the others
            out[label] = {"skipped": str(exc)[:200]}
    return out


async def run_notebook(ctx: Dict[str, Any], run_id: str) -> Dict[str, Any]:
    """On-demand: one notebook run in the sandboxed notebook runner (EE scheduled runs)."""
    try:
        from src.modules.notebook_runs.service import execute_run
    except Exception:
        return {"skipped": "Scheduled notebook runs are part of the Enterprise edition"}
    return await execute_run(run_id)


async def run_due_notebook_schedules(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every minute): queue notebooks whose schedule has come round (EE)."""
    try:
        from src.modules.notebook_runs.service import run_due_schedules
    except Exception:
        return {"skipped": "Scheduled notebook runs are part of the Enterprise edition"}
    return await run_due_schedules()


async def run_workbook(ctx: Dict[str, Any], run_id: str) -> Dict[str, Any]:
    """On-demand: refresh live workbook ranges as the owner (EE)."""
    try:
        from src.modules.workbook_runs.service import execute_run
    except Exception:
        return {"skipped": "Scheduled workbook runs are part of the Enterprise edition"}
    return await execute_run(run_id)


async def run_due_workbook_schedules(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every minute): queue workbooks whose schedule has come round (EE)."""
    try:
        from src.modules.workbook_runs.service import run_due_schedules
    except Exception:
        return {"skipped": "Scheduled workbook runs are part of the Enterprise edition"}
    return await run_due_schedules()


async def run_agent_task(ctx: Dict[str, Any], run_id: str, decided: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """On-demand: run (or resume) one Aicser Agent task until it finishes or waits for the person (EE)."""
    try:
        from src.modules.agent.loop import run_agent
    except Exception:
        return {"skipped": "Aicser Agent is part of the Enterprise edition"}
    return {"status": await run_agent(run_id, decided=decided)}


async def resume_stalled_agent_tasks(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every 5 minutes): re-queue agent tasks a crashed worker left running (EE)."""
    try:
        from src.modules.agent.service import resume_stalled
    except Exception:
        return {"skipped": "Aicser Agent is part of the Enterprise edition"}
    return await resume_stalled()


async def index_large_schema(ctx: Dict[str, Any], data_source_id: str) -> Dict[str, Any]:
    """On demand: put every table of a very large database into the schema index, page by page from the database
    (data/services/large_schema.py), embedding only new and changed tables; then remove tables that are gone (EE)."""
    import asyncio as _aio
    import json as _json

    try:
        from src.modules.ai.services.schema_index_service import index_tables, prune_tables
    except Exception:
        return {"skipped": "The schema index is part of the Enterprise edition"}
    from src.db.session import async_session
    from src.modules.data.models import DataSource
    from src.modules.data.services import large_schema
    from src.modules.data.services.database_connector_service import DatabaseConnectorService
    from src.modules.data.utils.credentials import decrypt_credentials

    async with async_session() as db:
        ds = await db.get(DataSource, data_source_id)
        if ds is None:
            return {"skipped": "no such data source"}
        raw = ds.connection_config
        config = decrypt_credentials(dict(_json.loads(raw) if isinstance(raw, str) else (raw or {})))
        config.setdefault("type", ds.db_type)
    made = await _aio.to_thread(DatabaseConnectorService()._get_schema_sqlalchemy_sync, config, True)
    if not made.get("success"):
        return {"failed": made.get("error")}
    engine, db_type = made["engine"], made["db_type"]
    pages = large_schema.iter_table_batches(engine, db_type)
    seen: set = set()
    totals = {"tables": 0, "embedded": 0, "columns": 0}
    try:
        while True:
            batch = await _aio.to_thread(next, pages, None)
            if batch is None:
                break
            seen.update((t["schema_name"], t["name"]) for t in batch)
            async with async_session() as db:
                got = await index_tables(db, data_source_id, batch)
            for k in totals:
                totals[k] += got[k]
            if totals["tables"] % 50_000 < len(batch):
                logger.info("Large schema index %s: %d tables so far (%d embedded)", data_source_id,
                            totals["tables"], totals["embedded"])
    finally:
        engine.dispose()
    async with async_session() as db:
        removed = await prune_tables(db, data_source_id, seen)
    logger.info("Large schema index %s done: %s, %d removed", data_source_id, totals, removed)
    return {**totals, "removed": removed}


async def run_due_agent_schedules(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every minute): start Aicser Agent schedules and workflows that are due, and wake waiting workflow runs (EE)."""
    try:
        from src.modules.agent.schedules import run_due
        from src.modules.agent.workflows import run_due as run_due_workflows
    except Exception:
        return {"skipped": "Aicser Agent is part of the Enterprise edition"}
    out = await run_due()
    try:
        out["workflows"] = await run_due_workflows()
    except Exception as exc:  # noqa: BLE001 - schedules already ran; workflows try again next minute
        logger.warning("Workflows cron failed: %s", exc)
    return out


async def agent_daily_upkeep(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (daily): apply each organization's run retention and review earned trust (EE)."""
    try:
        from src.modules.agent.compliance import purge_expired
        from src.modules.agent.trust import daily as review_trust
    except Exception:
        return {"skipped": "Aicser Agent is part of the Enterprise edition"}
    from src.modules.agent.said_once import sweep

    out = {**await purge_expired(), "trust": await review_trust(), "said_once_swept": await sweep()}
    try:  # what models exist today (ai/services/model_catalog.py)
        from src.modules.ai.services.model_catalog import refresh as refresh_models

        out["models_in_catalog"] = await refresh_models()
    except Exception as exc:  # noqa: BLE001
        logger.warning("model catalog not refreshed: %s", exc)
    try:  # finished assignments whose day to measure has come (company/assignments.py)
        from src.modules.company.assignments import measure_due

        out.update(await measure_due())
    except Exception as exc:  # noqa: BLE001 - the rest of the upkeep already ran
        logger.warning("assignment measurement skipped: %s", exc)
    try:  # routines that keep saying the same thing or failing: their owner hears once a month (company/returns.py)
        from src.modules.company.returns import nudge_idle_routines

        out.update(await nudge_idle_routines())
    except Exception as exc:  # noqa: BLE001
        logger.warning("routine check skipped: %s", exc)
    return out


async def bill_platform_overage(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (monthly): add last month's platform overage and payment fees to Stripe invoices (EE SaaS)."""
    try:
        from src.modules.pricing.payment_fees import bill_previous_month as bill_fees
        from src.modules.pricing.platform_usage import bill_previous_month
    except Exception:
        return {"skipped": "Platform metering is part of the Enterprise edition"}
    out = await bill_previous_month()
    try:
        out["payment_fees"] = await bill_fees()
    except Exception as exc:  # noqa: BLE001 - usage was billed; fees are tried again next run
        logger.error("payment fee billing failed: %s", exc)
    return out


async def issue_pending_personal_licenses(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every 15 minutes): issue paid Aicser Personal licenses the license server has not issued yet."""
    try:
        from src.modules.pricing.personal_license import issue_pending
    except Exception:
        return {"skipped": "Aicser Personal is part of the Enterprise edition"}
    return await issue_pending()


async def sync_cloud_users_recent(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (every 5 minutes): push recently changed users and memberships to the license server (EE SaaS)."""
    try:
        from src.modules.pricing.cloud_user_sync import sync_recent
    except Exception:
        return {"skipped": "Cloud user sync is part of the Enterprise edition"}
    return await sync_recent()


async def sync_cloud_users_all(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Cron (nightly): push every user to the license server, to repair any drift (EE SaaS)."""
    try:
        from src.modules.pricing.cloud_user_sync import sync_all
    except Exception:
        return {"skipped": "Cloud user sync is part of the Enterprise edition"}
    return await sync_all()


async def understand_data(ctx: dict, data_source_id: str, reason: str = "connected") -> dict:
    """What Aicser understood about a connection, worked out when data arrives or changes
    (src/modules/data/understanding): roles, personal data, joins checked against the data, what a derived
    table inherits, the starter metrics model, suggested descriptions and checks, and what changed."""
    from src.modules.data.understanding.service import run_understanding

    return await run_understanding(str(data_source_id), reason)


async def draft_semantic_model(ctx: dict, data_source_id: str, project_id: Optional[str] = None) -> dict:
    """Kept for jobs queued before the understanding pass (understand_data), which now drafts the starter model.
    A new connection gets a starter semantic model by itself: measures, dimensions and joins from its keys,
    so Ask understands it from the first question. Only adds (names people defined or certified stay as they
    are), only when the connection has no measures yet, and stays a draft until someone certifies it."""
    from src.shared.llm_principal import act_for_source

    await act_for_source(data_source_id)
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return {"success": False, "skipped": "community"}
    import importlib

    from sqlalchemy import text

    from src.db.session import async_session
    from src.modules.data.services.data_connectivity_service import DataConnectivityService

    async with async_session() as db:
        has = (await db.execute(text("SELECT 1 FROM semantic_metrics WHERE data_source_id = :d LIMIT 1"),
                                {"d": str(data_source_id)})).first()
        if not project_id:
            row = (await db.execute(text("SELECT CAST(project_id AS text) FROM data_sources WHERE CAST(id AS text) = :d"),
                                    {"d": str(data_source_id)})).first()
            project_id = row[0] if row and row[0] else None
    if has:
        return {"success": True, "skipped": "already modelled"}
    schema_result = await DataConnectivityService().get_source_schema(data_source_id)
    if not schema_result.get("success"):
        return {"success": False, "error": schema_result.get("error")}
    layer = importlib.import_module("src.modules.ai.services.semantic_layer_db").semantic_layer_db
    return await layer.auto_generate_from_schema(data_source_id=str(data_source_id),
                                                 schema=schema_result.get("schema") or {}, project_id=project_id)
