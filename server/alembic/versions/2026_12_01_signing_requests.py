"""Parties asked to sign one frozen version of a document.

Revision ID: 2026_12_01_signing_requests
Revises: 2026_11_30_office_file_seals
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_12_01_signing_requests"
down_revision = "2026_11_30_office_file_seals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("office_file_seals", sa.Column("disclosure", sa.String(2000), nullable=True))
    op.add_column("office_file_seals", sa.Column("signer_email", sa.String(200), nullable=True))
    op.add_column("office_file_seals", sa.Column("auth_method", sa.String(20), nullable=True))
    uuid = postgresql.UUID(as_uuid=True)
    op.create_table(
        "office_signing_requests",
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("file_id", uuid, sa.ForeignKey("office_files.id", ondelete="CASCADE"), nullable=False),
        sa.Column("organization_id", uuid, nullable=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("order_mode", sa.String(20), nullable=False),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("sender_name", sa.String(200), nullable=False),
        sa.Column("disclosure", sa.String(2000), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("status IN ('sent', 'completed', 'declined', 'superseded')", name="ck_office_signing_status"),
        sa.CheckConstraint("order_mode IN ('sequential', 'parallel')", name="ck_office_signing_order"),
    )
    op.create_index("ix_office_signing_requests_file", "office_signing_requests", ["file_id", "sent_at"])
    op.create_table(
        "office_signing_parties",
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("request_id", uuid, sa.ForeignKey("office_signing_requests.id", ondelete="CASCADE"), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("user_id", sa.String(64), nullable=True),
        sa.Column("email", sa.String(200), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("mark", sa.String(10), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=True),
        sa.Column("code_hash", sa.String(64), nullable=True),
        sa.Column("code_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("code_sent_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("code_fails", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("auth_method", sa.String(20), nullable=True),
        sa.Column("disclosure", sa.String(2000), nullable=True),
        sa.Column("declined_reason", sa.String(500), nullable=True),
        sa.Column("seal_id", uuid, nullable=True),
        sa.Column("ip_address", sa.String(64), nullable=True),
        sa.Column("acted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("kind IN ('member', 'guest')", name="ck_office_signing_party_kind"),
        sa.CheckConstraint("mark IN ('sign', 'stamp', 'thumb')", name="ck_office_signing_party_mark"),
        sa.CheckConstraint("status IN ('pending', 'current', 'signed', 'declined')", name="ck_office_signing_party_status"),
    )
    op.create_index("ix_office_signing_parties_request", "office_signing_parties", ["request_id", "position"])
    op.create_index("ix_office_signing_parties_token", "office_signing_parties", ["token_hash"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_office_signing_parties_token", table_name="office_signing_parties")
    op.drop_index("ix_office_signing_parties_request", table_name="office_signing_parties")
    op.drop_table("office_signing_parties")
    op.drop_index("ix_office_signing_requests_file", table_name="office_signing_requests")
    op.drop_table("office_signing_requests")
    op.drop_column("office_file_seals", "auth_method")
    op.drop_column("office_file_seals", "signer_email")
    op.drop_column("office_file_seals", "disclosure")
