"""A shop's customer link (t.me/<bot>?start=s_<code>) and which shop each customer's Telegram chat is talking to.

Revision ID: 2026_11_28_shop_channels
Revises: 2026_11_27_llm_call_cost
"""

from alembic import op

revision = "2026_11_28_shop_channels"
down_revision = "2026_11_27_llm_call_cost"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS shop_links (
            code VARCHAR(16) PRIMARY KEY,
            app_id UUID NOT NULL UNIQUE REFERENCES app_definitions(id) ON DELETE CASCADE,
            organization_id UUID NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute("""
        CREATE TABLE IF NOT EXISTS shop_customer_chats (
            chat_id VARCHAR(32) NOT NULL,
            app_id UUID NOT NULL REFERENCES app_definitions(id) ON DELETE CASCADE,
            customer_id UUID NULL,
            last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (chat_id, app_id)
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_shop_customer_chats_recent ON shop_customer_chats (chat_id, last_seen DESC)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS shop_customer_chats")
    op.execute("DROP TABLE IF EXISTS shop_links")
