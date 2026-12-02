"""Daily exchange rates for foreign-currency documents in the books.

Revision ID: 2026_12_19_fx_rates
Revises: 2026_12_18_status_page
"""

from alembic import op

revision = "2026_12_19_fx_rates"
down_revision = "2026_12_18_status_page"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE IF NOT EXISTS fx_rates (
        day date NOT NULL, currency varchar(3) NOT NULL, per_usd numeric(24, 10) NOT NULL, source varchar(60),
        PRIMARY KEY (day, currency))""")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS fx_rates")
