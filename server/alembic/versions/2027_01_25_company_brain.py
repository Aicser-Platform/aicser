"""Company Brain: cross-functional missions (octopus pods) and closed-loop organizational learnings.

Revision ID: 2027_01_25_company_brain
Revises: 2027_01_24_commerce_outbox
"""

from alembic import op

revision = "2027_01_25_company_brain"
down_revision = "2027_01_24_commerce_outbox"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS company_missions (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            title VARCHAR(200) NOT NULL,
            brief TEXT NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'active',
            objective_id UUID NULL,
            lead_user_id UUID NOT NULL,
            department_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
            member_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
            agent_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
            target_metric JSONB NULL,
            budget_credits DOUBLE PRECISION NULL,
            blockers JSONB NOT NULL DEFAULT '[]'::jsonb,
            decision_log JSONB NOT NULL DEFAULT '[]'::jsonb,
            outcome_summary TEXT NULL,
            target_date DATE NULL,
            created_by UUID NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            closed_at TIMESTAMPTZ NULL
        )""")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_company_missions_org_status "
        "ON company_missions (organization_id, status, updated_at DESC)"
    )

    op.execute("""
        CREATE TABLE IF NOT EXISTS company_learnings (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            title VARCHAR(200) NOT NULL,
            hypothesis TEXT NULL,
            decision_taken TEXT NULL,
            outcome_summary TEXT NOT NULL,
            playbook_rule TEXT NULL,
            verdict VARCHAR(16) NOT NULL DEFAULT 'validated',
            confidence VARCHAR(12) NOT NULL DEFAULT 'medium',
            metric_delta JSONB NULL,
            tags JSONB NOT NULL DEFAULT '[]'::jsonb,
            evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
            objective_id UUID NULL,
            assignment_id UUID NULL,
            mission_id UUID NULL,
            source_agent_id UUID NULL,
            created_by UUID NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_company_learnings_org_verdict "
        "ON company_learnings (organization_id, verdict, created_at DESC)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_company_learnings_assignment "
        "ON company_learnings (organization_id, assignment_id)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS company_learnings")
    op.execute("DROP TABLE IF EXISTS company_missions")
