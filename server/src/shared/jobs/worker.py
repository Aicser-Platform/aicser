"""
ARQ Worker settings for Aiser background jobs.

Run with: python -m arq src.shared.jobs.worker.WorkerSettings

ARQ uses Redis as its queue backend (same Redis instance used by the app).
"""
import logging
import asyncio
import os

from src.core.log_redaction import install as _redact_addresses  # noqa: E402

_redact_addresses()  # Telegram's bot token is in its request path

# `python -m arq src.shared.jobs.worker.WorkerSettings` makes this file the
# first piece of this codebase's own code to run in the worker process -
# installed here (belt-and-suspenders alongside src.core.edition's own
# import doing the same) before any of the task imports below touch a
# shimmed EE module. See src/core/ee_import_alias.py's docstring.
from src.core.ee_import_alias import install as _install_ee_import_alias

_install_ee_import_alias()

# Ensure all SQLAlchemy models are registered in Base.metadata so ForeignKey targets
# (e.g. data_sources for knowledge_documents) are available during worker flush/commit.
import src.db.registry  # noqa: F401

from arq.cron import cron
from arq.connections import RedisSettings
from arq.cron import cron
from arq.worker import func as arq_func

# The worker process only imports task functions and their direct dependencies,
# unlike the FastAPI app, which incidentally imports every model by importing
# every router. Without this, SQLAlchemy configures mappers on first DB use
# with an incomplete model graph and raises NoReferencedTableError for any FK
# whose target model (e.g. Organization) nothing else in the worker imports.
import src.db.registry  # noqa: F401
from src.shared.jobs.tasks import (
    dispatch_due_pipelines_job,
    dispatch_due_source_refreshes_job,
    refresh_data_source_job,
    poll_partner_replies_job,
    colleague_due_job,
    evaluate_alert_rules,
    run_plant_machine_health,
    compact_plant_lake,
    run_publishing_housekeeping,
    remind_app_secret_expiry,
    run_compliance_jobs,
    refresh_artifact_data,
    refresh_schema_cache,
    run_bi_sync,
    run_data_quality_check,
    run_data_retention_cleanup,
    run_pipeline,
    run_scheduled_report,
    sync_artifacts_after_schema_change,
    refresh_all_active_schemas,
    forward_audit_events_to_siem,
    check_decision_calibration,
    run_ai_decision,
    run_scheduled_ai_decisions,
    run_due_quality_tests,
    run_answer_accuracy_eval,
    run_org_answer_eval,
    train_ml_model,
    retrain_scheduled_ml_models,
    run_notebook,
    run_due_notebook_schedules,
    run_agent_task,
    index_large_schema,
    resume_stalled_agent_tasks,
    run_due_agent_schedules,
    agent_daily_upkeep,
    bill_platform_overage,
    issue_pending_personal_licenses,
    sync_cloud_users_recent,
    sync_cloud_users_all,
    run_workbook,
    run_due_workbook_schedules,
    score_scheduled_ml_models,
    sweep_app_automations,
    send_shop_digests,
    run_commerce_sweep,
    deliver_messages,
    watch_ai_balance,
    watch_ai_quality,
    dispatch_platform_events,
    follow_telegram_groups,
    scan_telegram_message,
    write_telegram_draft,
    run_due_drive_links,
    drift_retrain_ml_models,
    watch_platform_health,
    export_report_file,
    reindex_stale_knowledge_chunks,
    classify_data_source_columns,
    ingest_knowledge_document,
    process_workspace_file,
    transcribe_recording,
    run_file_extraction,
    fill_app_ai_fields,
    draft_semantic_model,
    understand_data,
    export_workspace,
    send_work_digests,
    record_service_status,
    refresh_exchange_rates,
    check_spend_alerts,
    refresh_segments,
    sync_salesforce_object,
    sync_hubspot_object,
)

try:
    from src.modules.ai.services.ai_job_service import process_ai_analyze_job

    _AI_JOB_FN = process_ai_analyze_job
except Exception:
    _AI_JOB_FN = None

from src.shared.observability.job_tracing import wrap_arq_functions

logger = logging.getLogger(__name__)

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
REDIS_SETTINGS = RedisSettings.from_dsn(REDIS_URL)

# Pipeline runs stream large tables; the global job_timeout (300s) is far too short.
PIPELINE_JOB_TIMEOUT = 3600

# Concurrent jobs in this one process. Each in-flight job can hold a query result or
# document in memory, so a small staging worker can run with ARQ_MAX_JOBS=1 or 2.
ARQ_MAX_JOBS = max(1, int(os.getenv("ARQ_MAX_JOBS", "10").strip() or "10"))
# WORKER_CRONS_ENABLED=false runs on-demand jobs only (no per-minute alert/pipeline/notebook
# polling) -- for staging, where nothing needs to fire on a schedule.
WORKER_CRONS_ENABLED = os.getenv("WORKER_CRONS_ENABLED", "true").strip().lower() not in ("0", "false", "no")


def get_redis_settings() -> RedisSettings:
    return REDIS_SETTINGS


_JOB_FUNCTIONS = [
    run_data_retention_cleanup,
    run_data_quality_check,
    refresh_schema_cache,
    run_scheduled_report,
    run_bi_sync,
    evaluate_alert_rules,
    run_plant_machine_health,        # cron (every 10 min): machine health (EE Plant)
    compact_plant_lake,              # cron (daily): sensor file compaction (EE Plant)
    run_publishing_housekeeping,     # cron (hourly): public expiry and approval reminders
    remind_app_secret_expiry,        # cron (daily): app client secrets about to expire (EE)
    run_compliance_jobs,             # cron (every minute): SIEM forwarding; hourly audit retention
    refresh_artifact_data,  # on-demand + cron: re-execute widget queries
    sync_artifacts_after_schema_change,  # triggered when data source schema drifts
    refresh_all_active_schemas,      # cron: fans out schema refresh + drift detection to every active source
    forward_audit_events_to_siem,    # cron: push audit events to the SIEM (no-op unless AUDIT_SIEM_URL)
    check_decision_calibration,      # cron (nightly): decision-layer calibration vs outcomes (EE)
    run_ai_decision,                 # on-demand: one AI Decisions run over a query result (EE)
    run_scheduled_ai_decisions,      # cron (hourly): scheduled AI decisions refresh their datasets (EE)
    run_due_quality_tests,           # cron (hourly): Catalog quality tests that are due (EE)
    run_answer_accuracy_eval,        # cron (nightly, opt-in) + on-demand: golden-set answer accuracy (EE)
    run_org_answer_eval,             # on-demand: one organization's answers graded on its own cases (EE)
    train_ml_model,                  # on-demand: train one model version (EE Models)
    retrain_scheduled_ml_models,     # cron (hourly): scheduled model retraining (EE Models)
    run_notebook,                    # on-demand: one notebook run in the sandboxed runner (EE)
    run_due_notebook_schedules,      # cron (every minute): queue due notebook schedules (EE)
    run_agent_task,                  # on-demand: run or resume one Aicser Agent task (EE)
    index_large_schema,              # on-demand: every table of a very large database into the schema index (EE)
    resume_stalled_agent_tasks,      # cron (every 5 minutes): re-queue agent tasks a crashed worker left running (EE)
    run_due_agent_schedules,         # cron (every minute): start agent schedules that are due (EE)
    agent_daily_upkeep,              # cron (daily): pause ownerless org agents, apply agent run retention (EE)
    bill_platform_overage,           # cron (monthly): last month's platform overage onto Stripe invoices (EE SaaS)
    issue_pending_personal_licenses, # cron (every 15 minutes): issue paid Aicser Personal licenses still pending
    sync_cloud_users_recent,         # cron (every 5 minutes): changed users/memberships to the license server (EE SaaS, opt-in)
    sync_cloud_users_all,            # cron (nightly): every user to the license server, repairs drift (EE SaaS, opt-in)
    run_workbook,                    # on-demand: refresh live sheet ranges as owner (EE)
    run_due_workbook_schedules,      # cron (every minute): queue due workbook schedules (EE)
    score_scheduled_ml_models,       # cron (hourly): scheduled batch scoring into a refreshed dataset (EE Models)
    sweep_app_automations,           # cron (every minute): app automations not yet handled (EE Apps)
    send_shop_digests,               # cron (hourly): each shop's day summary at its hour, shop time (EE Apps)
    run_commerce_sweep,              # cron (every 15 min): unpaid hold expiry, cart reminders, payout maturity (EE Apps)
    watch_ai_quality,                # cron (daily): warn when AI answers got clearly worse this week (EE)
    watch_ai_balance,                # cron (hourly): warn before the shared AI account runs out (EE)
    deliver_messages,                # cron (every minute): queued WhatsApp/Telegram/Messenger messages, retries, retention (EE)
    dispatch_platform_events,        # cron (every minute): events to triggers and waiting agent tasks; due waits
    follow_telegram_groups,          # cron (every 10 minutes): requests in Telegram groups, evening recaps (EE)
    scan_telegram_message,           # a file or link sent in Telegram, checked for viruses, scams and spam (EE)
    write_telegram_draft,            # a draft reply for a person's own Telegram chat (EE)
    run_due_drive_links,             # cron (every 5 minutes): due exports and inbox folders (EE Drives)
    drift_retrain_ml_models,         # cron (hourly): retrain when input drift exceeds threshold (EE Models)
    watch_platform_health,           # cron (daily): drifted models and stale metrics open incidents (EE)
    export_report_file,              # on-demand: build a report/deck/workbook for a chat answer (EE exports)
    reindex_stale_knowledge_chunks,  # cron: re-embeds chunks with missing/stale embeddings, bounded batch per run
    classify_data_source_columns,    # on-demand: LLM column classification cache population (see column_semantic_classifier.py)
    ingest_knowledge_document,       # on-demand: parse+chunk+embed one KB upload (see knowledge/router.py's /create, /upload)
    process_workspace_file,          # on-demand: triage one Drive upload into its lane (files/pipeline.py)
    transcribe_recording,            # on-demand: a screen recording's voice, summary and chapters (EE)
    run_file_extraction,             # on-demand: read one file's fields with an extraction template
    fill_app_ai_fields,              # on-demand: fill an app's AI fields after saves or on request (EE Apps)
    draft_semantic_model,            # on-demand: a new connection's starter semantic model (EE)
    understand_data,                 # on-demand: one pass over new or changed data (roles, personal data, joins, model, suggestions)
    export_workspace,                # on-demand: a person's whole workspace as one zip in their Drive
    send_work_digests,               # cron (hourly): My work digest at 08:00 each person's time, only when new (opt-in)
    record_service_status,           # cron (every minute): the status page's probes and down/up emails
    refresh_exchange_rates,          # cron (daily 00:20 UTC): exchange rates for foreign-currency documents (EE)
    check_spend_alerts,              # cron (daily 07:10 UTC): AI and lakehouse budget alerts to admins (EE)
    refresh_segments,                # cron (every 5 minutes): recompute customer segments that are due (EE)
    sync_salesforce_object,          # on-demand: pull one Salesforce object into a connected Postgres data source
    sync_hubspot_object,             # on-demand: pull one HubSpot object into a connected Postgres data source
    dispatch_due_pipelines_job,
    dispatch_due_source_refreshes_job,  # cron (every minute): queue data source refreshes that are due
    refresh_data_source_job,            # on-demand: one data source's structure, views and dashboards
    poll_partner_replies_job,           # cron (every minute): partner companies' agents' replies
    colleague_due_job,                  # cron (every minute): colleague requests' reminders and dates passed
]
if _AI_JOB_FN is not None:
    _JOB_FUNCTIONS.append(_AI_JOB_FN)

_WRAPPED_FUNCTIONS = wrap_arq_functions(_JOB_FUNCTIONS)

# Jobs that legitimately run longer than the 5-minute default: model training on large tables
# and full AI analyses (long executive reports take ~8 minutes). Killed at 5 minutes they left
# work half-done — a model version stuck on "training", a report that never finished. One try:
# repeating a long job that timed out only doubles the cost.
_LONG_JOB_TIMEOUTS = {
    "train_ml_model": 3600,
    "process_ai_analyze_job": 1800,
    "export_report_file": 900,
    "run_notebook": 1900,
    "run_agent_task": 2400,
    "index_large_schema": 6 * 3600,  # a million tables, read and embedded page by page
    "run_workbook": 900,
    "refresh_data_source_job": 1800,  # re-runs every dashboard on the source
}


def _with_long_timeouts(functions):
    from arq.worker import func as arq_func

    return [
        arq_func(f, name=f.__name__, timeout=_LONG_JOB_TIMEOUTS[f.__name__], max_tries=1)
        if getattr(f, "__name__", "") in _LONG_JOB_TIMEOUTS else f
        for f in functions
    ]


_PIPELINE_RUN_FUNCTION = arq_func(
    wrap_arq_functions([run_pipeline])[0],
    name="run_pipeline",
    timeout=PIPELINE_JOB_TIMEOUT,
)
_ARQ_FUNCTIONS = [*_with_long_timeouts(_WRAPPED_FUNCTIONS), _PIPELINE_RUN_FUNCTION]
_FUNCTIONS_BY_NAME = {fn.__name__: fn for fn in _WRAPPED_FUNCTIONS}


async def _write_heartbeat() -> None:
    """Write a Redis heartbeat key so the API health endpoint knows the worker is alive."""
    try:
        import redis as _redis

        _r = _redis.from_url(REDIS_URL, socket_connect_timeout=2, socket_timeout=2)
        _r.setex(
            "aiser:worker:heartbeat", 90, "1"
        )  # TTL 90s; renewed every cron minute
        _r.close()
    except Exception as exc:
        logger.debug("worker heartbeat write failed: %s", exc)


async def worker_heartbeat(ctx: dict) -> None:
    """Cron stand-in for evaluate_alert_rules' heartbeat renewal when WORKER_CRONS_ENABLED=false."""
    await _write_heartbeat()


async def startup(ctx: dict) -> None:
    from src.shared.observability.setup import setup_observability

    setup_observability(os.getenv("OTEL_SERVICE_NAME", "aiser-worker"))
    logger.info("ARQ worker starting up")
    from src.core.os_sandbox import hide_memory

    hide_memory()
    await _write_heartbeat()
    # The search model loads on first use (seconds) and leaves when idle: holding it here cost ~500 MB
    # in a process that often doesn't need it.
    from src.shared.model_loading import unload_idle_forever

    ctx["model_unloader"] = asyncio.create_task(unload_idle_forever())
    # Trial reverts and other jobs change paid plans too: tell the license server (EE SaaS, opt-in).
    try:
        from src.modules.pricing.cloud_billing_sync import install_commit_hook

        install_commit_hook()
    except ImportError:
        pass
    await _queue_startup_cloud_sync(ctx)
    # Sensor connections read here (no separate service); AISER_PLANT_READERS=false turns it off.
    if os.getenv("AISER_PLANT_READERS", "true").strip().lower() not in ("0", "false", "no"):
        from src.core.edition import is_ee_enabled

        if is_ee_enabled():
            from src.modules.plant.runtime import run_forever

            ctx["plant_readers"] = asyncio.create_task(run_forever())
    # Route tools load on the first agent run that needs them (route_tools.ensure_route_tools),
    # so the worker doesn't carry every API router unless some route is actually exposed.


async def _queue_startup_cloud_sync(ctx: dict) -> None:
    """Push every user to the license server once when the worker starts (EE SaaS, opt-in). The
    5-minute cron only sends recent changes, so without this a new or reset license server would
    show no users until the nightly run. The fixed job id keeps several workers starting together
    (or restarts within the hour) from running it twice."""
    try:
        from src.modules.pricing import cloud_user_sync
    except ImportError:
        return
    if not cloud_user_sync.enabled():
        if getattr(cloud_user_sync.settings, "CLOUD_USER_SYNC_ENABLED", False):
            logger.warning("Cloud user sync is on but LICENSE_ADMIN_TOKEN is empty: no users reach the license server")
        return
    redis = ctx.get("redis")
    if redis is None:
        return
    try:
        await redis.enqueue_job("sync_cloud_users_all", _job_id="cloud_user_sync_startup")
        logger.info("Queued a full cloud user sync to %s", cloud_user_sync.settings.LICENSE_SERVER_URL)
    except Exception as exc:  # noqa: BLE001 - the nightly run still catches up
        logger.warning("Could not queue the startup cloud user sync: %s", exc)


async def shutdown(ctx: dict) -> None:
    from src.shared.observability.setup import shutdown_observability

    readers = ctx.get("plant_readers")
    if readers is not None:
        readers.cancel()
        await asyncio.gather(readers, return_exceptions=True)
    unloader = ctx.get("model_unloader")
    if unloader is not None:
        unloader.cancel()

    shutdown_observability()
    logger.info("ARQ worker shutting down")


class WorkerSettings:
    """ARQ worker configuration."""

    functions = _ARQ_FUNCTIONS

    on_startup = startup
    on_shutdown = shutdown

    redis_settings = REDIS_SETTINGS
    max_jobs = ARQ_MAX_JOBS
    job_timeout = 300  # 5 minutes max per job
    keep_result = 3600  # Keep results for 1 hour
    # Task functions now re-raise on failure (instead of swallowing exceptions
    # into a {"success": False} dict) so ARQ's retry mechanism and
    # job_tracing's error capture actually engage. Bound the retries so a
    # persistently-failing job doesn't retry forever.
    max_tries = 3

    # Crons off still renews the heartbeat, or /health reports the worker as down.
    cron_jobs = [cron(worker_heartbeat, minute=set(range(60)), name="worker_heartbeat")] if not WORKER_CRONS_ENABLED else [
        cron(
            _FUNCTIONS_BY_NAME["run_data_retention_cleanup"],
            hour=2,
            minute=0,
            name="daily_retention_cleanup",
        ),
        cron(
            _FUNCTIONS_BY_NAME["evaluate_alert_rules"],
            minute=set(range(60)),
            name="alert_rule_evaluation",
        ),
        cron(
            _FUNCTIONS_BY_NAME["refresh_all_active_schemas"],
            hour=set(range(0, 24, 6)),
            minute=15,
            name="schema_refresh_and_drift_check",
        ),
        cron(
            _FUNCTIONS_BY_NAME["forward_audit_events_to_siem"],
            minute=set(range(60)),
            name="audit_siem_forward",
        ),
        cron(
            _FUNCTIONS_BY_NAME["check_decision_calibration"],
            hour=3,
            minute=10,
            name="decision_calibration_nightly",
        ),
        cron(
            _FUNCTIONS_BY_NAME["run_answer_accuracy_eval"],
            hour=2,
            minute=40,
            name="answer_accuracy_nightly",
            timeout=6 * 3600,  # every golden question goes through the full AI pipeline
            max_tries=1,
        ),
        cron(
            _FUNCTIONS_BY_NAME["reindex_stale_knowledge_chunks"],
            minute={0, 15, 30, 45},
            name="knowledge_chunk_reindex",
            
        ),
        cron(
            _FUNCTIONS_BY_NAME["dispatch_due_pipelines_job"],
            minute=set(range(60)),
            name="pipeline_schedule_dispatch",
        ),
        cron(
            _FUNCTIONS_BY_NAME["dispatch_due_source_refreshes_job"],
            minute=set(range(60)),
            name="source_refresh_dispatch",
        ),
        cron(
            _FUNCTIONS_BY_NAME["poll_partner_replies_job"],
            minute=set(range(60)),
            name="partner_reply_poll",
        ),
        cron(
            _FUNCTIONS_BY_NAME["colleague_due_job"],
            minute=set(range(60)),
            name="colleague_due",
        ),
        cron(
            _FUNCTIONS_BY_NAME["run_due_notebook_schedules"],
            minute=set(range(60)),
            name="notebook_schedules",
        ),
        cron(
            _FUNCTIONS_BY_NAME["run_due_workbook_schedules"],
            minute=set(range(60)),
            name="workbook_schedules",
        ),
        cron(
            _FUNCTIONS_BY_NAME["resume_stalled_agent_tasks"],
            minute=set(range(0, 60, 5)),
            name="agent_resume_stalled",
        ),
        cron(
            _FUNCTIONS_BY_NAME["run_due_agent_schedules"],
            minute=set(range(60)),
            name="agent_schedules",
        ),
        cron(
            _FUNCTIONS_BY_NAME["agent_daily_upkeep"],
            hour={3},
            minute={40},
            name="agent_daily_upkeep",
        ),
        cron(
            _FUNCTIONS_BY_NAME["issue_pending_personal_licenses"],
            minute={2, 17, 32, 47},
            name="personal_license_issue",
        ),
        cron(
            _FUNCTIONS_BY_NAME["sync_cloud_users_recent"],
            minute=set(range(3, 60, 5)),
            name="cloud_user_sync_recent",
        ),
        cron(
            _FUNCTIONS_BY_NAME["sync_cloud_users_all"],
            hour={3},
            minute={55},
            name="cloud_user_sync_all",
            timeout=3600,
        ),
        cron(
            _FUNCTIONS_BY_NAME["bill_platform_overage"],
            day=1, hour=2, minute=15,
            name="platform_overage_billing",
        ),
        cron(
            _FUNCTIONS_BY_NAME["retrain_scheduled_ml_models"],
            minute={1, 6, 11, 16, 21, 26, 31, 36, 41, 46, 51, 56},
            name="ml_model_scheduled_retrain",
        ),
        cron(
            _FUNCTIONS_BY_NAME["score_scheduled_ml_models"],
            minute={4, 9, 14, 19, 24, 29, 34, 39, 44, 49, 54, 59},  # after retraining
            name="ml_model_scheduled_scoring",
            timeout=1800,
        ),
        cron(
            _FUNCTIONS_BY_NAME["follow_telegram_groups"],
            minute={2, 12, 22, 32, 42, 52},
            name="telegram_groups",
            timeout=1800,
        ),
        cron(
            _FUNCTIONS_BY_NAME["run_due_drive_links"],
            minute={0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55},
            name="drive_links",
            timeout=1800,
        ),
        cron(
            _FUNCTIONS_BY_NAME["refresh_exchange_rates"],
            minute=20, run_at_startup=True,  # fetches only while the day has no rates, so a missed run is caught up
            name="exchange_rates",
            timeout=120,
        ),
        cron(
            _FUNCTIONS_BY_NAME["refresh_segments"],
            minute={2, 7, 12, 17, 22, 27, 32, 37, 42, 47, 52, 57},  # each on its own schedule (05:30 UTC unless chosen)
            name="refresh_segments",
            timeout=3600,
        ),
        cron(
            _FUNCTIONS_BY_NAME["check_spend_alerts"],
            hour={7}, minute=10,
            name="spend_alerts",
            timeout=600,
        ),
        cron(
            _FUNCTIONS_BY_NAME["record_service_status"],
            minute=set(range(60)),
            name="service_status",
            timeout=50,
        ),
        cron(
            _FUNCTIONS_BY_NAME["send_work_digests"],
            minute=0,  # hourly: each person's digest goes at 08:00 in their own timezone
            name="work_digests",
            timeout=1800,
        ),
        cron(
            _FUNCTIONS_BY_NAME["dispatch_platform_events"],
            second=15,  # every minute
            name="platform_events",
            timeout=300,
        ),
        cron(
            _FUNCTIONS_BY_NAME["watch_ai_quality"],
            hour=6,
            minute=40,
            name="watch_ai_quality",
            timeout=600,
        ),
        cron(
            _FUNCTIONS_BY_NAME["watch_ai_balance"],
            minute=17,
            name="watch_ai_balance",
            timeout=60,
        ),
        cron(
            _FUNCTIONS_BY_NAME["deliver_messages"],
            minute=set(range(60)),
            name="deliver_messages",
            timeout=300,
        ),
        cron(
            _FUNCTIONS_BY_NAME["send_shop_digests"],
            minute=2,  # hourly; each shop checks its own hour in its own timezone
            name="shop_digests",
            timeout=900,
        ),
        cron(
            _FUNCTIONS_BY_NAME["run_commerce_sweep"],
            minute={7, 22, 37, 52},  # every 15 minutes
            name="commerce_sweep",
            timeout=600,
        ),
        cron(
            _FUNCTIONS_BY_NAME["sweep_app_automations"],
            second=30,  # every minute
            name="app_automation_sweep",
            timeout=300,
        ),
        cron(
            _FUNCTIONS_BY_NAME["run_scheduled_ai_decisions"],
            minute={3, 8, 13, 18, 23, 28, 33, 38, 43, 48, 53, 58},
            name="ai_decision_schedules",
            timeout=3600,
        ),
        cron(
            _FUNCTIONS_BY_NAME["run_due_quality_tests"],
            minute=25,
            name="catalog_quality_tests",
            timeout=1800,
        ),
        cron(
            _FUNCTIONS_BY_NAME["drift_retrain_ml_models"],
            minute=50,
            name="ml_model_drift_retrain",
        ),
        cron(
            _FUNCTIONS_BY_NAME["watch_platform_health"],
            hour=5,
            minute=40,
            name="platform_health_watch",
            timeout=1800,
        ),
        cron(
            _FUNCTIONS_BY_NAME["run_plant_machine_health"],
            minute=set(range(3, 60, 10)),
            name="plant_machine_health",
            timeout=280,
        ),
        cron(
            _FUNCTIONS_BY_NAME["run_compliance_jobs"],
            minute=set(range(60)),
            name="compliance_jobs",
            timeout=55,
        ),
        cron(
            _FUNCTIONS_BY_NAME["run_publishing_housekeeping"],
            minute=40,
            name="publishing_housekeeping",
        ),
        cron(
            _FUNCTIONS_BY_NAME["remind_app_secret_expiry"],
            hour=1,
            minute=35,
            name="app_secret_expiry",
        ),
        cron(
            _FUNCTIONS_BY_NAME["compact_plant_lake"],
            hour=1,
            minute=20,
            name="plant_lake_compaction",
            timeout=1800,
        ),
    ]
