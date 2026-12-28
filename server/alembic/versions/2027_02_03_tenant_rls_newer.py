"""Row-level security on the tenant tables made after 2027_01_21_tenant_rls_all: missions, learnings, the shop outbox
and marketplace payouts (by organization), and referrals (the two people in one). Same settings and rules as there.

Revision ID: 2027_02_03_tenant_rls_newer
Revises: 2027_02_02_telegram_drafts
"""

from alembic import op

revision = "2027_02_03_tenant_rls_newer"
down_revision = "2027_02_02_telegram_drafts"
branch_labels = None
depends_on = None

SYSTEM = "current_setting('app.rls', true) = 'system'"
ORG = f"{SYSTEM} OR organization_id IN (SELECT unnest(aicser_rls_orgs()))"
ME = "(SELECT unnest(aicser_rls_user_ids()))"
RULES = {
    "company_missions": ORG,
    "company_learnings": ORG,
    "commerce_outbox": ORG,
    "marketplace_payouts": ORG,
    "referral_attributions": f"{SYSTEM} OR referrer_user_id IN {ME} OR referred_user_id IN {ME}",
}


def upgrade() -> None:
    for table, rule in RULES.items():
        op.execute(f"""
DO $$ BEGIN
  IF to_regclass('public.{table}') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS aicser_tenant ON public.{table}';
    EXECUTE $p$CREATE POLICY aicser_tenant ON public.{table} FOR ALL USING ({rule}) WITH CHECK ({rule})$p$;
  END IF;
END $$""")


def downgrade() -> None:
    for table in RULES:
        op.execute(f"""
DO $$ BEGIN
  IF to_regclass('public.{table}') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS aicser_tenant ON public.{table}';
    EXECUTE 'ALTER TABLE public.{table} NO FORCE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE public.{table} DISABLE ROW LEVEL SECURITY';
  END IF;
END $$""")
