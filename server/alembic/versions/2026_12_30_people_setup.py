"""Setting up an organization's people: what the directory says about each person (title, department, manager),
where each person's placement came from, and placements waiting for invited people to join.

Revision ID: 2026_12_30_people_setup
Revises: 2026_12_29_approval_requests
"""

from alembic import op

revision = "2026_12_30_people_setup"
down_revision = "2026_12_29_approval_requests"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE scim_user_links ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb")
    op.execute("""
        DO $$ BEGIN
            IF to_regclass('company_people') IS NOT NULL THEN
                ALTER TABLE company_people ADD COLUMN IF NOT EXISTS source VARCHAR(12) NOT NULL DEFAULT 'manual';
            END IF;
        END $$;
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS company_pending_people (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            email VARCHAR(320) NOT NULL,
            department_id UUID REFERENCES projects(id) ON DELETE SET NULL,
            title VARCHAR(120),
            manager_email VARCHAR(320),
            created_by UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_company_pending_people UNIQUE (organization_id, email)
        )
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS company_pending_people")
    op.execute("ALTER TABLE scim_user_links DROP COLUMN IF EXISTS attributes")
    op.execute("""
        DO $$ BEGIN
            IF to_regclass('company_people') IS NOT NULL THEN
                ALTER TABLE company_people DROP COLUMN IF EXISTS source;
            END IF;
        END $$;
    """)
