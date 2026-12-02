"""Company stages become Start, Operate, Scale and Mature; Exit is a readiness track, not a stage.

Revision ID: 2026_12_15_company_four_stages
Revises: 2026_12_14_schedule_month_day
"""

from alembic import op

revision = "2026_12_15_company_four_stages"
down_revision = "2026_12_14_schedule_month_day"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # What a company had stays; only the stage it is at is renamed (grow folds into scale, exit into mature).
    op.execute("""UPDATE company_setups SET stage = CASE stage WHEN 'zero' THEN 'start' WHEN 'grow' THEN 'scale'
                  WHEN 'exit' THEN 'mature' ELSE stage END WHERE stage IN ('zero', 'grow', 'exit')""")


def downgrade() -> None:
    op.execute("UPDATE company_setups SET stage = 'zero' WHERE stage = 'start'")
    op.execute("UPDATE company_setups SET stage = 'exit' WHERE stage = 'mature'")
