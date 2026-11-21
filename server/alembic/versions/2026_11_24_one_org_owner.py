"""One owner per organization, enforced by the database.

Ownership changes hands only through transfer-ownership (one transaction). This trigger is the last
line: whatever the code path (role change, invitation, directory sync, bootstrap, a script), a second
active org_owner in the same organization is refused. A per-organization advisory lock serialises
concurrent grants so two can't slip in at once.

Revision ID: 2026_11_24_one_org_owner
Revises: 2026_11_23_form_steps
"""

from alembic import op

revision = "2026_11_24_one_org_owner"
down_revision = "2026_11_23_form_steps"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
CREATE OR REPLACE FUNCTION enforce_one_org_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.is_active IS NOT TRUE OR NEW.is_deleted IS TRUE OR NEW.organization_id IS NULL OR NEW.project_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM roles WHERE id = NEW.role_id AND name = 'org_owner' AND scope = 'organization') THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('org_owner:' || NEW.organization_id::text));
  IF EXISTS (
    SELECT 1 FROM user_roles ur
    WHERE ur.organization_id = NEW.organization_id AND ur.project_id IS NULL AND ur.role_id = NEW.role_id
      AND ur.user_id <> NEW.user_id AND ur.is_active AND NOT ur.is_deleted AND ur.id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'This organization already has an owner; transfer ownership instead'
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END $$;
""")
    op.execute("DROP TRIGGER IF EXISTS one_org_owner ON user_roles")
    op.execute("""
CREATE TRIGGER one_org_owner BEFORE INSERT OR UPDATE OF role_id, is_active, is_deleted, organization_id, project_id
ON user_roles FOR EACH ROW EXECUTE FUNCTION enforce_one_org_owner()
""")


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS one_org_owner ON user_roles")
    op.execute("DROP FUNCTION IF EXISTS enforce_one_org_owner()")
