"""One kind of domain, one golden record per name, certified definitions for the whole organization.

- Every free-text domain on catalog annotations and glossary terms becomes (or joins) a
  domain in ``semantic_domains``, matched without regard to case, and takes its spelling.
- Master entities can belong to a domain (``master_entities.domain_id``).
- Certified metrics and dimensions stop belonging to one project: every project that can
  use the connection sees the same definition.

Revision ID: 2027_02_11_one_domain_kind
Revises: 2027_02_10_invitation_next
"""

from alembic import op
import sqlalchemy as sa

revision = "2027_02_11_one_domain_kind"
down_revision = "2027_02_10_invitation_next"
branch_labels = None
depends_on = None

_NIL = "00000000-0000-0000-0000-000000000000"


def _exists(table: str) -> bool:
    return bool(op.get_bind().execute(sa.text("SELECT to_regclass(:t) IS NOT NULL"), {"t": table}).scalar())


def upgrade() -> None:
    sources = [
        (table, who)
        for table, who in (("catalog_annotations", "updated_by"), ("glossary_terms", "owner_user_id"))
        if _exists(table)
    ]
    if _exists("semantic_domains") and sources:
        names = " UNION ALL ".join(
            f"SELECT organization_id, btrim(regexp_replace(domain, '\\s+', ' ', 'g')) AS name, {who} AS who "
            f"FROM {table} WHERE domain IS NOT NULL AND btrim(domain) <> ''"
            for table, who in sources
        )
        op.execute(
            f"""
            INSERT INTO semantic_domains (id, organization_id, name, created_by)
            SELECT gen_random_uuid(), organization_id, MIN(name), COALESCE((array_agg(who) FILTER (WHERE who IS NOT NULL))[1], '{_NIL}'::uuid)
            FROM ({names}) AS used
            WHERE NOT EXISTS (
                SELECT 1 FROM semantic_domains d
                WHERE d.organization_id = used.organization_id AND lower(d.name) = lower(used.name)
            )
            GROUP BY organization_id, lower(name)
            """
        )
        for table, _ in sources:
            op.execute(
                f"""
                UPDATE {table} t SET domain = d.name
                FROM semantic_domains d
                WHERE d.organization_id = t.organization_id
                  AND lower(d.name) = lower(btrim(regexp_replace(t.domain, '\\s+', ' ', 'g')))
                  AND t.domain IS DISTINCT FROM d.name
                """
            )

    if _exists("master_entities") and _exists("semantic_domains"):
        op.execute(
            "ALTER TABLE master_entities ADD COLUMN IF NOT EXISTS domain_id UUID "
            "REFERENCES semantic_domains(id) ON DELETE SET NULL"
        )
        op.execute("CREATE INDEX IF NOT EXISTS ix_master_entities_domain_id ON master_entities (domain_id)")

    for table in ("semantic_metrics", "semantic_dimensions"):
        if _exists(table):
            op.execute(f"UPDATE {table} SET project_id = NULL WHERE certified IS TRUE AND project_id IS NOT NULL")


def downgrade() -> None:
    # Domains created here stay: they are the organization's domains now, and removing them
    # would orphan what people filed since. Certified definitions stay shared for the same reason.
    if _exists("master_entities"):
        op.execute("DROP INDEX IF EXISTS ix_master_entities_domain_id")
        op.execute("ALTER TABLE master_entities DROP COLUMN IF EXISTS domain_id")
