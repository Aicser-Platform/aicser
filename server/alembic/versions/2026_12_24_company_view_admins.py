"""Company is the owners' and admins' page (department heads and their projects' owners see their own departments
without any company permission). Custom roles given company:view only because they could view the organization lose
it; roles that can edit the organization keep it. System roles are reconciled by seed_rbac at startup.

Revision ID: 2026_12_24_company_view_admins
Revises: 2026_12_23_company_permissions
"""

from alembic import op

revision = "2026_12_24_company_view_admins"
down_revision = "2026_12_23_company_permissions"
branch_labels = None
depends_on = None

_SYSTEM = ("org_owner", "org_admin", "org_member", "org_viewer", "project_owner", "project_editor", "project_viewer")


def upgrade() -> None:
    system = ", ".join(f"'{n}'" for n in _SYSTEM)
    op.execute(f"""
        DELETE FROM role_permissions rp
        USING roles r, permissions p
        WHERE rp.role_id = r.id AND rp.permission_id = p.id AND p.code = 'company:view'
          AND r.name NOT IN ({system})
          AND NOT EXISTS (SELECT 1 FROM role_permissions x JOIN permissions q ON q.id = x.permission_id
                          WHERE x.role_id = r.id AND q.code = 'org:edit' AND coalesce(x.is_deleted, false) = false)""")


def downgrade() -> None:
    op.execute("""
        INSERT INTO role_permissions (role_id, permission_id)
        SELECT r.id, (SELECT id FROM permissions WHERE code = 'company:view') FROM roles r
        WHERE EXISTS (SELECT 1 FROM role_permissions x JOIN permissions q ON q.id = x.permission_id
                      WHERE x.role_id = r.id AND q.code = 'org:view')
          AND NOT EXISTS (SELECT 1 FROM role_permissions x JOIN permissions q ON q.id = x.permission_id
                          WHERE x.role_id = r.id AND q.code = 'company:view')""")
