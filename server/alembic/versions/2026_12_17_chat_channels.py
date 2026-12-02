"""Channels: people talking with people and with Aicser (channels, direct messages, threads, reactions).

Revision ID: 2026_12_17_chat_channels
Revises: 2026_12_16_app_settings
"""

from alembic import op

revision = "2026_12_17_chat_channels"
down_revision = "2026_12_16_app_settings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS chat_channels (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL,
        project_id uuid REFERENCES projects(id) ON DELETE SET NULL,
        kind varchar(12) NOT NULL DEFAULT 'channel',
        name varchar(80),
        topic varchar(250),
        private boolean NOT NULL DEFAULT false,
        members_key varchar(400),
        ai_agent_id uuid,
        settings jsonb NOT NULL DEFAULT '{}'::jsonb,
        last_seq bigint NOT NULL DEFAULT 0,
        last_message_at timestamptz,
        created_by uuid,
        archived_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_chat_channels_kind CHECK (kind IN ('channel', 'dm', 'group'))
    );
    CREATE INDEX IF NOT EXISTS ix_chat_channels_org ON chat_channels (organization_id);
    CREATE INDEX IF NOT EXISTS ix_chat_channels_project ON chat_channels (project_id);
    CREATE INDEX IF NOT EXISTS ix_chat_channels_members_key ON chat_channels (organization_id, members_key);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_channels_name ON chat_channels (organization_id, lower(name))
        WHERE kind = 'channel';

    CREATE TABLE IF NOT EXISTS chat_members (
        channel_id uuid NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
        user_id uuid NOT NULL,
        role varchar(12) NOT NULL DEFAULT 'member',
        last_read_seq bigint NOT NULL DEFAULT 0,
        notify varchar(12) NOT NULL DEFAULT 'mentions',
        starred boolean NOT NULL DEFAULT false,
        joined_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (channel_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS ix_chat_members_user ON chat_members (user_id);

    CREATE TABLE IF NOT EXISTS chat_messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        channel_id uuid NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
        seq bigint NOT NULL,
        thread_root_id uuid REFERENCES chat_messages(id) ON DELETE CASCADE,
        author_id uuid,
        kind varchar(12) NOT NULL DEFAULT 'text',
        body text NOT NULL DEFAULT '',
        mentions jsonb NOT NULL DEFAULT '[]'::jsonb,
        attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
        cards jsonb NOT NULL DEFAULT '[]'::jsonb,
        meta jsonb NOT NULL DEFAULT '{}'::jsonb,
        client_id varchar(64),
        reply_count integer NOT NULL DEFAULT 0,
        last_reply_at timestamptz,
        edited_at timestamptz,
        deleted_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_chat_messages_seq UNIQUE (channel_id, seq)
    );
    CREATE INDEX IF NOT EXISTS ix_chat_messages_thread ON chat_messages (thread_root_id, seq);
    CREATE INDEX IF NOT EXISTS ix_chat_messages_author ON chat_messages (author_id);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_messages_client ON chat_messages (channel_id, client_id)
        WHERE client_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS ix_chat_messages_mentions ON chat_messages USING gin (mentions);
    CREATE INDEX IF NOT EXISTS ix_chat_messages_search ON chat_messages
        USING gin (to_tsvector('simple', body)) WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS chat_reactions (
        message_id uuid NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
        user_id uuid NOT NULL,
        emoji varchar(32) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (message_id, user_id, emoji)
    );
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS chat_reactions; DROP TABLE IF EXISTS chat_messages; "
               "DROP TABLE IF EXISTS chat_members; DROP TABLE IF EXISTS chat_channels;")
