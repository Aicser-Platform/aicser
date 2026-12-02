"""Audit events can't be edited, and each finished day is sealed (ee/modules/platform/audit_seal.py).

Revision ID: 2026_12_06_audit_seals
Revises: 2026_12_05_knowledge_source_acl
"""

from alembic import op

revision = "2026_12_06_audit_seals"
down_revision = "2026_12_05_knowledge_source_acl"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS audit_seals (
            org_id uuid NOT NULL, day date NOT NULL, events integer NOT NULL, digest varchar(64) NOT NULL,
            key_id varchar(16) NOT NULL, sealed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (org_id, day))
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS audit_seal_starts (
            org_id uuid PRIMARY KEY, day date NOT NULL, digest varchar(64) NOT NULL)
    """)
    # Events are only added. An organization's deletion clears org_id (its foreign key); retention deletes whole days
    # and says so in its own transaction.
    op.execute("""
        CREATE OR REPLACE FUNCTION aicser_audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'UPDATE' THEN
                IF NEW.org_id IS NULL AND to_jsonb(NEW) - 'org_id' = to_jsonb(OLD) - 'org_id' THEN
                    RETURN NEW;
                END IF;
                RAISE EXCEPTION 'audit events cannot be changed';
            END IF;
            IF current_setting('aicser.audit_retention', true) = 'on' THEN
                RETURN OLD;
            END IF;
            RAISE EXCEPTION 'audit events cannot be deleted outside retention';
        END $$
    """)
    op.execute("""
        DO $$ BEGIN
            IF to_regclass('public.audit_logs') IS NOT NULL THEN
                DROP TRIGGER IF EXISTS audit_logs_append_only ON audit_logs;
                CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
                    FOR EACH ROW EXECUTE FUNCTION aicser_audit_append_only();
            END IF;
        END $$
    """)


def downgrade() -> None:
    op.execute("DO $$ BEGIN IF to_regclass('public.audit_logs') IS NOT NULL THEN DROP TRIGGER IF EXISTS audit_logs_append_only ON audit_logs; END IF; END $$")
    op.execute("DROP FUNCTION IF EXISTS aicser_audit_append_only()")
    op.execute("DROP TABLE IF EXISTS audit_seal_starts")
    op.execute("DROP TABLE IF EXISTS audit_seals")
