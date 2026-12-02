"""One event stream for the platform (src/core/events.py): what happened (an order placed, stock low, a record
changed, an alert fired, a task finished), triggers that act on it, and each trigger's firings (once per event).

Revision ID: 2026_11_29_platform_events
Revises: 2026_11_28_agent_autonomy
"""

from alembic import op

revision = "2026_11_29_platform_events"
down_revision = "2026_11_28_agent_autonomy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS platform_events (
            id BIGSERIAL PRIMARY KEY,
            organization_id UUID NULL,
            type VARCHAR(80) NOT NULL,
            subject VARCHAR(200) NULL,
            payload JSONB NOT NULL DEFAULT '{}'::jsonb,
            actor_id UUID NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            dispatched_at TIMESTAMPTZ NULL
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_platform_events_pending ON platform_events (id) WHERE dispatched_at IS NULL")
    op.execute("CREATE INDEX IF NOT EXISTS ix_platform_events_org_type ON platform_events (organization_id, type, id DESC)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS event_triggers (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            project_id UUID NULL,
            name VARCHAR(200) NOT NULL,
            event_type VARCHAR(80) NOT NULL,
            conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
            action JSONB NOT NULL,
            enabled BOOLEAN NOT NULL DEFAULT true,
            created_by UUID NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            last_fired_at TIMESTAMPTZ NULL,
            fires INTEGER NOT NULL DEFAULT 0
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_event_triggers_org_type ON event_triggers (organization_id, event_type) WHERE enabled")
    op.execute("""
        CREATE TABLE IF NOT EXISTS event_trigger_fires (
            trigger_id UUID NOT NULL REFERENCES event_triggers(id) ON DELETE CASCADE,
            event_id BIGINT NOT NULL,
            fired_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            outcome VARCHAR(40) NULL,
            detail TEXT NULL,
            PRIMARY KEY (trigger_id, event_id)
        )""")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS event_trigger_fires")
    op.execute("DROP TABLE IF EXISTS event_triggers")
    op.execute("DROP TABLE IF EXISTS platform_events")
