"""Company permissions (company:view / edit / setup / export) instead of one org:edit check, and the same rights kept
for custom roles that already had them: org:view -> company:view; org:edit -> company:edit + company:setup;
org:edit with data:export -> company:export. System roles are reconciled by seed_rbac at startup.

Revision ID: 2026_12_23_company_permissions
Revises: 2026_12_22_chat_files
"""

from alembic import op

revision = "2026_12_23_company_permissions"
down_revision = "2026_12_22_chat_files"
branch_labels = None
depends_on = None

_PERMISSIONS = (
    ("view", "company:view", "View the org chart, work board and stage"),
    ("edit", "company:edit", "Shape the org chart: departments, heads, people and agents' jobs"),
    ("setup", "company:setup", "Move the company to a stage and set its goals"),
    ("export", "company:export", "Download the company data room"),
)
_SYSTEM = ("org_owner", "org_admin", "org_member", "org_viewer", "project_owner", "project_editor", "project_viewer")
# What a custom role must already hold to be given each new permission.
_GRANTS = (
    ("company:view", ("org:view",)),
    ("company:edit", ("org:edit",)),
    ("company:setup", ("org:edit",)),
    ("company:export", ("org:edit", "data:export")),
)


def upgrade() -> None:
    for action, code, description in _PERMISSIONS:
        op.execute(f"""
            INSERT INTO permissions (action, resource, code, description)
            VALUES ('{action}', 'company', '{code}', '{description.replace("'", "''")}')
            ON CONFLICT (code) DO NOTHING""")
    system = ", ".join(f"'{n}'" for n in _SYSTEM)
    for code, needs in _GRANTS:
        held = " AND ".join(f"""EXISTS (SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
                   WHERE rp.role_id = r.id AND p.code = '{n}' AND coalesce(rp.is_deleted, false) = false)""" for n in needs)
        op.execute(f"""
            INSERT INTO role_permissions (role_id, permission_id)
            SELECT r.id, (SELECT id FROM permissions WHERE code = '{code}') FROM roles r
            WHERE r.name NOT IN ({system}) AND coalesce(r.is_deleted, false) = false AND {held}
              AND NOT EXISTS (SELECT 1 FROM role_permissions x JOIN permissions p ON p.id = x.permission_id
                              WHERE x.role_id = r.id AND p.code = '{code}')""")


def downgrade() -> None:
    op.execute("""DELETE FROM role_permissions WHERE permission_id IN (SELECT id FROM permissions WHERE resource = 'company')""")
    op.execute("DELETE FROM permissions WHERE resource = 'company'")
