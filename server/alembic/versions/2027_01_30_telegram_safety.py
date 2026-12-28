"""Telegram safety scan (ee/modules/telegram/safety): files and links checked in groups and private chats.

Revision ID: 2027_01_30_telegram_safety
Revises: 2027_01_29_telegram_tasks
"""

from alembic import op

revision = "2027_01_30_telegram_safety"
down_revision = "2027_01_29_telegram_tasks"
branch_labels = None
depends_on = None

TABLES = ("telegram_safety", "telegram_scans")
RULE = "current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))"


def upgrade() -> None:
    # off | warn (never deletes by itself) | delete
    op.execute(
        "ALTER TABLE telegram_groups ADD COLUMN IF NOT EXISTS scan VARCHAR(8) NOT NULL DEFAULT 'off'"
    )
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_safety (
            organization_id UUID PRIMARY KEY,
            private_scan BOOLEAN NOT NULL DEFAULT false,
            allow_apk BOOLEAN NOT NULL DEFAULT false,
            allowed_sites JSONB NOT NULL DEFAULT '[]',
            blocked_sites JSONB NOT NULL DEFAULT '[]',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    # Kept 30 days. Never a file's contents or a full link: what = the file's kind or the site's name.
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_scans (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            group_id UUID NULL REFERENCES telegram_groups (id) ON DELETE CASCADE,
            chat_id VARCHAR(32) NOT NULL,
            message_id BIGINT NOT NULL,
            sender VARCHAR(80) NOT NULL,
            what VARCHAR(120) NOT NULL,
            sha256 VARCHAR(64) NULL,
            result VARCHAR(12) NOT NULL,
            reason VARCHAR(400) NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_telegram_scans UNIQUE (chat_id, message_id)
        )""")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_telegram_scans_org ON telegram_scans (organization_id, created_at)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_telegram_scans_created ON telegram_scans (created_at)"
    )
    for table in TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"DROP POLICY IF EXISTS aicser_tenant ON {table}")
        op.execute(
            f"CREATE POLICY aicser_tenant ON {table} FOR ALL USING ({RULE}) WITH CHECK ({RULE})"
        )


def downgrade() -> None:
    for table in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {table}")
    op.execute("ALTER TABLE telegram_groups DROP COLUMN IF EXISTS scan")
