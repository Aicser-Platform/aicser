"""Groups of companies: a parent organization, member companies (joined by their own admins) and the matters the
group reserves for itself.

Revision ID: 2027_01_01_company_groups
Revises: 2026_12_31_company_objectives
"""

from alembic import op

revision = "2027_01_01_company_groups"
down_revision = "2026_12_31_company_objectives"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS company_groups (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            name varchar(160) NOT NULL,
            parent_organization_id uuid NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
            reserved jsonb NOT NULL DEFAULT '[]'::jsonb,
            created_by uuid,
            created_at timestamptz NOT NULL DEFAULT now())
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS company_group_members (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            group_id uuid NOT NULL REFERENCES company_groups(id) ON DELETE CASCADE,
            organization_id uuid NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
            status varchar(12) NOT NULL DEFAULT 'invited',
            invited_by uuid,
            accepted_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            accepted_at timestamptz)
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_company_group_members_group_id ON company_group_members (group_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS company_group_members")
    op.execute("DROP TABLE IF EXISTS company_groups")
