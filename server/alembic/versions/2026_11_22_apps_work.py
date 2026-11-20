"""Apps: work items (approvals, mentions, reminders), record comments, form analytics and drafts,
and timed-automation bookkeeping."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_11_22_apps_work"
down_revision = "2026_11_21_workspace_files"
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


def upgrade() -> None:
    uuid = postgresql.UUID(as_uuid=True)
    jsonb = postgresql.JSONB()
    app_fk = lambda: sa.ForeignKey("app_definitions.id", ondelete="CASCADE")  # noqa: E731
    view_fk = lambda: sa.ForeignKey("app_views.id", ondelete="CASCADE")  # noqa: E731
    op.create_table(
        "app_work_items", *_base(uuid),
        sa.Column("app_id", uuid, app_fk(), nullable=False),
        sa.Column("organization_id", uuid, nullable=True),
        sa.Column("entity", sa.String(48), nullable=False),
        sa.Column("record_id", uuid, nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("assignee_email", sa.String(320), nullable=True),
        sa.Column("assignee_user_id", uuid, nullable=True),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("detail", sa.Text(), nullable=True),
        sa.Column("status", sa.String(16), nullable=False, server_default="open"),
        sa.Column("automation_id", sa.String(64), nullable=True),
        sa.Column("group_key", sa.String(64), nullable=True),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decided_by", uuid, nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("note", sa.String(1000), nullable=True),
        sa.Column("meta", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
    )
    for col in ("app_id", "organization_id", "record_id", "assignee_email", "assignee_user_id", "group_key"):
        op.create_index(f"ix_app_work_items_{col}", "app_work_items", [col])
    op.create_table(
        "app_record_comments", *_base(uuid),
        sa.Column("app_id", uuid, app_fk(), nullable=False),
        sa.Column("entity", sa.String(48), nullable=False),
        sa.Column("record_id", uuid, nullable=False),
        sa.Column("author_id", uuid, nullable=False),
        sa.Column("body", sa.String(4000), nullable=False),
        sa.Column("mentions", jsonb, nullable=False, server_default=sa.text("'[]'::jsonb")),
    )
    op.create_index("ix_app_record_comments_app_id", "app_record_comments", ["app_id"])
    op.create_index("ix_app_record_comments_record_id", "app_record_comments", ["record_id"])
    op.create_table(
        "app_form_events", *_base(uuid),
        sa.Column("view_id", uuid, view_fk(), nullable=False),
        sa.Column("day", sa.DateTime(timezone=True), nullable=False),
        sa.Column("opened", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("started", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("submitted", sa.Integer(), nullable=False, server_default="0"),
        sa.UniqueConstraint("view_id", "day", name="uq_app_form_events_view_day"),
    )
    op.create_index("ix_app_form_events_view_id", "app_form_events", ["view_id"])
    op.create_table(
        "app_form_drafts", *_base(uuid),
        sa.Column("view_id", uuid, view_fk(), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("answers", jsonb, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_app_form_drafts_view_id", "app_form_drafts", ["view_id"])
    op.create_table(
        "app_timer_fired", *_base(uuid),
        sa.Column("app_id", uuid, app_fk(), nullable=False),
        sa.Column("automation_id", sa.String(64), nullable=False),
        sa.Column("record_id", uuid, nullable=False),
        sa.Column("fire_key", sa.String(64), nullable=False),
        sa.UniqueConstraint("app_id", "automation_id", "record_id", "fire_key", name="uq_app_timer_fired"),
    )


def downgrade() -> None:
    for t in ("app_timer_fired", "app_form_drafts", "app_form_events", "app_record_comments", "app_work_items"):
        op.drop_table(t)
