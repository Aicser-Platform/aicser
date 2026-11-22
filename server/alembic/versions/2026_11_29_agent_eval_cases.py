"""Agent tasks that went wrong (rated not helpful with a note, failed, hit their limit) kept as test-case candidates;
an admin accepts them into the release gate (agent/evals) or dismisses them.

Revision ID: 2026_11_29_agent_eval_cases
Revises: 2026_11_29_platform_events
"""

from alembic import op

revision = "2026_11_29_agent_eval_cases"
down_revision = "2026_11_29_platform_events"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_eval_cases (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            run_id UUID NOT NULL UNIQUE,
            organization_id UUID NULL,
            goal TEXT NOT NULL,
            why VARCHAR(40) NOT NULL,
            note TEXT NULL,
            expected TEXT NULL,
            tools JSONB NOT NULL DEFAULT '[]'::jsonb,
            status VARCHAR(16) NOT NULL DEFAULT 'new',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            decided_by UUID NULL,
            decided_at TIMESTAMPTZ NULL
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_eval_cases_status ON agent_eval_cases (status, created_at DESC)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS agent_eval_cases")
