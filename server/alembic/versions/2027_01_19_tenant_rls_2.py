"""Row-level security, group 2: what people and agents write and keep (agent documents and memories, chat channels,
file extractions, knowledge libraries, notebooks, workspace files, report templates, data profiles) and the
organization's machine credentials (API keys, SCIM tokens). Same rule as group 1 (2027_01_18_tenant_rls); Office files
wait for a rule that also lets through what is shared with the person.

Revision ID: 2027_01_19_tenant_rls_2
Revises: 2027_01_18_tenant_rls
"""

from alembic import op

revision = "2027_01_19_tenant_rls_2"
down_revision = "2027_01_18_tenant_rls"
branch_labels = None
depends_on = None

# table -> the column naming the person who owns a row with no organization (None: such rows are system-only)
GROUP_2 = {
    "agent_documents": "created_by",
    "agent_memories": "user_id",
    "chat_channels": None,
    "file_extractions": "user_id",
    "knowledge_libraries": "created_by",
    "notebooks": "user_id",
    "workspace_files": "user_id",
    "report_templates": "created_by",
    "data_asset_profiles": None,
    "platform_api_keys": "user_id",
    "scim_tokens": None,
}


def _expr(personal):
    parts = [
        "current_setting('app.rls', true) = 'system'",
        "organization_id IN (SELECT unnest(aicser_rls_orgs()))",
    ]
    if personal:
        parts.append(f"(organization_id IS NULL AND {personal}::text IN (SELECT unnest(aicser_rls_user_ids())::text))")
    return " OR ".join(parts)


def upgrade():
    for table, personal in GROUP_2.items():
        op.execute(f"""
DO $$ BEGIN
  IF to_regclass('public.{table}') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS aicser_tenant ON public.{table}';
    EXECUTE $p$CREATE POLICY aicser_tenant ON public.{table} FOR ALL
      USING ({_expr(personal)}) WITH CHECK ({_expr(personal)})$p$;
  END IF;
END $$""")


def downgrade():
    for table in GROUP_2:
        op.execute(f"""
DO $$ BEGIN
  IF to_regclass('public.{table}') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS aicser_tenant ON public.{table}';
    EXECUTE 'ALTER TABLE public.{table} NO FORCE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE public.{table} DISABLE ROW LEVEL SECURITY';
  END IF;
END $$""")
