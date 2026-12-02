"""Whether an organization lets Aicser remember and learn (Settings › AI memory), beside its agent rules.

Revision ID: 2026_12_03_agent_memory_policy
Revises: 2026_12_02_organization_fonts
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "2026_12_03_agent_memory_policy"
down_revision = "2026_12_02_organization_fonts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if "agent_org_policies" not in sa.inspect(op.get_bind()).get_table_names():
        return
    columns = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("agent_org_policies")}
    if "memory" not in columns:
        op.add_column("agent_org_policies", sa.Column("memory", postgresql.JSONB(), nullable=False,
                                                      server_default=sa.text("'{}'::jsonb")))


def downgrade() -> None:
    if "agent_org_policies" in sa.inspect(op.get_bind()).get_table_names():
        op.drop_column("agent_org_policies", "memory")
