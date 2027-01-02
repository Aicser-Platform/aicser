"""Email as a messaging channel: a mailbox is an account (the organization's own SMTP/IMAP, or Aicser mail on a proven
domain); a conversation keeps its subject; addresses are as long as email allows.

Revision ID: 2027_02_19_email_channel
Revises: 2027_02_18_domains
"""

from alembic import op

revision = "2027_02_19_email_channel"
down_revision = "2027_02_18_domains"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE msg_threads ADD COLUMN IF NOT EXISTS subject VARCHAR(300) NULL")
    for table, column in (("msg_accounts", "external_id"), ("msg_accounts", "address"), ("msg_identities", "external_id")):
        op.execute(f"ALTER TABLE {table} ALTER COLUMN {column} TYPE VARCHAR(254)")
    op.execute("ALTER TABLE msg_messages ALTER COLUMN provider_message_id TYPE VARCHAR(255)")
    # Replies find their conversation by the Message-ID they answer.
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_messages_mail_ref ON msg_messages (account_id, provider_message_id) "
               "WHERE provider_message_id IS NOT NULL")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_messages_mail_id ON msg_messages ((payload->'mail'->>'message_id')) "
               "WHERE payload ? 'mail'")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_msg_messages_mail_id")
    op.execute("DROP INDEX IF EXISTS ix_msg_messages_mail_ref")
    op.execute("ALTER TABLE msg_threads DROP COLUMN IF EXISTS subject")
