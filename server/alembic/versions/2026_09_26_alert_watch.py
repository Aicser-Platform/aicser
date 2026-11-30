"""Watch a chart: an alert rule can watch a chart's number (evaluated like its KPI) and keep the
last value and per-group breakdown so a breach can say what moved it."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects import postgresql

revision = "2026_09_26_alert_watch"
down_revision = "2026_09_26_ai_eval_runs"
branch_labels = None
depends_on = None


def _has_alert_rules() -> bool:
    # alert_rules is only created on EE (2026_05_24_alert_rules_events is edition-gated).
    return "alert_rules" in inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if not _has_alert_rules():
        return
    op.add_column("alert_rules", sa.Column("source", postgresql.JSONB(), nullable=True))
    op.add_column("alert_rules", sa.Column("last_value", sa.Float(), nullable=True))
    op.add_column("alert_rules", sa.Column("last_snapshot", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    if not _has_alert_rules():
        return
    op.drop_column("alert_rules", "last_snapshot")
    op.drop_column("alert_rules", "last_value")
    op.drop_column("alert_rules", "source")
