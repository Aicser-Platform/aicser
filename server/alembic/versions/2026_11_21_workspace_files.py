"""Files: uploads with triage lanes, extraction templates and readings."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_11_21_workspace_files"
down_revision = "2026_11_21_office_comments"
branch_labels = None
depends_on = None


def _base(uuid):
    return [
        sa.Column("id", uuid, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=True, server_default=sa.text("true")),
        sa.Column("is_deleted", sa.Boolean(), nullable=True, server_default=sa.text("false")),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    ]


def _scope(uuid):
    return [
        sa.Column("user_id", uuid, nullable=False),
        sa.Column("organization_id", uuid, nullable=True),
        sa.Column("project_id", uuid, nullable=True),
    ]


def upgrade() -> None:
    uuid = postgresql.UUID(as_uuid=True)
    jsonb = postgresql.JSONB()
    op.create_table(
        "extraction_templates",
        *_base(uuid),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("doc_type", sa.String(40), nullable=False),
        sa.Column("description", sa.String(500), nullable=True),
        sa.Column("instructions", sa.Text(), nullable=False, server_default=""),
        sa.Column("fields", jsonb, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("line_items", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("checks", jsonb, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("review_below", sa.Float(), nullable=False, server_default="0.85"),
        sa.Column("sensitive", sa.String(8), nullable=False, server_default="no"),
        sa.Column("starter", sa.String(40), nullable=True),
        sa.Column("destination", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        *_scope(uuid),
    )
    op.create_index("ix_extraction_templates_scope", "extraction_templates", ["organization_id", "project_id"])
    op.create_index("ix_extraction_templates_organization_id", "extraction_templates", ["organization_id"])
    op.create_index("ix_extraction_templates_project_id", "extraction_templates", ["project_id"])

    op.create_table(
        "workspace_files",
        *_base(uuid),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("ext", sa.String(16), nullable=False, server_default=""),
        sa.Column("mime", sa.String(120), nullable=True),
        sa.Column("size", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("storage_key", sa.String(512), nullable=True),
        *_scope(uuid),
        sa.Column("folder_id", uuid, sa.ForeignKey("asset_folders.id", ondelete="SET NULL"), nullable=True),
        sa.Column("kind", sa.String(16), nullable=True),
        sa.Column("kind_chosen_by", sa.String(8), nullable=True),
        sa.Column("doc_type", sa.String(40), nullable=True),
        sa.Column("status", sa.String(16), nullable=False, server_default="queued"),
        sa.Column("detail", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("links", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("template_id", uuid, sa.ForeignKey("extraction_templates.id", ondelete="SET NULL"), nullable=True),
        sa.Column("error", sa.String(500), nullable=True),
        sa.Column("text", sa.Text(), nullable=True),
        sa.CheckConstraint("kind IS NULL OR kind IN ('data', 'document', 'form', 'other')", name="ck_workspace_files_kind"),
    )
    for col in ("sha256", "user_id", "organization_id", "project_id", "folder_id"):
        op.create_index(f"ix_workspace_files_{col}", "workspace_files", [col])
    op.create_index("ix_workspace_files_scope", "workspace_files", ["organization_id", "project_id", "status"])

    op.create_table(
        "file_extractions",
        *_base(uuid),
        sa.Column("file_id", uuid, sa.ForeignKey("workspace_files.id", ondelete="CASCADE"), nullable=False),
        sa.Column("template_id", uuid, sa.ForeignKey("extraction_templates.id", ondelete="CASCADE"), nullable=False),
        sa.Column("template_version", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="queued"),
        sa.Column("result", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("evidence", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("checks", jsonb, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("corrected", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("engine", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("reviewed_by", uuid, nullable=True),
        sa.Column("output", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("error", sa.String(500), nullable=True),
        *_scope(uuid),
    )
    for col in ("file_id", "template_id", "organization_id", "project_id"):
        op.create_index(f"ix_file_extractions_{col}", "file_extractions", [col])
    op.create_index("ix_file_extractions_review", "file_extractions", ["organization_id", "project_id", "status"])


def downgrade() -> None:
    op.drop_table("file_extractions")
    op.drop_table("workspace_files")
    op.drop_table("extraction_templates")
