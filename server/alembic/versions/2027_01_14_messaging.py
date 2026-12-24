"""Messaging: one layer for every conversation with people outside and inside the organization (WhatsApp, Telegram,
Messenger, Instagram): accounts, contacts and their ids on each app, threads, messages (also the outbox), handovers to
a person, and message templates. The shop's own tables move into it.

Revision ID: 2027_01_14_messaging
Revises: 2027_01_13_shop_blocks
"""

from alembic import op

revision = "2027_01_14_messaging"
down_revision = "2027_01_13_shop_blocks"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS msg_accounts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            provider VARCHAR(20) NOT NULL,
            name VARCHAR(160) NOT NULL,
            external_id VARCHAR(80) NOT NULL,
            address VARCHAR(80) NULL,
            credentials TEXT NULL,
            handler JSONB NOT NULL DEFAULT '{"kind": "inbox"}'::jsonb,
            settings JSONB NOT NULL DEFAULT '{}'::jsonb,
            status VARCHAR(12) NOT NULL DEFAULT 'on',
            status_detail TEXT NULL,
            created_by UUID NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            deleted_at TIMESTAMPTZ NULL
        )""")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_msg_accounts_org ON msg_accounts (organization_id, provider, external_id) "
               "WHERE deleted_at IS NULL")
    # A WhatsApp number, a Page or an Instagram account answers for one organization only.
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_msg_accounts_owned ON msg_accounts (provider, external_id) "
               "WHERE deleted_at IS NULL AND provider <> 'telegram'")
    op.execute("""
        CREATE TABLE IF NOT EXISTS msg_contacts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            name VARCHAR(160) NULL,
            phone VARCHAR(32) NULL,
            member_user_id UUID NULL,
            verified_at TIMESTAMPTZ NULL,
            consent_at TIMESTAMPTZ NULL,
            opted_out_at TIMESTAMPTZ NULL,
            blocked_at TIMESTAMPTZ NULL,
            records JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            last_seen TIMESTAMPTZ NULL
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_contacts_org ON msg_contacts (organization_id, last_seen DESC)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_contacts_member ON msg_contacts (member_user_id) WHERE member_user_id IS NOT NULL")
    op.execute("""
        CREATE TABLE IF NOT EXISTS msg_identities (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            contact_id UUID NOT NULL REFERENCES msg_contacts(id) ON DELETE CASCADE,
            account_id UUID NOT NULL REFERENCES msg_accounts(id) ON DELETE CASCADE,
            external_id VARCHAR(80) NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (account_id, external_id)
        )""")
    op.execute("""
        CREATE TABLE IF NOT EXISTS msg_threads (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL,
            account_id UUID NOT NULL REFERENCES msg_accounts(id) ON DELETE CASCADE,
            contact_id UUID NOT NULL REFERENCES msg_contacts(id) ON DELETE CASCADE,
            identity_id UUID NOT NULL REFERENCES msg_identities(id) ON DELETE CASCADE,
            topic VARCHAR(64) NOT NULL DEFAULT '',
            handler JSONB NULL,
            status VARCHAR(12) NOT NULL DEFAULT 'open',
            held_by UUID NULL,
            held_until TIMESTAMPTZ NULL,
            conversation_id VARCHAR(64) NULL,
            last_inbound_at TIMESTAMPTZ NULL,
            last_message_at TIMESTAMPTZ NULL,
            unread INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (account_id, identity_id, topic)
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_threads_inbox ON msg_threads (organization_id, last_message_at DESC)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS msg_messages (
            id BIGSERIAL PRIMARY KEY,
            thread_id UUID NOT NULL REFERENCES msg_threads(id) ON DELETE CASCADE,
            account_id UUID NOT NULL REFERENCES msg_accounts(id) ON DELETE CASCADE,
            direction VARCHAR(4) NOT NULL,
            sender VARCHAR(12) NOT NULL,
            user_id UUID NULL,
            body TEXT NULL,
            payload JSONB NULL,
            purpose VARCHAR(12) NULL,
            provider_message_id VARCHAR(160) NULL,
            status VARCHAR(12) NOT NULL DEFAULT 'sent',
            error TEXT NULL,
            billable BOOLEAN NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            next_attempt_at TIMESTAMPTZ NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_messages_thread ON msg_messages (thread_id, id DESC)")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_msg_messages_provider ON msg_messages (account_id, direction, provider_message_id) "
               "WHERE provider_message_id IS NOT NULL")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_messages_due ON msg_messages (next_attempt_at) WHERE status = 'queued'")
    op.execute("CREATE INDEX IF NOT EXISTS ix_msg_messages_month ON msg_messages (account_id, created_at) WHERE direction = 'out'")
    op.execute("""
        CREATE TABLE IF NOT EXISTS msg_handovers (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            thread_id UUID NOT NULL REFERENCES msg_threads(id) ON DELETE CASCADE,
            question TEXT NOT NULL,
            suggested TEXT NULL,
            status VARCHAR(12) NOT NULL DEFAULT 'waiting',
            reply TEXT NULL,
            reusable BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            reminded_at TIMESTAMPTZ NULL,
            answered_at TIMESTAMPTZ NULL,
            answered_by UUID NULL
        )""")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_msg_handovers_waiting ON msg_handovers (thread_id) WHERE status = 'waiting'")
    op.execute("""
        CREATE TABLE IF NOT EXISTS msg_templates (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            account_id UUID NOT NULL REFERENCES msg_accounts(id) ON DELETE CASCADE,
            name VARCHAR(120) NOT NULL,
            language VARCHAR(12) NOT NULL DEFAULT 'en',
            category VARCHAR(20) NOT NULL DEFAULT 'utility',
            body TEXT NOT NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'draft',
            provider_id VARCHAR(80) NULL,
            reason TEXT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (account_id, name, language)
        )""")
    _move_shop_desk()


def _move_shop_desk() -> None:
    """The shop's chats (Aicser's Telegram bot) become threads of a Telegram account in the shop's organization."""
    op.execute("""
        INSERT INTO msg_accounts (organization_id, provider, name, external_id, handler, created_by)
        SELECT DISTINCT a.organization_id, 'telegram', 'Aicser bot', 'aicser', '{"kind": "inbox"}'::jsonb, NULL::uuid
        FROM shop_customer_chats c JOIN app_definitions a ON a.id = c.app_id WHERE a.organization_id IS NOT NULL
        ON CONFLICT DO NOTHING""")
    op.execute("""
        CREATE TEMP TABLE _shop_chat ON COMMIT DROP AS
        SELECT c.chat_id, c.app_id, c.blocked_at, c.last_seen, a.organization_id,
               (SELECT m.id FROM msg_accounts m WHERE m.organization_id = a.organization_id AND m.provider = 'telegram'
                AND m.external_id = 'aicser' AND m.deleted_at IS NULL) AS account_id,
               (SELECT q.customer_name FROM shop_questions q WHERE q.app_id = c.app_id AND q.chat_id = c.chat_id
                ORDER BY q.created_at DESC LIMIT 1) AS name,
               gen_random_uuid() AS contact_id, gen_random_uuid() AS identity_id, gen_random_uuid() AS thread_id
        FROM shop_customer_chats c JOIN app_definitions a ON a.id = c.app_id WHERE a.organization_id IS NOT NULL""")
    op.execute("""
        INSERT INTO msg_contacts (id, organization_id, name, blocked_at, last_seen)
        SELECT contact_id, organization_id, name, blocked_at, last_seen FROM _shop_chat WHERE account_id IS NOT NULL""")
    op.execute("""
        INSERT INTO msg_identities (id, contact_id, account_id, external_id)
        SELECT DISTINCT ON (account_id, chat_id) identity_id, contact_id, account_id, chat_id FROM _shop_chat
        WHERE account_id IS NOT NULL ON CONFLICT DO NOTHING""")
    op.execute("""
        INSERT INTO msg_threads (id, organization_id, account_id, contact_id, identity_id, topic, handler, last_message_at)
        SELECT s.thread_id, s.organization_id, s.account_id, i.contact_id, i.id, 'app:' || s.app_id::text,
               jsonb_build_object('kind', 'shop', 'id', s.app_id::text), s.last_seen
        FROM _shop_chat s JOIN msg_identities i ON i.account_id = s.account_id AND i.external_id = s.chat_id
        ON CONFLICT DO NOTHING""")
    op.execute("""
        INSERT INTO msg_messages (thread_id, account_id, direction, sender, body, created_at)
        SELECT t.id, t.account_id, CASE WHEN m.sender = 'customer' THEN 'in' ELSE 'out' END,
               CASE WHEN m.sender = 'customer' THEN 'contact' ELSE m.sender END, m.body, m.created_at
        FROM shop_messages m JOIN _shop_chat s ON s.app_id = m.app_id AND s.chat_id = m.chat_id
        JOIN msg_threads t ON t.account_id = s.account_id AND t.topic = 'app:' || s.app_id::text
        JOIN msg_identities i ON i.id = t.identity_id AND i.external_id = s.chat_id ORDER BY m.id""")
    op.execute("""
        INSERT INTO msg_handovers (thread_id, question, suggested, status, reply, reusable, created_at, reminded_at,
                                   answered_at, answered_by)
        SELECT t.id, q.question, q.suggested, q.status, q.reply, q.reusable, q.created_at, q.reminded_at, q.answered_at,
               q.answered_by
        FROM shop_questions q JOIN _shop_chat s ON s.app_id = q.app_id AND s.chat_id = q.chat_id
        JOIN msg_threads t ON t.account_id = s.account_id AND t.topic = 'app:' || s.app_id::text
        JOIN msg_identities i ON i.id = t.identity_id AND i.external_id = s.chat_id
        ON CONFLICT DO NOTHING""")
    op.execute("""
        UPDATE msg_threads t SET last_inbound_at = (SELECT max(created_at) FROM msg_messages m WHERE m.thread_id = t.id
                                                    AND m.direction = 'in')""")


def downgrade() -> None:
    for t in ("msg_templates", "msg_handovers", "msg_messages", "msg_threads", "msg_identities", "msg_contacts", "msg_accounts"):
        op.execute(f"DROP TABLE IF EXISTS {t}")
