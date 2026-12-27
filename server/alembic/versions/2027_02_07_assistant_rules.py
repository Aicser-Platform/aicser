"""An employee-built assistant's own rules (how much it may do alone, limits on tool values, the shape of its answers,
topics it doesn't take on, personal data it hides, its connectors and saved skills) and the tests it passes before it
goes out to others. Rules and tests are part of the draft; the last test run is kept beside it.

Revision ID: 2027_02_07_assistant_rules
Revises: 2027_02_06_assistant_tools
"""

from alembic import op

revision = "2027_02_07_assistant_rules"
down_revision = "2027_02_06_assistant_tools"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE embed_assistants ADD COLUMN IF NOT EXISTS rules JSONB NOT NULL DEFAULT '{}'::jsonb")
    op.execute("ALTER TABLE embed_assistants ADD COLUMN IF NOT EXISTS checks JSONB NOT NULL DEFAULT '[]'::jsonb")
    op.execute("ALTER TABLE embed_assistants ADD COLUMN IF NOT EXISTS check_results JSONB")


def downgrade() -> None:
    for column in ("check_results", "checks", "rules"):
        op.execute(f"ALTER TABLE embed_assistants DROP COLUMN IF EXISTS {column}")
