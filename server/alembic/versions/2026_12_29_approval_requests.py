"""One permanent record for requests someone has to decide (outside AI clients' changes first), shown in My work.

Revision ID: 2026_12_29_approval_requests
Revises: 2026_12_28_telegram_groups
"""

from alembic import op

revision = "2026_12_29_approval_requests"
down_revision = "2026_12_28_telegram_groups"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS approval_requests (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID,
            kind VARCHAR(40) NOT NULL,
            decider_id VARCHAR(64) NOT NULL,
            requested_by VARCHAR(64),
            title VARCHAR(300) NOT NULL,
            summary TEXT,
            href VARCHAR(500),
            payload JSONB NOT NULL DEFAULT '{}'::jsonb,
            status VARCHAR(12) NOT NULL DEFAULT 'pending',
            decided_at TIMESTAMPTZ,
            expires_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_approval_requests_organization_id ON approval_requests (organization_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_approval_requests_waiting ON approval_requests (decider_id) WHERE status = 'pending'")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS approval_requests")
