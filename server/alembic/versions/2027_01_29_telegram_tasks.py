"""Requests found in Telegram groups (ee/modules/telegram/tasks.py): a group's recent messages, the tasks read from
them, and when each person last got a recap.

Revision ID: 2027_01_29_telegram_tasks
Revises: 2027_01_28_share_referrals
"""

from alembic import op

revision = "2027_01_29_telegram_tasks"
down_revision = "2027_01_28_share_referrals"
branch_labels = None
depends_on = None

TABLES = ("telegram_group_messages", "telegram_tasks", "telegram_recaps")
RULE = "current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))"


def upgrade() -> None:
    op.execute(
        "ALTER TABLE telegram_groups ADD COLUMN IF NOT EXISTS recap BOOLEAN NOT NULL DEFAULT false"
    )
    # Kept seven days. body: encrypted {who, username, text}.
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_group_messages (
            id BIGSERIAL PRIMARY KEY,
            organization_id UUID NOT NULL,
            group_id UUID NOT NULL REFERENCES telegram_groups (id) ON DELETE CASCADE,
            message_id BIGINT NOT NULL,
            sender_id VARCHAR(32) NOT NULL,
            reply_to BIGINT NULL,
            body TEXT NOT NULL,
            sent_at TIMESTAMPTZ NOT NULL,
            read_at TIMESTAMPTZ NULL,
            CONSTRAINT uq_telegram_group_messages UNIQUE (group_id, message_id)
        )""")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_telegram_group_messages_org ON telegram_group_messages (organization_id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_telegram_group_messages_sent ON telegram_group_messages (sent_at)"
    )
    # The group's title and link are copied: tasks outlive a disconnected group.
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_tasks (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            group_id UUID NOT NULL,
            group_title VARCHAR(255) NULL,
            message_id BIGINT NOT NULL,
            link VARCHAR(120) NULL,
            title VARCHAR(200) NOT NULL,
            requester VARCHAR(80) NOT NULL,
            assignee VARCHAR(80) NULL,
            assignee_tg VARCHAR(32) NULL,
            assignee_user_id UUID NULL,
            due DATE NULL,
            status VARCHAR(12) NOT NULL DEFAULT 'open',
            looks_done_at TIMESTAMPTZ NULL,
            requested_at TIMESTAMPTZ NOT NULL,
            done_at TIMESTAMPTZ NULL,
            closed_by UUID NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_telegram_tasks UNIQUE (group_id, message_id, title)
        )""")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_telegram_tasks_org ON telegram_tasks (organization_id, status)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_telegram_tasks_group ON telegram_tasks (group_id, status)"
    )
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_recaps (
            organization_id UUID NOT NULL,
            user_id UUID NOT NULL,
            muted BOOLEAN NOT NULL DEFAULT false,
            sent_on DATE NULL,
            PRIMARY KEY (organization_id, user_id)
        )""")
    for table in TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"DROP POLICY IF EXISTS aicser_tenant ON {table}")
        op.execute(
            f"CREATE POLICY aicser_tenant ON {table} FOR ALL USING ({RULE}) WITH CHECK ({RULE})"
        )


def downgrade() -> None:
    for table in TABLES:
        op.execute(f"DROP TABLE IF EXISTS {table}")
    op.execute("ALTER TABLE telegram_groups DROP COLUMN IF EXISTS recap")
