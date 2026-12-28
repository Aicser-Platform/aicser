"""Each organization's own AI evals: questions with the answer it expects (from liked answers, certified metrics or a
person), and the graded runs over them. Both behind the tenant row-level rule.

Revision ID: 2027_02_01_org_ai_evals
Revises: 2027_01_31_partner_payouts
"""

from alembic import op

revision = "2027_02_01_org_ai_evals"
down_revision = "2027_01_31_partner_payouts"
branch_labels = None
depends_on = None

RULE = "current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))"


def _protect(table: str) -> None:
    op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(f"DROP POLICY IF EXISTS aicser_tenant ON {table}")
    op.execute(f"CREATE POLICY aicser_tenant ON {table} FOR ALL USING ({RULE}) WITH CHECK ({RULE})")


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS ai_org_eval_cases (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
            data_source_id VARCHAR(64) NOT NULL,
            question TEXT NOT NULL,
            expected_sql TEXT,
            source VARCHAR(24) NOT NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'active',
            note TEXT,
            origin_id VARCHAR(64),
            created_by UUID,
            last_result JSONB,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_ai_org_eval_cases_org ON ai_org_eval_cases (organization_id, status)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS ai_org_eval_runs (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
            trigger VARCHAR(16) NOT NULL,
            status VARCHAR(16) NOT NULL,
            cases INTEGER,
            report JSONB,
            failures JSONB,
            error VARCHAR(500),
            started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            finished_at TIMESTAMPTZ
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_ai_org_eval_runs_org ON ai_org_eval_runs (organization_id, started_at)")
    _protect("ai_org_eval_cases")
    _protect("ai_org_eval_runs")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS ai_org_eval_runs")
    op.execute("DROP TABLE IF EXISTS ai_org_eval_cases")
