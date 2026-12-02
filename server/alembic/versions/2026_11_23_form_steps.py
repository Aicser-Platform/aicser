"""Forms: how many people reached each step or question (drop-off)."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_11_23_form_steps"
down_revision = "2026_11_22_apps_work"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("app_form_events", sa.Column("steps", postgresql.JSONB(), nullable=False,
                                               server_default=sa.text("'{}'::jsonb")))


def downgrade() -> None:
    op.drop_column("app_form_events", "steps")
