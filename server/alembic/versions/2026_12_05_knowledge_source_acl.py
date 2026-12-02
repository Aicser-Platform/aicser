"""Source permissions on synced knowledge documents (who Google Drive / OneDrive / SharePoint shows them to).

Revision ID: 2026_12_05_knowledge_source_acl
Revises: 2026_12_04_app_connections
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_12_05_knowledge_source_acl"
down_revision = "2026_12_04_app_connections"
branch_labels = None
depends_on = None


def upgrade() -> None:
    cols = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("knowledge_documents")}
    if "source_acl" not in cols:
        op.add_column("knowledge_documents", sa.Column("source_acl", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("knowledge_documents", "source_acl")
