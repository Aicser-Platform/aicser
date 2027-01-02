"""Passkeys: sign in with a fingerprint, face or device PIN instead of a password (WebAuthn).

Revision ID: 2027_02_16_passkeys
Revises: 2027_02_15_ai_talks
"""

from alembic import op

revision = "2027_02_16_passkeys"
down_revision = "2027_02_15_ai_talks"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS user_passkeys (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            credential_id TEXT NOT NULL UNIQUE,
            public_key BYTEA NOT NULL,
            sign_count BIGINT NOT NULL DEFAULT 0,
            transports JSONB NOT NULL DEFAULT '[]'::jsonb,
            name VARCHAR(80) NOT NULL DEFAULT 'Passkey',
            backed_up BOOLEAN NOT NULL DEFAULT false,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            last_used_at TIMESTAMPTZ
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_user_passkeys_user ON user_passkeys (user_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS user_passkeys")
