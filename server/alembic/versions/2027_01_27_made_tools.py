"""Tools people save from Aicser Agent's own scripts (ee/modules/agent/made_tools.py).

Revision ID: 2027_01_27_made_tools
Revises: 2027_01_26_skill_playbook
"""

from alembic import op

revision = "2027_01_27_made_tools"
down_revision = "2027_01_26_skill_playbook"
branch_labels = None
depends_on = None

# As the other tables of an organization (2027_01_21_tenant_rls_all): its members' rows, or the person's own when the
# row has no organization. Whose tool it is, and whether it is shared, is checked by the module on every read.
RULE = ("current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs())) "
        "OR (organization_id IS NULL AND owner_id IN (SELECT unnest(aicser_rls_user_ids())))")


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_made_tools (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NULL,
            owner_id UUID NOT NULL,
            scope VARCHAR(16) NOT NULL DEFAULT 'user',
            name VARCHAR(48) NOT NULL,
            description TEXT NOT NULL,
            input_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
            code TEXT NOT NULL,
            uses_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
            uses_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
            fingerprint VARCHAR(64) NOT NULL,
            version INTEGER NOT NULL DEFAULT 1,
            history JSONB NOT NULL DEFAULT '[]'::jsonb,
            enabled BOOLEAN NOT NULL DEFAULT true,
            run_count INTEGER NOT NULL DEFAULT 0,
            last_run_at TIMESTAMPTZ NULL,
            last_error TEXT NULL,
            source_run_id UUID NULL,
            shared_by UUID NULL,
            is_deleted BOOLEAN NOT NULL DEFAULT false,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_made_tools_org ON agent_made_tools (organization_id, scope)")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_made_tools_owner_name "
               "ON agent_made_tools (owner_id, name) WHERE NOT is_deleted")
    op.execute("ALTER TABLE agent_made_tools ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE agent_made_tools FORCE ROW LEVEL SECURITY")
    op.execute("DROP POLICY IF EXISTS aicser_tenant ON agent_made_tools")
    op.execute(f"CREATE POLICY aicser_tenant ON agent_made_tools FOR ALL USING ({RULE}) WITH CHECK ({RULE})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS agent_made_tools")
