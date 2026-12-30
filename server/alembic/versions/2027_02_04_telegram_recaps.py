"""Daily, weekly and monthly recaps of Telegram groups (ee/modules/telegram/recaps.py): a short encrypted note per group
and day, what each person chose, and when a group was told its messages are kept for a month.

Revision ID: 2027_02_04_telegram_recaps
Revises: 2027_02_03_tenant_rls_newer
"""

from alembic import op

revision = "2027_02_04_telegram_recaps"
down_revision = "2027_02_03_tenant_rls_newer"
branch_labels = None
depends_on = None

RULE = "current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))"


def upgrade() -> None:
    # Messages sent before month_since keep the seven days their group was promised.
    op.execute(
        "ALTER TABLE telegram_groups ADD COLUMN IF NOT EXISTS month_since TIMESTAMPTZ NULL"
    )
    op.execute("""
        ALTER TABLE telegram_recaps
            ADD COLUMN IF NOT EXISTS daily BOOLEAN NOT NULL DEFAULT true,
            ADD COLUMN IF NOT EXISTS weekly BOOLEAN NOT NULL DEFAULT true,
            ADD COLUMN IF NOT EXISTS monthly BOOLEAN NOT NULL DEFAULT true,
            ADD COLUMN IF NOT EXISTS hour SMALLINT NOT NULL DEFAULT 18,
            ADD COLUMN IF NOT EXISTS language VARCHAR(2) NULL,
            ADD COLUMN IF NOT EXISTS month_sent_on DATE NULL
        """)
    # kind: day | month (day is then the first of that month). body: encrypted. until_at: when the last message it covers was sent.
    op.execute("""
        CREATE TABLE IF NOT EXISTS telegram_group_notes (
            group_id UUID NOT NULL REFERENCES telegram_groups (id) ON DELETE CASCADE,
            kind VARCHAR(8) NOT NULL,
            day DATE NOT NULL,
            organization_id UUID NOT NULL,
            body TEXT NOT NULL,
            messages INTEGER NOT NULL DEFAULT 0,
            until_at TIMESTAMPTZ NULL,
            made_at TIMESTAMPTZ NOT NULL,
            PRIMARY KEY (group_id, kind, day)
        )""")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_telegram_group_notes_org ON telegram_group_notes (organization_id)"
    )
    op.execute("ALTER TABLE telegram_group_notes ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE telegram_group_notes FORCE ROW LEVEL SECURITY")
    op.execute("DROP POLICY IF EXISTS aicser_tenant ON telegram_group_notes")
    op.execute(
        f"CREATE POLICY aicser_tenant ON telegram_group_notes FOR ALL USING ({RULE}) WITH CHECK ({RULE})"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS telegram_group_notes")
    op.execute("""
        ALTER TABLE telegram_recaps DROP COLUMN IF EXISTS daily, DROP COLUMN IF EXISTS weekly,
            DROP COLUMN IF EXISTS monthly, DROP COLUMN IF EXISTS hour, DROP COLUMN IF EXISTS language,
            DROP COLUMN IF EXISTS month_sent_on
        """)
    op.execute("ALTER TABLE telegram_groups DROP COLUMN IF EXISTS month_since")
