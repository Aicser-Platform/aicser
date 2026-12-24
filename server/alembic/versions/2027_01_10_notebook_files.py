"""Files kept with a notebook.

Revision ID: 2027_01_10_notebook_files
Revises: 2027_01_09_schema_index_scale
"""

from alembic import op

revision = "2027_01_10_notebook_files"
down_revision = "2027_01_09_schema_index_scale"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS notebook_files (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            notebook_id UUID NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
            name VARCHAR(160) NOT NULL,
            size INTEGER NOT NULL,
            object_key TEXT NOT NULL,
            project_id UUID,
            added_by UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_notebook_files_name UNIQUE (notebook_id, name)
        )
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS notebook_files")
