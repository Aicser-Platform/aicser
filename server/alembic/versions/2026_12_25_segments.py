"""Customer segments: segmentations and each project's segments store (members live in the project's own schema,
made on first use by the segments module).

Revision ID: 2026_12_25_segments
Revises: 2026_12_24_company_view_admins
"""

from alembic import op

revision = "2026_12_25_segments"
down_revision = "2026_12_24_company_view_admins"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS segmentations (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            project_id UUID NOT NULL,
            name VARCHAR(160) NOT NULL,
            description TEXT,
            data_source_id VARCHAR(64) NOT NULL,
            table_name VARCHAR(255) NOT NULL,
            key_column VARCHAR(128) NOT NULL,
            method VARCHAR(16) NOT NULL,
            config JSONB NOT NULL DEFAULT '{}'::jsonb,
            segments JSONB NOT NULL DEFAULT '[]'::jsonb,
            artifact BYTEA,
            schedule VARCHAR(16) NOT NULL DEFAULT 'daily',
            status VARCHAR(16) NOT NULL DEFAULT 'new',
            last_error TEXT,
            last_run_at TIMESTAMPTZ,
            member_count INTEGER NOT NULL DEFAULT 0,
            sizes JSONB NOT NULL DEFAULT '{}'::jsonb,
            facts JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_by UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            deleted_at TIMESTAMPTZ
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_segmentations_org ON segmentations (organization_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_segmentations_project ON segmentations (project_id) WHERE deleted_at IS NULL")
    op.execute("""
        CREATE TABLE IF NOT EXISTS segment_stores (
            project_id UUID PRIMARY KEY,
            organization_id UUID NOT NULL,
            schema_name VARCHAR(63) NOT NULL UNIQUE,
            data_source_id VARCHAR(64),
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_segment_stores_org ON segment_stores (organization_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS segment_stores")
    op.execute("DROP TABLE IF EXISTS segmentations")
