"""Team members with or without AI: the plan no longer includes five AI seats, it bills the seats bought (at least
three, each AI or Light). Existing Team subscriptions keep what they had: their five included AI seats become five
bought AI seats, so nothing they pay for or can use changes until they change it.

Revision ID: 2027_02_17_team_seat_mix
Revises: 2027_02_16_passkeys
"""

from alembic import op

revision = "2027_02_17_team_seat_mix"
down_revision = "2027_02_16_passkeys"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        UPDATE organization_subscriptions s SET extra_ai_seats = COALESCE(s.extra_ai_seats, 0) + 5
        FROM subscription_plans p WHERE p.id = s.plan_id AND p.slug = 'team'
    """)


def downgrade() -> None:
    op.execute("""
        UPDATE organization_subscriptions s SET extra_ai_seats = GREATEST(0, COALESCE(s.extra_ai_seats, 0) - 5)
        FROM subscription_plans p WHERE p.id = s.plan_id AND p.slug = 'team'
    """)
