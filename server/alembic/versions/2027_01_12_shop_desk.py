"""A shop's conversations with its customers, and the questions waiting for a person.

Revision ID: 2027_01_12_shop_desk
Revises: 2027_01_11_company_reviews
"""

from alembic import op

revision = "2027_01_12_shop_desk"
down_revision = "2027_01_11_company_reviews"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS shop_messages (
            id BIGSERIAL PRIMARY KEY,
            app_id UUID NOT NULL REFERENCES app_definitions(id) ON DELETE CASCADE,
            chat_id VARCHAR(32) NOT NULL,
            sender VARCHAR(12) NOT NULL,
            body TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_shop_messages_chat ON shop_messages (app_id, chat_id, id DESC)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_shop_messages_when ON shop_messages (app_id, created_at)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS shop_questions (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            app_id UUID NOT NULL REFERENCES app_definitions(id) ON DELETE CASCADE,
            chat_id VARCHAR(32) NOT NULL,
            customer_id UUID NULL,
            customer_name VARCHAR(160) NULL,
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
    # One open question per customer chat: what they add meanwhile joins it.
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_shop_questions_waiting ON shop_questions (app_id, chat_id) WHERE status = 'waiting'")
    op.execute("CREATE INDEX IF NOT EXISTS ix_shop_questions_app ON shop_questions (app_id, created_at)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS shop_questions")
    op.execute("DROP TABLE IF EXISTS shop_messages")
