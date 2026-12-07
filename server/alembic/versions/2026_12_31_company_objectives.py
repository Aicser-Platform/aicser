"""Company goals and team leads: each department's objectives (serving the company's priorities), and which assistant
leads a department's assistants.

Revision ID: 2026_12_31_company_objectives
Revises: 2026_12_30_people_setup
"""

from alembic import op

revision = "2026_12_31_company_objectives"
down_revision = "2026_12_30_people_setup"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        DO $$ BEGIN
            IF to_regclass('company_agent_jobs') IS NOT NULL THEN
                ALTER TABLE company_agent_jobs ADD COLUMN IF NOT EXISTS lead BOOLEAN NOT NULL DEFAULT false;
            END IF;
        END $$;
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS company_objectives (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            department_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            priority_key VARCHAR(16),
            title VARCHAR(200) NOT NULL,
            measure VARCHAR(200),
            due DATE,
            owner_user_id UUID,
            agent_id UUID,
            metric JSONB,
            status VARCHAR(12) NOT NULL DEFAULT 'not_started',
            last_check_in JSONB,
            created_by UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_company_objectives_org ON company_objectives (organization_id, department_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS company_objectives")
    op.execute("ALTER TABLE IF EXISTS company_agent_jobs DROP COLUMN IF EXISTS lead")
