"""Universal share links (discoverable + referral_code) and personal referral attributions.

Revision ID: 2027_01_28_share_referrals
Revises: 2027_01_27_made_tools
"""

from alembic import op

revision = "2027_01_28_share_referrals"
down_revision = "2027_01_27_made_tools"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE share_links
            ALTER COLUMN kind TYPE VARCHAR(24),
            ADD COLUMN IF NOT EXISTS discoverable BOOLEAN NOT NULL DEFAULT FALSE,
            ADD COLUMN IF NOT EXISTS referral_code VARCHAR(24) NULL;
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS ix_share_links_discoverable
            ON share_links (discoverable, status, access)
            WHERE discoverable = TRUE;
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS ix_share_links_referral_code
            ON share_links (referral_code)
            WHERE referral_code IS NOT NULL;
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS referral_attributions (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            referral_code VARCHAR(24) NOT NULL,
            referrer_user_id UUID NOT NULL,
            referred_user_id UUID NOT NULL UNIQUE,
            source_slug VARCHAR(16) NULL,
            source_kind VARCHAR(24) NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'signed_up',
            reward_credits NUMERIC(10, 2) NOT NULL DEFAULT 0,
            activated_at TIMESTAMPTZ NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS ix_referral_attributions_code
            ON referral_attributions (referral_code);
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS ix_referral_attributions_referrer
            ON referral_attributions (referrer_user_id);
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS referral_attributions;")
    op.execute("DROP INDEX IF EXISTS ix_share_links_referral_code;")
    op.execute("DROP INDEX IF EXISTS ix_share_links_discoverable;")
    op.execute("""
        ALTER TABLE share_links
            DROP COLUMN IF EXISTS referral_code,
            DROP COLUMN IF EXISTS discoverable;
    """)
