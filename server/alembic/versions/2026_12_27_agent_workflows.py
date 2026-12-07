"""Workflows in Automations: designed processes (trigger, steps, branches, approvals) with versions, runs and
the approvals a run waits on.

Revision ID: 2026_12_27_agent_workflows
Revises: 2026_12_26_project_org_backfill
"""

from alembic import op

revision = "2026_12_27_agent_workflows"
down_revision = "2026_12_26_project_org_backfill"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_workflows (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            organization_id UUID,
            project_id UUID,
            owner_id UUID NOT NULL,
            name VARCHAR(200) NOT NULL,
            description TEXT,
            status VARCHAR(12) NOT NULL DEFAULT 'draft',
            graph JSONB NOT NULL DEFAULT '{"nodes": [], "edges": []}'::jsonb,
            published JSONB,
            version INTEGER NOT NULL DEFAULT 0,
            run_as UUID,
            published_at TIMESTAMPTZ,
            trigger_type VARCHAR(16),
            event_type VARCHAR(64),
            next_run_at TIMESTAMPTZ,
            webhook_hash VARCHAR(64) UNIQUE,
            last_run_at TIMESTAMPTZ,
            last_status VARCHAR(16),
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            deleted_at TIMESTAMPTZ
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflows_organization_id ON agent_workflows (organization_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflows_project_id ON agent_workflows (project_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflows_owner_id ON agent_workflows (owner_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflows_trigger_type ON agent_workflows (trigger_type)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflows_event_type ON agent_workflows (event_type)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflows_due ON agent_workflows (status, next_run_at)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_workflow_versions (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            workflow_id UUID NOT NULL REFERENCES agent_workflows(id) ON DELETE CASCADE,
            version INTEGER NOT NULL,
            graph JSONB NOT NULL,
            published_by UUID NOT NULL,
            note VARCHAR(300),
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT uq_agent_workflow_version UNIQUE (workflow_id, version)
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflow_versions_workflow_id ON agent_workflow_versions (workflow_id)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_workflow_runs (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            workflow_id UUID NOT NULL REFERENCES agent_workflows(id) ON DELETE CASCADE,
            organization_id UUID,
            version INTEGER NOT NULL DEFAULT 0,
            mode VARCHAR(8) NOT NULL DEFAULT 'live',
            status VARCHAR(12) NOT NULL DEFAULT 'running',
            run_as UUID NOT NULL,
            started_by UUID,
            trigger JSONB NOT NULL DEFAULT '{}'::jsonb,
            graph JSONB NOT NULL,
            steps JSONB NOT NULL DEFAULT '{}'::jsonb,
            queue JSONB NOT NULL DEFAULT '[]'::jsonb,
            waiting JSONB,
            wake_at TIMESTAMPTZ,
            lease_until TIMESTAMPTZ,
            error TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            finished_at TIMESTAMPTZ
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflow_runs_workflow_id ON agent_workflow_runs (workflow_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflow_runs_organization_id ON agent_workflow_runs (organization_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflow_runs_status ON agent_workflow_runs (status)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflow_runs_wait ON agent_workflow_runs (status, wake_at)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS agent_workflow_approvals (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            run_id UUID NOT NULL REFERENCES agent_workflow_runs(id) ON DELETE CASCADE,
            workflow_id UUID NOT NULL,
            organization_id UUID,
            node_id VARCHAR(64) NOT NULL,
            assignee_id UUID NOT NULL,
            title VARCHAR(300) NOT NULL,
            detail TEXT,
            status VARCHAR(12) NOT NULL DEFAULT 'open',
            note TEXT,
            decided_at TIMESTAMPTZ,
            due_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflow_approvals_run_id ON agent_workflow_approvals (run_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflow_approvals_workflow_id ON agent_workflow_approvals (workflow_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflow_approvals_assignee_id ON agent_workflow_approvals (assignee_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_agent_workflow_approvals_status ON agent_workflow_approvals (status)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS agent_workflow_approvals")
    op.execute("DROP TABLE IF EXISTS agent_workflow_runs")
    op.execute("DROP TABLE IF EXISTS agent_workflow_versions")
    op.execute("DROP TABLE IF EXISTS agent_workflows")
