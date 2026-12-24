"""The company's shape: projects marked as departments, where people sit, the job each AI agent holds.

Revision ID: 2026_12_12_company_structure
Revises: 2026_12_11_agent_said_once
"""

from alembic import op
import sqlalchemy as sa

revision = "2026_12_12_company_structure"
down_revision = "2026_12_11_agent_said_once"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # A department is a project marked as one: what it does, who heads it, the department it is part of.
    op.execute("ALTER TABLE projects ADD COLUMN IF NOT EXISTS department_function varchar(40)")
    op.execute("ALTER TABLE projects ADD COLUMN IF NOT EXISTS parent_department_id uuid REFERENCES projects(id) ON DELETE SET NULL")
    op.execute("ALTER TABLE projects ADD COLUMN IF NOT EXISTS head_user_id uuid")
    op.execute("""
        CREATE TABLE IF NOT EXISTS company_people (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id uuid NOT NULL,
            user_id uuid NOT NULL,
            department_id uuid REFERENCES projects(id) ON DELETE SET NULL,
            title varchar(120),
            manager_user_id uuid,
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT uq_company_people_member UNIQUE (organization_id, user_id))
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_company_people_organization_id ON company_people (organization_id)")
    if "embed_assistants" in sa.inspect(op.get_bind()).get_table_names():
        op.execute("""
            CREATE TABLE IF NOT EXISTS company_agent_jobs (
                agent_id uuid PRIMARY KEY REFERENCES embed_assistants(id) ON DELETE CASCADE,
                organization_id uuid NOT NULL,
                title varchar(120) NOT NULL,
                accountable_user_id uuid NOT NULL,
                responsibilities text,
                risk varchar(8) NOT NULL DEFAULT 'low',
                updated_by uuid,
                created_at timestamptz NOT NULL DEFAULT now(),
                updated_at timestamptz NOT NULL DEFAULT now())
        """)
        op.execute("CREATE INDEX IF NOT EXISTS ix_company_agent_jobs_organization_id ON company_agent_jobs (organization_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS company_agent_jobs")
    op.execute("DROP TABLE IF EXISTS company_people")
    op.execute("ALTER TABLE projects DROP COLUMN IF EXISTS head_user_id")
    op.execute("ALTER TABLE projects DROP COLUMN IF EXISTS parent_department_id")
    op.execute("ALTER TABLE projects DROP COLUMN IF EXISTS department_function")
