"""Files made in a project record its organization.

Routes didn't see the organization (the sign-in payload left it out), so notebooks, workbooks, docs and
slides, apps, folders, uploads and extractions made in the app were saved without one, while the agent's
tools saved it. Lists matched one half or the other. Every such row has a project, and a project belongs
to exactly one organization, so the organization is taken from it.

Revision ID: 2026_12_26_project_org_backfill
Revises: 2026_12_25_segments
"""

from alembic import op

revision = "2026_12_26_project_org_backfill"
down_revision = "2026_12_25_segments"
branch_labels = None
depends_on = None

TABLES = ("notebooks", "asset_folders", "workbooks", "office_files", "app_definitions", "workspace_files",
          "extraction_templates", "file_extractions")


def upgrade() -> None:
    for table in TABLES:
        op.execute(f"""
            DO $$
            BEGIN
                IF to_regclass('public.{table}') IS NOT NULL THEN
                    UPDATE {table} x SET organization_id = p.organization_id
                    FROM projects p
                    WHERE x.organization_id IS NULL AND x.project_id = p.id AND p.organization_id IS NOT NULL;
                END IF;
            END $$;
        """)
    # No project: the owner's organization, when they belong to exactly one.
    for table in ("office_files", "workbooks"):
        op.execute(f"""
            DO $$
            BEGIN
                IF to_regclass('public.{table}') IS NOT NULL THEN
                    UPDATE {table} x SET organization_id = m.organization_id
                    FROM (SELECT user_id, min(CAST(organization_id AS text))::uuid AS organization_id FROM user_roles
                          WHERE project_id IS NULL AND is_active AND NOT is_deleted
                          GROUP BY user_id HAVING count(DISTINCT organization_id) = 1) m
                    WHERE x.organization_id IS NULL AND x.project_id IS NULL AND x.user_id = m.user_id;
                END IF;
            END $$;
        """)


def downgrade() -> None:
    # Which rows had no organization isn't kept; leaving it recorded is harmless.
    pass
