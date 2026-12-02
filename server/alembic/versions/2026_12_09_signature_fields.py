"""Signatures in their place in the document, and a person's own marks kept to use again.

Revision ID: 2026_12_09_signature_fields
Revises: 2026_12_08_retention_hidden
"""

from alembic import op

revision = "2026_12_09_signature_fields"
down_revision = "2026_12_08_retention_hidden"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE office_file_seals ADD COLUMN IF NOT EXISTS field_id varchar(64)")
    op.execute("ALTER TABLE office_signing_parties ADD COLUMN IF NOT EXISTS field_id varchar(64)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS office_user_marks (
            user_id varchar(64) NOT NULL, mark varchar(10) NOT NULL, image text NOT NULL,
            updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, mark))
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS office_user_marks")
    op.execute("ALTER TABLE office_signing_parties DROP COLUMN IF EXISTS field_id")
    op.execute("ALTER TABLE office_file_seals DROP COLUMN IF EXISTS field_id")
