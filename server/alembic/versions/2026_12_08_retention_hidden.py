"""What a plan's history window put away, so a plan with a longer one brings it back.

Revision ID: 2026_12_08_retention_hidden
Revises: 2026_12_07_recordings
"""

from alembic import op

revision = "2026_12_08_retention_hidden"
down_revision = "2026_12_07_recordings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS retention_hidden (
            kind varchar(16) NOT NULL, item_id varchar(64) NOT NULL, organization_id uuid NOT NULL,
            last_used timestamptz NOT NULL, hidden_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (kind, item_id))
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_retention_hidden_org ON retention_hidden (organization_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS retention_hidden")
