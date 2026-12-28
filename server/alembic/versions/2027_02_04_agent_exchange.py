"""AI agents that speak for one company to another company's agents (Agent2Agent, A2A 1.0): the partner companies an
organization works with, the mandates its agents hold (to whom, for what, what they may commit and until when), each
exchange with its messages, and the commitments made in it. All behind the tenant row-level rule.

Revision ID: 2027_02_04_agent_exchange
Revises: 2027_02_03_data_source_refresh
"""

from alembic import op

revision = "2027_02_04_agent_exchange"
down_revision = "2027_02_03_data_source_refresh"
branch_labels = None
depends_on = None

RULE = "current_setting('app.rls', true) = 'system' OR organization_id IN (SELECT unnest(aicser_rls_orgs()))"
TABLES = ("agent_partners", "agent_mandates", "agent_exchanges", "agent_exchange_messages", "agent_commitments")


def _protect(table: str) -> None:
    op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(f"DROP POLICY IF EXISTS aicser_tenant ON {table}")
    op.execute(f"CREATE POLICY aicser_tenant ON {table} FOR ALL USING ({RULE}) WITH CHECK ({RULE})")


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_partners (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            name VARCHAR(160) NOT NULL,
            endpoint_url TEXT,
            card JSONB,
            status VARCHAR(16) NOT NULL DEFAULT 'active',
            inbound_token_hash VARCHAR(64),
            outbound_token TEXT,
            note TEXT,
            created_by UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            last_seen_at TIMESTAMPTZ
        )
    """)
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_agent_partners_token ON agent_partners (inbound_token_hash) "
               "WHERE inbound_token_hash IS NOT NULL")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_partners_org ON agent_partners (organization_id)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_mandates (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            agent_id UUID NOT NULL,
            partner_id UUID REFERENCES agent_partners(id) ON DELETE CASCADE,
            handle VARCHAR(80) NOT NULL UNIQUE,
            purpose TEXT NOT NULL,
            commit_limits JSONB NOT NULL DEFAULT '{}'::jsonb,
            inbound BOOLEAN NOT NULL DEFAULT true,
            outbound BOOLEAN NOT NULL DEFAULT true,
            accountable_user_id UUID NOT NULL,
            enabled BOOLEAN NOT NULL DEFAULT true,
            expires_at TIMESTAMPTZ,
            created_by UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_mandates_org ON agent_mandates (organization_id, agent_id)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_exchanges (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            partner_id UUID NOT NULL REFERENCES agent_partners(id) ON DELETE CASCADE,
            mandate_id UUID REFERENCES agent_mandates(id) ON DELETE SET NULL,
            direction VARCHAR(8) NOT NULL,
            context_id VARCHAR(128) NOT NULL,
            topic VARCHAR(300),
            status VARCHAR(20) NOT NULL DEFAULT 'open',
            held_by UUID,
            asked_by_run UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (partner_id, direction, context_id)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_exchanges_org ON agent_exchanges (organization_id, updated_at DESC)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_exchange_messages (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            exchange_id UUID NOT NULL REFERENCES agent_exchanges(id) ON DELETE CASCADE,
            direction VARCHAR(4) NOT NULL,
            message_id VARCHAR(128) NOT NULL,
            task_id VARCHAR(128) NOT NULL,
            parts JSONB NOT NULL DEFAULT '[]'::jsonb,
            state VARCHAR(20) NOT NULL DEFAULT 'submitted',
            run_id UUID,
            reply_parts JSONB,
            sent_by UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (exchange_id, direction, message_id)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_exchange_messages_task ON agent_exchange_messages (task_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_exchange_messages_open ON agent_exchange_messages (state) "
               "WHERE direction = 'out' AND state IN ('submitted', 'working')")
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_commitments (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
            exchange_id UUID NOT NULL REFERENCES agent_exchanges(id) ON DELETE CASCADE,
            area VARCHAR(32) NOT NULL,
            amount NUMERIC,
            currency VARCHAR(8),
            terms TEXT NOT NULL,
            status VARCHAR(16) NOT NULL,
            decided_by UUID,
            run_id UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            decided_at TIMESTAMPTZ
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_commitments_exchange ON agent_commitments (exchange_id)")
    for table in TABLES:
        _protect(table)


def downgrade() -> None:
    for table in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {table}")
