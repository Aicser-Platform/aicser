"""Add optional playbook link to agent_skills so saved skills auto-load expert standards.

Revision ID: 2027_01_26_skill_playbook
Revises: 2027_01_25_company_brain
"""

from alembic import op

revision = "2027_01_26_skill_playbook"
down_revision = "2027_01_25_company_brain"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE agent_skills ADD COLUMN IF NOT EXISTS playbook VARCHAR(64)")


def downgrade() -> None:
    op.execute("ALTER TABLE agent_skills DROP COLUMN IF EXISTS playbook")
