"""The status page: minute probes of the service's parts, daily uptime and incidents.

Revision ID: 2026_12_18_status_page
Revises: 2026_12_17_chat_channels
"""

from alembic import op

revision = "2026_12_18_status_page"
down_revision = "2026_12_17_chat_channels"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS status_probes (
        at timestamptz NOT NULL, component varchar(24) NOT NULL, state varchar(12) NOT NULL, ms integer NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS ix_status_probes_component_at ON status_probes (component, at DESC);
    CREATE INDEX IF NOT EXISTS ix_status_probes_at ON status_probes (at);
    CREATE TABLE IF NOT EXISTS status_daily (
        day date NOT NULL, component varchar(24) NOT NULL, probes integer NOT NULL, up integer NOT NULL, avg_ms integer,
        PRIMARY KEY (day, component)
    );
    CREATE TABLE IF NOT EXISTS status_incidents (
        id bigserial PRIMARY KEY, component varchar(24) NOT NULL, state varchar(12) NOT NULL DEFAULT 'down',
        started_at timestamptz NOT NULL, resolved_at timestamptz, note text
    );
    CREATE INDEX IF NOT EXISTS ix_status_incidents_open ON status_incidents (component) WHERE resolved_at IS NULL;
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS status_incidents; DROP TABLE IF EXISTS status_daily; DROP TABLE IF EXISTS status_probes;")
