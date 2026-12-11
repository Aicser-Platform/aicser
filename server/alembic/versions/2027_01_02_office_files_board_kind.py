"""Allow 'board' kind in office_files.

Revision ID: 2027_01_02_board_kind
Revises: 2027_01_01_company_groups
"""

from alembic import op

revision = "2027_01_02_board_kind"
down_revision = "2027_01_01_company_groups"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE office_files DROP CONSTRAINT IF EXISTS ck_office_files_kind")
    op.execute(
        "ALTER TABLE office_files ADD CONSTRAINT ck_office_files_kind "
        "CHECK (kind IN ('document', 'presentation', 'board'))"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE office_files DROP CONSTRAINT IF EXISTS ck_office_files_kind")
    op.execute(
        "ALTER TABLE office_files ADD CONSTRAINT ck_office_files_kind "
        "CHECK (kind IN ('document', 'presentation'))"
    )
