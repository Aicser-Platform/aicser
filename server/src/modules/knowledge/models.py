"""Knowledge / RAG domain SQLAlchemy models."""
from sqlalchemy import (
    Boolean, Column, String, Integer, BigInteger, DateTime, Text, ForeignKey,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.sql import func, text

from src.db.base import Base
# Ensure data_sources table is registered in Base.metadata for ForeignKey("data_sources.id")
from src.modules.data.models import DataSource  # noqa: F401


class KnowledgeDocument(Base):
    """
    Knowledge document metadata for RAG (Retrieval-Augmented Generation).
    Table: knowledge_documents

    Tracks uploaded documents (PDF, DOCX, MD, TXT) that are chunked and
    embedded for semantic retrieval during AI-powered analysis.
    """
    __tablename__ = "knowledge_documents"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid(), index=True)
    data_source_id = Column(String, ForeignKey("data_sources.id"), nullable=False, index=True)
    user_id = Column(UUID(as_uuid=True), nullable=False, index=True)
    filename = Column(String, nullable=False)
    file_type = Column(String(10), nullable=True)  # pdf, md, txt, docx
    # SHA-256 of the raw uploaded file bytes, scoped per data_source_id (see
    # the (data_source_id, content_hash) index) -- lets ingest_document()
    # detect "this exact file is already ingested here" before spending any
    # parse/chunk/embed work on a byte-identical re-upload.
    content_hash = Column(String(64), nullable=True, index=False)
    # Object-storage key (see UploadDatasourceStorageService -- same
    # S3/Azure Blob/PostgreSQL-backed storage CSV/datasource uploads use) the
    # original uploaded file's bytes are durably stored under. NULL for
    # documents ingested before this column existed (their originals were
    # never durably stored, only used once via a local-disk path that was
    # never cleaned up -- not backfillable) and for documents ingested via a
    # path that doesn't persist an original (e.g. knowledge_connectors sync,
    # which ingests a synthesized page body, not an uploaded file).
    object_key = Column(Text, nullable=True)
    chunk_count = Column(Integer, nullable=True, server_default=text("0"))
    status = Column(String(20), nullable=True, server_default=text("'processing'"))  # processing, ready, failed
    error_message = Column(Text, nullable=True)
    doc_metadata = Column("metadata", JSONB, nullable=True)  # page_count, word_count, etc.
    # Who the source (Google Drive, OneDrive, SharePoint…) shows this file to: {"owner_email", "emails", "groups",
    # "domains", "anyone"}. Search shows it only to them (knowledge.access.acl_allows); NULL: the library's access only.
    source_acl = Column(JSONB, nullable=True)

    created_at = Column(DateTime(timezone=True), nullable=True, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=True, server_default=func.now(), onupdate=func.now())


class DocumentChunk(Base):
    """
    Individual text chunks from knowledge documents, with embeddings for
    hybrid (semantic + keyword) retrieval.
    Table: document_chunks
    """
    __tablename__ = "document_chunks"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid(), index=True)
    document_id = Column(UUID(as_uuid=True), ForeignKey("knowledge_documents.id", ondelete="CASCADE"), nullable=False, index=True)
    data_source_id = Column(String, nullable=False, index=True)
    chunk_index = Column(Integer, nullable=False)
    content = Column(Text, nullable=False)
    token_count = Column(Integer, nullable=True)
    embedding = Column(JSONB, nullable=True)  # JSONB list of floats (pgvector migration optional)
    # Which model produced `embedding`/`embedding_vector`, and its width -- lets a
    # config-vs-stored-data mismatch (e.g. EMBEDDING_MODEL changed) be detected
    # instead of silently degrading retrieval. See current_embedding_model_id().
    embedding_model = Column(String, nullable=True)
    embedding_dims = Column(Integer, nullable=True)
    chunk_metadata = Column("metadata", JSONB, nullable=True)  # page_number, section_title, heading, etc.

    created_at = Column(DateTime(timezone=True), nullable=True, server_default=func.now())


class SchemaTableIndex(Base):
    """
    Table-level schema index for Schema RAG: one row per table per data source.
    Embedding is built from table_name + column names + types + descriptions.

    domain_tag: Business domain cluster assigned at index time (Finance, Sales, Product, Ops…).
    Used by the domain router to narrow candidates from 50K+ tables to a small domain set
    before the semantic ranker, making Schema RAG feasible at enterprise scale.
    Migration: alembic revision --autogenerate -m "add schema_table_index.domain_tag"
    """
    __tablename__ = "schema_table_index"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid(), index=True)
    data_source_id = Column(String, nullable=False, index=True)
    table_name = Column(String(255), nullable=False, index=True)
    schema_name = Column(String(255), nullable=True)
    column_names_json = Column(JSONB, nullable=True)
    column_types_json = Column(JSONB, nullable=True)
    description = Column(Text, nullable=True)
    row_count = Column(BigInteger, nullable=True)
    embedding = Column(JSONB, nullable=True)
    # Domain cluster for two-stage retrieval (schema scale: 10K+ tables)
    domain_tag = Column(String(64), nullable=True, index=True)
    updated_at = Column(DateTime(timezone=True), nullable=True, server_default=func.now())
    # Warehouse scale (migration 2027_01_09): the vector searched inside Postgres (HNSW), the words matched by trigram,
    # a hash of the table's shape (only changed tables are re-indexed), and ranking signals.
    # embedding_vec vector(384) is in the table too, read and written with SQL (schema_index_service.py).
    signature = Column(String(40), nullable=True)
    search_text = Column(Text, nullable=True)
    certified = Column(Boolean, nullable=False, server_default=text("false"))
    popularity = Column(Integer, nullable=False, server_default=text("0"))


class SchemaColumnIndex(Base):
    """
    Column-level schema index for Schema RAG (optional, for very large schemas).
    One row per column per table per data source.
    """
    __tablename__ = "schema_column_index"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid(), index=True)
    data_source_id = Column(String, nullable=False, index=True)
    table_name = Column(String(255), nullable=False, index=True)
    column_name = Column(String(255), nullable=False, index=True)
    data_type = Column(String(64), nullable=True)
    description = Column(Text, nullable=True)
    embedding = Column(JSONB, nullable=True)
    updated_at = Column(DateTime(timezone=True), nullable=True, server_default=func.now())
