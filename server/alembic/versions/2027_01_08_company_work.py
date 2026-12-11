"""Company work: assignments, what an assistant may decide alone, and one writer per document.

Revision ID: 2027_01_08_company_work
Revises: 2027_01_07_chat_voice
"""

from alembic import op

revision = "2027_01_08_company_work"
down_revision = "2027_01_07_chat_voice"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE IF EXISTS company_agent_jobs ADD COLUMN IF NOT EXISTS authority JSONB NOT NULL DEFAULT '{}'::jsonb")
    # No foreign keys: departments, goals and assistants belong to the enterprise edition and may not exist.
    op.execute("""
        CREATE TABLE IF NOT EXISTS company_assignments (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            department_id UUID,
            objective_id UUID,
            routine BOOLEAN NOT NULL DEFAULT false,
            title VARCHAR(200) NOT NULL,
            brief TEXT,
            done_when TEXT,
            status VARCHAR(12) NOT NULL DEFAULT 'open',
            assignee_agent_id UUID,
            assignee_user_id UUID,
            accountable_user_id UUID NOT NULL,
            parent_id UUID,
            due DATE,
            budget_credits DOUBLE PRECISION,
            run_id UUID,
            attempts INTEGER NOT NULL DEFAULT 0,
            result JSONB,
            review JSONB,
            conflict JSONB,
            expected JSONB,
            measured JSONB,
            source JSONB,
            history JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_by UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            started_at TIMESTAMPTZ,
            finished_at TIMESTAMPTZ
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_company_assignments_org ON company_assignments (organization_id, status, created_at DESC)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_company_assignments_run ON company_assignments (run_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_company_assignments_person ON company_assignments (accountable_user_id, status)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_write_claims (
            record_id VARCHAR(64) PRIMARY KEY,
            root_run_id UUID NOT NULL,
            until TIMESTAMPTZ NOT NULL
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_write_claims_run ON agent_write_claims (root_run_id)")
    op.execute("""
        DO $$ BEGIN
            IF to_regclass('agent_runs') IS NOT NULL THEN
                EXECUTE 'CREATE INDEX IF NOT EXISTS ix_agent_runs_assignment ON agent_runs ((context->>''assignment_id'')) '
                        'WHERE context ? ''assignment_id''';
            END IF;
        END $$""")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_agent_runs_assignment")
    op.execute("DROP TABLE IF EXISTS agent_write_claims")
    op.execute("DROP TABLE IF EXISTS company_assignments")
    op.execute("ALTER TABLE IF EXISTS company_agent_jobs DROP COLUMN IF EXISTS authority")
