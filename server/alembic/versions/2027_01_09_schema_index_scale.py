"""Schema index at warehouse scale (a million tables): vectors searched inside Postgres, names by trigram, a per-table
signature so only changed tables are re-indexed, and ranking signals (certified, popularity).

Revision ID: 2027_01_09_schema_index_scale
Revises: 2027_01_08_company_work
"""

from alembic import op

revision = "2027_01_09_schema_index_scale"
down_revision = "2027_01_08_company_work"
branch_labels = None
depends_on = None

BACKFILL_WORDS = r"""
    UPDATE schema_table_index t SET search_text = left(lower(trim(regexp_replace(replace(replace(regexp_replace(
        concat_ws(' ', schema_name, table_name,
            (SELECT string_agg(c, ' ') FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(column_names_json::jsonb) = 'array'
                THEN column_names_json::jsonb ELSE '[]'::jsonb END) c), description),
        '([a-z])([A-Z])', '\1 \2', 'g'), '_', ' '), '.', ' '), '\s+', ' ', 'g'))), 4000)
    WHERE search_text IS NULL
"""


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
    op.execute("""
        ALTER TABLE schema_table_index
            ADD COLUMN IF NOT EXISTS embedding_vec vector(384),
            ADD COLUMN IF NOT EXISTS signature VARCHAR(40),
            ADD COLUMN IF NOT EXISTS search_text TEXT,
            ADD COLUMN IF NOT EXISTS certified BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS popularity INTEGER NOT NULL DEFAULT 0
    """)
    # The JSON copies of 384-wide vectors move into the vector column (other widths are re-embedded on next index).
    op.execute("""
        UPDATE schema_table_index SET embedding_vec = CAST(embedding::text AS vector)
        WHERE embedding_vec IS NULL AND jsonb_typeof(embedding) = 'array' AND jsonb_array_length(embedding) = 384
    """)
    # Words for the name search, as schema_index_service.search_words writes them (existing rows are only rewritten
    # when their table changes).
    op.execute(BACKFILL_WORDS)
    op.execute("CREATE INDEX IF NOT EXISTS ix_schema_table_index_vec ON schema_table_index "
               "USING hnsw (embedding_vec vector_cosine_ops)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_schema_table_index_trgm ON schema_table_index "
               "USING gin (search_text gin_trgm_ops)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_schema_table_index_source_name ON schema_table_index "
               "(data_source_id, schema_name, table_name)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_schema_column_index_source_table ON schema_column_index "
               "(data_source_id, table_name)")
    # Column vectors were never read: the rows stay (names, types, descriptions fill in a chosen table), the JSON
    # vectors go, which at a million tables is most of the index's size.
    op.execute("UPDATE schema_column_index SET embedding = NULL WHERE embedding IS NOT NULL")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_schema_column_index_source_table")
    op.execute("DROP INDEX IF EXISTS ix_schema_table_index_source_name")
    op.execute("DROP INDEX IF EXISTS ix_schema_table_index_trgm")
    op.execute("DROP INDEX IF EXISTS ix_schema_table_index_vec")
    op.execute("ALTER TABLE schema_table_index DROP COLUMN IF EXISTS popularity, DROP COLUMN IF EXISTS certified, "
               "DROP COLUMN IF EXISTS search_text, DROP COLUMN IF EXISTS signature, DROP COLUMN IF EXISTS embedding_vec")
