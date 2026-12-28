"""One person's AI assistant asking a colleague's: the request, who it is for, the task that answers it (working as
that colleague, with their access), the answer and where it stands. Behind the tenant row-level rule.

Revision ID: 2027_02_05_colleague_requests
Revises: 2027_02_04_agent_exchange
"""

from alembic import op

revision = "2027_02_05_colleague_requests"
down_revision = "2027_02_04_agent_exchange"
branch_labels = None
depends_on = None

RULE = "current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS colleague_requests (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            from_user UUID NOT NULL,
            to_user UUID NOT NULL,
            from_run UUID,
            to_run UUID,
            request TEXT NOT NULL,
            answer TEXT,
            status VARCHAR(16) NOT NULL DEFAULT 'asked',
            review_answer BOOLEAN NOT NULL DEFAULT true,
            channel_id UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_colleague_requests_to ON colleague_requests (organization_id, to_user, status)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_colleague_requests_from ON colleague_requests (organization_id, from_user, created_at)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_colleague_requests_to_run ON colleague_requests (to_run)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_colleague_requests_from_run ON colleague_requests (from_run)")
    op.execute("ALTER TABLE colleague_requests ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE colleague_requests FORCE ROW LEVEL SECURITY")
    op.execute("DROP POLICY IF EXISTS aicser_tenant ON colleague_requests")
    op.execute(f"CREATE POLICY aicser_tenant ON colleague_requests FOR ALL USING ({RULE}) WITH CHECK ({RULE})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS colleague_requests")
