"""Row-level security on the most sensitive tenant tables (group 1: connections and their credentials, access rules,
outside accounts, payment accounts and requests, app definitions).

A row is visible and writable when its organization is one the person belongs to (aicser_rls_orgs(): active
user_roles), when it has no organization and is theirs, or when the transaction is system work
(app.rls = 'system'). src/core/tenant_scope.py sets both per transaction. Enforced only for a role without
superuser or BYPASSRLS (scripts/db_roles.py); FORCE covers a table's owner too.

Revision ID: 2027_01_18_tenant_rls
Revises: 2027_01_17_payment_fees
"""

from alembic import op

revision = "2027_01_18_tenant_rls"
down_revision = "2027_01_17_payment_fees"
branch_labels = None
depends_on = None

UUID_RE = "^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$"

# table -> the column naming the person who owns a row with no organization (None: such rows are system-only)
GROUP_1 = {
    "data_sources": "user_id",
    "data_source_access_grants": None,
    "data_source_rls_policies": None,
    "data_source_cls_policies": None,
    "oauth_connector_connections": None,
    "app_connections": None,
    "drive_accounts": "owner_id",
    "msg_accounts": None,
    "app_pay_accounts": None,
    "app_pay_requests": None,
    "app_definitions": "created_by",
}


def _expr(personal):
    parts = [
        "current_setting('app.rls', true) = 'system'",
        "organization_id IN (SELECT unnest(aicser_rls_orgs()))",
    ]
    if personal:
        parts.append(f"(organization_id IS NULL AND {personal} IN (SELECT unnest(aicser_rls_user_ids())))")
    return " OR ".join(parts)


def upgrade():
    op.execute(f"""
CREATE OR REPLACE FUNCTION aicser_rls_user_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH me AS (
    SELECT CASE WHEN current_setting('app.user_id', true) ~ '{UUID_RE}'
                THEN current_setting('app.user_id', true)::uuid END AS id
  )
  SELECT coalesce(array_agg(DISTINCT x) FILTER (WHERE x IS NOT NULL), '{{}}'::uuid[])
  FROM (
    SELECT me.id AS x FROM me
    UNION ALL
    SELECT v.x FROM me JOIN users u ON me.id IS NOT NULL AND (u.id = me.id OR u.user_id = me.id)
    CROSS JOIN LATERAL (VALUES (u.id), (u.user_id),
      (CASE WHEN u.provider_user_id ~ '{UUID_RE}' THEN u.provider_user_id::uuid END)) AS v(x)
  ) ids
$$""")
    op.execute("""
CREATE OR REPLACE FUNCTION aicser_rls_orgs() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT r.organization_id), '{}'::uuid[])
  FROM user_roles r
  WHERE r.is_active AND NOT r.is_deleted AND r.organization_id IS NOT NULL
    AND r.user_id IN (SELECT unnest(aicser_rls_user_ids()))
$$""")
    for table, personal in GROUP_1.items():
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
    for table in GROUP_1:
        op.execute(f"""
DO $$ BEGIN
  IF to_regclass('public.{table}') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS aicser_tenant ON public.{table}';
    EXECUTE 'ALTER TABLE public.{table} NO FORCE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE public.{table} DISABLE ROW LEVEL SECURITY';
  END IF;
END $$""")
    op.execute("DROP FUNCTION IF EXISTS aicser_rls_orgs()")
    op.execute("DROP FUNCTION IF EXISTS aicser_rls_user_ids()")
