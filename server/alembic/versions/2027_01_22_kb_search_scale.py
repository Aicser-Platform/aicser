"""Knowledge search at scale and in every language: HNSW for passage vectors (IVFFlat's recall falls as a library
grows unless its lists are re-tuned; HNSW needs no tuning), and a trigram index on passage text so exact words, codes
and Khmer/Thai terms are found inside Postgres (rag_retrieval_service._lexical_patterns).

Both indexes are built CONCURRENTLY: a large library keeps answering searches while they build.

Revision ID: 2027_01_22_kb_search_scale
Revises: 2027_01_21_tenant_rls_all
"""

import sqlalchemy as sa
from alembic import op

revision = "2027_01_22_kb_search_scale"
down_revision = "2027_01_21_tenant_rls_all"
branch_labels = None
depends_on = None


def _has_vector_column(conn) -> bool:
    return bool(conn.execute(sa.text(
        "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AND EXISTS ("
        "SELECT 1 FROM information_schema.columns WHERE table_name = 'document_chunks' "
        "AND column_name = 'embedding_vector')")).scalar())


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
    vectors = _has_vector_column(op.get_bind())
    with op.get_context().autocommit_block():
        op.execute("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_document_chunks_content_trgm "
                   "ON document_chunks USING gin (content gin_trgm_ops)")
        if vectors:
            op.execute("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_document_chunks_embedding_hnsw "
                       "ON document_chunks USING hnsw (embedding_vector vector_cosine_ops)")
            op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_document_chunks_embedding_vector")


def downgrade() -> None:
    vectors = _has_vector_column(op.get_bind())
    with op.get_context().autocommit_block():
        if vectors:
            op.execute("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_document_chunks_embedding_vector "
                       "ON document_chunks USING ivfflat (embedding_vector vector_cosine_ops) WITH (lists = 100)")
            op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_document_chunks_embedding_hnsw")
        op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_document_chunks_content_trgm")
