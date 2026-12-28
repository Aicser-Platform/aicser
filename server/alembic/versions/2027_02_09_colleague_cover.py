"""Requests to colleagues' assistants that fit how people work: a date they're needed by (a reminder the day before,
and they end unanswered once it passes), the colleague a request was meant for when it went to their backup or
manager because they were away, and the team it was sent to when it went to whoever on the team had least waiting.

Revision ID: 2027_02_09_colleague_cover
Revises: 2027_02_08_partner_trust
"""

from alembic import op

revision = "2027_02_09_colleague_cover"
down_revision = "2027_02_08_partner_trust"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE colleague_requests ADD COLUMN IF NOT EXISTS due_at TIMESTAMPTZ")
    op.execute("ALTER TABLE colleague_requests ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ")
    op.execute("ALTER TABLE colleague_requests ADD COLUMN IF NOT EXISTS meant_for UUID")
    op.execute("ALTER TABLE colleague_requests ADD COLUMN IF NOT EXISTS team VARCHAR(160)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_colleague_requests_due ON colleague_requests (due_at) "
               "WHERE due_at IS NOT NULL AND status IN ('asked', 'running', 'review')")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_colleague_requests_due")
    for column in ("team", "meant_for", "reminded_at", "due_at"):
        op.execute(f"ALTER TABLE colleague_requests DROP COLUMN IF EXISTS {column}")
