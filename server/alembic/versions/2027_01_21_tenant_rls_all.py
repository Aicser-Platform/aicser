"""Row-level security on every remaining tenant table (group 4), generated from the schema on 2027-01-21 and reviewed.

Same settings as groups 1-3 (2027_01_18_tenant_rls): app.rls = 'system' for work without a person; otherwise a row is
visible when its organization is one the person belongs to (aicser_rls_orgs()), and, by kind:
- ORG: organization_id; a row with no organization belongs to the person in its owner column, if the table has one.
- PROJECT: project_id, through the project's organization; same owner rule.
- CHILD: through its parent row (whose own policy applies): versions, runs, steps, comments, chunks, messages.
- NAMED / PERSONAL / SOURCE: the organization under another column name, a person's own rows, a data source's rows.
- EXTRA: what else lets a row through (a dashboard shared with the person, a chart on a dashboard they can see).
- EXCLUDED and GLOBAL: why a table has none (tests/core/test_tenant_rls_coverage.py fails on a tenant table in neither).
An index on organization_id is added where one was missing, so the filter never scans.

Revision ID: 2027_01_21_tenant_rls_all
Revises: 2027_01_20_tenant_rls_3
"""

from alembic import op

revision = "2027_01_21_tenant_rls_all"
down_revision = "2027_01_20_tenant_rls_3"
branch_labels = None
depends_on = None

SYSTEM = "current_setting('app.rls', true) = 'system'"
ORGS = "(SELECT unnest(aicser_rls_orgs()))"
ME = "(SELECT unnest(aicser_rls_user_ids()))"
ME_TEXT = "(SELECT unnest(aicser_rls_user_ids())::text)"
ORGS_TEXT = "(SELECT unnest(aicser_rls_orgs())::text)"

ORG = {  # table -> column naming the owner of a row with no organization ("" none)
    "action_destinations": "created_by",
    "action_sends": "user_id",
    "agent_devices": "user_id",
    "agent_eval_cases": "",
    "agent_mcp_servers": "created_by",
    "agent_org_agents": "owner_id",
    "agent_org_policies": "",
    "agent_runs": "user_id",
    "agent_said_once": "",
    "agent_schedules": "owner_id",
    "agent_skills": "owner_id",
    "agent_workflow_approvals": "",
    "agent_workflow_runs": "",
    "agent_workflows": "owner_id",
    "ai_decision_definitions": "created_by",
    "ai_decision_log": "user_id",
    "ai_decision_runs": "created_by",
    "ai_quality_metrics": "user_id",
    "app_goals": "created_by",
    "app_work_items": "",
    "approval_requests": "",
    "asset_folders": "user_id",
    "catalog_annotations": "",
    "catalog_changes": "",
    "catalog_follows": "user_id",
    "catalog_incidents": "",
    "catalog_quality_tests": "created_by",
    "catalog_threads": "",
    "company_agent_jobs": "",
    "company_assignments": "created_by",
    "company_objectives": "owner_user_id",
    "company_pending_people": "created_by",
    "company_people": "user_id",
    "company_reviews": "",
    "company_setups": "",
    "dashboard_shares": "",
    "dashboard_templates": "created_by",
    "data_cdc_states": "",
    "data_contracts": "owner_id",
    "data_ingestion_jobs": "created_by",
    "data_lake_objects": "",
    "data_lineage_nodes": "",
    "data_pipeline_cdc_events": "",
    "data_pipelines": "created_by",
    "drive_links": "owner_id",
    "embed_assistant_shares": "",
    "embed_assistants": "created_by",
    "event_triggers": "created_by",
    "extraction_templates": "user_id",
    "glossary_terms": "owner_user_id",
    "iceberg_table_grants": "user_id",
    "identity_groups": "",
    "llm_audit_log": "user_id",
    "llm_request_summary": "user_id",
    "master_entities": "created_by",
    "mcp_oauth_clients": "",
    "mcp_oauth_grants": "user_id",
    "ml_models": "created_by",
    "msg_contacts": "",
    "msg_threads": "",
    "office_signing_requests": "created_by",
    "organization_agent_skills": "created_by",
    "organization_agent_workflows": "created_by",
    "organization_fonts": "created_by",
    "organization_kpi_definitions": "",
    "organization_seats": "user_id",
    "organization_subscriptions": "",
    "organization_usage": "",
    "payment_history": "",
    "plant_assets": "",
    "plant_sources": "created_by",
    "plant_tags": "",
    "plant_work_orders": "created_by",
    "plant_work_targets": "",
    "platform_events": "",
    "prep_recipes": "user_id",
    "privacy_requests": "",
    "projects": "",
    "promotion_requests": "",
    "query_collections": "user_id",
    "query_execution_history": "user_id",
    "query_schedules": "user_id",
    "query_snapshots": "user_id",
    "query_tabs": "user_id",
    "recordings": "user_id",
    "retention_hidden": "",
    "sandbox_workspaces": "owner_user_id",
    "saved_queries": "user_id",
    "scim_user_links": "user_id",
    "segment_stores": "",
    "segmentations": "created_by",
    "semantic_domains": "owner_id",
    "semantic_layer_artifacts": "created_by",
    "shop_links": "",
    "telegram_groups": "",
    "usage_records": "user_id",
    "user_prompts": "user_id",
    "warehouse_queries": "user_id",
    "warehouses": "created_by",
    "watched_folders": "user_id",
    "workbooks": "user_id",
}
PROJECT = {  # keyed by project (its organization), same owner column
    "alert_rules": "created_by",
    "catalog_assets": "owner_user_id",
    "chart_collections": "user_id",
    "charts": "user_id",
    "connector_runtime_jobs": "",
    "dashboard_collections": "user_id",
    "dashboards": "created_by",
    "dbt_sync_state": "",
    "decision_cases": "created_by",
    "notebook_files": "",
    "ontology_nodes": "",
    "platform_lineage_events": "",
    "platform_policy_rules": "",
    "project_data_source": "",
    "semantic_dimensions": "",
    "semantic_metrics": "",
}
CHILD = {  # table -> (column, parent table): visible when the parent row is
    "agent_artifacts": ("run_id", "agent_runs"),
    "agent_document_versions": ("document_id", "agent_documents"),
    "agent_run_steps": ("run_id", "agent_runs"),
    "agent_workflow_versions": ("workflow_id", "agent_workflows"),
    "ai_decision_results": ("run_id", "ai_decision_runs"),
    "alert_events": ("rule_id", "alert_rules"),
    "app_form_drafts": ("view_id", "app_views"),
    "app_form_events": ("view_id", "app_views"),
    "app_record_comments": ("app_id", "app_definitions"),
    "app_timer_fired": ("app_id", "app_definitions"),
    "app_versions": ("app_id", "app_definitions"),
    "app_views": ("app_id", "app_definitions"),
    "dashboard_analytics": ("dashboard_id", "dashboards"),
    "dashboard_comments": ("dashboard_id", "dashboards"),
    "dashboard_embeds": ("dashboard_id", "dashboards"),
    "dashboard_pages": ("dashboard_id", "dashboards"),
    "dashboard_versions": ("dashboard_id", "dashboards"),
    "dashboard_widgets": ("dashboard_id", "dashboards"),
    "dashboard_charts": ("dashboard_id", "dashboards"),
    "data_lineage_edges": ("from_node_id", "data_lineage_nodes"),
    "data_model_relationships": ("data_source_id", "data_sources"),
    "data_pipeline_sheets": ("pipeline_id", "data_pipelines"),
    "data_source_cls_rules": ("policy_id", "data_source_cls_policies"),
    "data_source_rls_rules": ("policy_id", "data_source_rls_policies"),
    "decision_evidence_items": ("case_id", "decision_cases"),
    "document_chunks": ("document_id", "knowledge_documents"),
    "drive_runs": ("link_id", "drive_links"),
    "embed_assistant_versions": ("assistant_id", "embed_assistants"),
    "event_trigger_fires": ("trigger_id", "event_triggers"),
    "identity_group_members": ("group_id", "identity_groups"),
    "knowledge_documents": ("data_source_id", "data_sources"),
    "ml_model_versions": ("model_id", "ml_models"),
    "ml_prediction_logs": ("model_id", "ml_models"),
    "msg_handovers": ("thread_id", "msg_threads"),
    "msg_identities": ("contact_id", "msg_contacts"),
    "msg_messages": ("thread_id", "msg_threads"),
    "msg_templates": ("account_id", "msg_accounts"),
    "notebook_audit_events": ("notebook_id", "notebooks"),
    "notebook_comments": ("notebook_id", "notebooks"),
    "notebook_runs": ("notebook_id", "notebooks"),
    "notebook_schedules": ("notebook_id", "notebooks"),
    "notebook_versions": ("notebook_id", "notebooks"),
    "office_file_comments": ("file_id", "office_files"),
    "office_file_seals": ("file_id", "office_files"),
    "office_file_versions": ("file_id", "office_files"),
    "office_remote_sessions": ("file_id", "office_files"),
    "office_signing_parties": ("request_id", "office_signing_requests"),
    "ontology_edges": ("src_id", "ontology_nodes"),
    "prep_recipe_versions": ("recipe_id", "prep_recipes"),
    "saved_asset": ("conversation_id", "conversation"),
    "saved_query_versions": ("saved_query_id", "saved_queries"),
    "semantic_column_classifications": ("data_source_id", "data_sources"),
    "semantic_domain_sources": ("domain_id", "semantic_domains"),
    "shop_customer_chats": ("app_id", "app_definitions"),
    "shop_messages": ("app_id", "app_definitions"),
    "shop_questions": ("app_id", "app_definitions"),
    "workbook_audit_events": ("workbook_id", "workbooks"),
    "workbook_comments": ("workbook_id", "workbooks"),
    "workbook_runs": ("workbook_id", "workbooks"),
    "workbook_schedules": ("workbook_id", "workbooks"),
    "workbook_versions": ("workbook_id", "workbooks"),
}
EXTRA = {  # what else lets a row through, beyond its organization or project
    "dashboards": "OR id IN (SELECT dashboard_id FROM dashboard_shares WHERE shared_with IN {ME} AND coalesce(is_active, true) AND NOT coalesce(is_deleted, false))",
    "charts": "OR id IN (SELECT chart_id FROM dashboard_charts)",
    "ontology_nodes": "OR tenant_id::text IN (SELECT unnest(aicser_rls_orgs())::text)",
    "decision_cases": "OR tenant_id::text IN (SELECT unnest(aicser_rls_orgs())::text)",
    "platform_lineage_events": "OR data_source_id::text IN (SELECT id::text FROM data_sources) OR actor_user_id::text IN (SELECT unnest(aicser_rls_user_ids())::text)",
    "semantic_dimensions": "OR data_source_id::text IN (SELECT id::text FROM data_sources)",
    "semantic_metrics": "OR data_source_id::text IN (SELECT id::text FROM data_sources)",
    "notebook_files": "OR notebook_id IN (SELECT id FROM notebooks)",
    "dashboard_shares": "OR shared_with IN {ME}",
    "embed_assistant_shares": "OR shared_with IN {ME}",
    "embed_assistants": "OR id IN (SELECT assistant_id FROM embed_assistant_shares WHERE shared_with IN {ME})",
}
EXCLUDED = {  # no row-level security, and why (tests/core/test_tenant_rls_coverage.py keeps this list honest)
    "user_roles": "who belongs where: aicser_rls_orgs() reads it; accepting an invitation writes a membership the person doesn't have yet",
    "organization_invitations": "opened by the invitee before they are a member (the invitation's token is the permission)",
    "company_group_members": "a group of companies spans organizations by design",
    "feed_posts": "the public feed is read across organizations; visibility is decided per post",
    "feed_collections": "public feed collections",
    "feed_events": "public feed activity",
    "feed_post_images": "public feed images",
    "share_links": "opened by its slug by people outside the organization; the link's own access rule applies (share_links/router.py)",
    "data_shares": "opened by its token by a partner outside the organization",
}

NAMED = {  # the organization under another column name (compared as text: some are text, some uuid)
    "audit_logs": "org_id",
    "audit_seals": "org_id",
    "audit_seal_starts": "org_id",
    "stream_definitions": "org_id",
}
PERSONAL = {  # a person's own rows
    "chat_voice": "user_id",
    "office_user_marks": "user_id",
    "feed_chat_drafts": "user_id",
    "scheduled_emails": "user_id",
    "push_subscriptions": "user_id",
    "onboarding_analytics": "user_id",
    "onboarding_friction_logs": "user_id",
    "personal_licenses": "user_id",
}
SOURCE = {  # rows of a data source (the source's own policy applies); the person's own rows too where there's an owner
    "data_queries": "user_id",
    "schema_table_index": "",
    "schema_column_index": "",
}
GLOBAL = {  # not tenant data, or reached only by system work and other libraries' own connections
    "alembic_version": "the migrations' own record",
    "telegram_private_scan": "a person's own Telegram account, by Telegram id; no organization data (2027_02_01)",
    "telegram_draft_chats": "the same person's chosen chats, encrypted (2027_02_02)",
    "telegram_draft_messages": "the same, encrypted, seven days", "telegram_drafts": "the same, encrypted, seven days",
    "roles": "the role catalog every organization uses",
    "permissions": "the permission catalog",
    "role_permissions": "the role catalog's grants",
    "subscription_plans": "the plans on sale",
    "system_settings": "the installation's settings",
    "status_daily": "the public status page", "status_incidents": "the public status page", "status_probes": "the public status page",
    "fx_rates": "exchange rates everyone uses",
    "license_state": "the installation's licence",
    "users": "the people directory: sign-in, invitations and sharing look people up across organizations",
    "organizations": "the organization directory: sign-in and switching organizations read it",
    "company_groups": "a group of companies spans organizations by design",
    "password_reset_tokens": "used before sign-in (the token is the permission)",
    "two_factor_pending_logins": "used before sign-in finishes",
    "checkpoint_blobs": "LangGraph's state, on its own connection by thread id (not exposed by any route)",
    "checkpoint_migrations": "LangGraph's state", "checkpoint_writes": "LangGraph's state", "checkpoints": "LangGraph's state",
    "iceberg_tables": "the lake catalog on pyiceberg's own connection; table grants decide access (iceberg_table_grants)",
    "iceberg_namespace_properties": "the lake catalog",
    "file_storage": "bytes behind a storage key; the record holding the key (data source, document, file) decides access",
    "msg_inbox": "incoming webhooks queued before they are matched to an organization (system work only)",
    "org_llm_spend": "spending counters the quota service reads as system work",
    "ai_eval_runs": "the release gate's runs (Aicser's own quality numbers)",
    "catalog_quality_results": "results of a quality test, read through the test (catalog_quality_tests)",
    "asset_revisions": "an asset's history, read through the asset it belongs to",
    "query_patterns": "learned question-to-SQL patterns the assistant retrieves as system work",
    "plugin_enablements": "which plug-ins an installation or organization turned on, read at start-up as system work",
    "agent_write_claims": "short-lived locks between tasks, held and released as system work",
    "feed_author_follows": "the public feed", "feed_comment_reactions": "the public feed", "feed_comments": "the public feed",
    "feed_digest_subscriptions": "the public feed", "feed_interactions": "the public feed", "feed_notifications": "the public feed",
    "feed_post_attachments": "the public feed", "feed_shares": "the public feed", "feed_snapshots": "the public feed",
    "feed_views": "the public feed",
    "feed_collection_items": "the public feed",
}


# organization_id stored as text in these (older tables): compared as text; the uuid ones keep their index.
TEXT_ORG = {"llm_audit_log", "llm_request_summary", "query_collections", "query_execution_history", "query_schedules",
            "query_snapshots", "query_tabs", "saved_queries"}


def _owner(col: str) -> str:
    return f" OR (organization_id IS NULL AND {col}::text IN {ME_TEXT})" if col else ""


def rules():
    out = {}
    for t, col in ORG.items():
        org = f"organization_id IN {ORGS_TEXT}" if t in TEXT_ORG else f"organization_id IN {ORGS}"
        out[t] = f"{SYSTEM} OR {org}" + (_owner(col) if col else "")
    for t, col in PROJECT.items():
        own = f" OR (project_id IS NULL AND {col}::text IN {ME_TEXT})" if col else ""
        out[t] = f"{SYSTEM} OR project_id IN (SELECT id FROM projects WHERE organization_id IN {ORGS}){own}"
    for t, (col, parent) in CHILD.items():
        out[t] = f"{SYSTEM} OR {col} IN (SELECT id FROM {parent})"
    for t, col in NAMED.items():
        out[t] = f"{SYSTEM} OR {col}::text IN {ORGS_TEXT}"
    for t, col in PERSONAL.items():
        out[t] = f"{SYSTEM} OR {col}::text IN {ME_TEXT}"
    for t, col in SOURCE.items():
        out[t] = f"{SYSTEM} OR data_source_id::text IN (SELECT id::text FROM data_sources)" + (
            f" OR {col}::text IN {ME_TEXT}" if col else "")
    for t, extra in EXTRA.items():
        out[t] = out[t] + " " + extra.replace("{ME}", ME)
    return out


def upgrade():
    for table, rule in rules().items():
        op.execute(f"""
DO $$ BEGIN
  IF to_regclass('public.{table}') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS aicser_tenant ON public.{table}';
    EXECUTE $p$CREATE POLICY aicser_tenant ON public.{table} FOR ALL USING ({rule}) WITH CHECK ({rule})$p$;
  END IF;
END $$""")
    for table in ORG:
        op.execute(f"""
DO $$ BEGIN
  IF to_regclass('public.{table}') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
      WHERE i.indrelid = 'public.{table}'::regclass AND a.attname = 'organization_id') THEN
    EXECUTE 'CREATE INDEX ix_{table[:40]}_rls_org ON public.{table} (organization_id)';
  END IF;
END $$""")


def downgrade():
    for table in rules():
        op.execute(f"""
DO $$ BEGIN
  IF to_regclass('public.{table}') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS aicser_tenant ON public.{table}';
    EXECUTE 'ALTER TABLE public.{table} NO FORCE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE public.{table} DISABLE ROW LEVEL SECURITY';
  END IF;
END $$""")
