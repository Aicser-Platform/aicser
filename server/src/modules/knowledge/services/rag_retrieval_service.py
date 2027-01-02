"""
RAG Retrieval Service — Hybrid (semantic + keyword) search over document chunks.

Follows the same hybrid scoring pattern as QueryPatternService:
    final_score = alpha * embedding_score + (1 - alpha) * keyword_score

Optional rerank step after hybrid retrieval improves order before synthesis.
Chunk metadata (e.g. table_names, column_names) can be used for schema–document join
when combining with Schema RAG in hybrid_rag flows.

Uses pgvector when available; falls back to JSONB cosine similarity in Python.
Always scoped by data_source_id to respect data boundaries.
"""

import asyncio
import logging
import math
import os
import re
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Set

from sqlalchemy import select, text, func
from sqlalchemy.ext.asyncio import AsyncSession

from src.modules.knowledge.models import DocumentChunk, KnowledgeDocument
from src.shared.embedding import QUERY_INSTRUCTION_PREFIX, get_embedding_service

logger = logging.getLogger(__name__)

HYBRID_ALPHA = 0.7  # weight for embedding similarity; 0.3 for keyword
# Defaults on now that rerank is a real cross-encoder (see
# RAG_RERANK_CROSS_ENCODER_MODEL below), not just the keyword-overlap blend
# this flag used to gate -- opt out with USE_RAG_RERANK=false/0 if needed
# (e.g. no outbound internet for the first-run model download).
USE_RAG_RERANK = os.environ.get("USE_RAG_RERANK", "true").strip().lower() in ("1", "true", "yes")
RAG_RERANK_TOP_N = int(os.environ.get("RAG_RERANK_TOP_N", "10").strip() or "10")


@dataclass
class RetrievedChunk:
    """A chunk returned from retrieval with its score and metadata.

    metadata may contain table_names, column_names (list/str) for schema–document join
    when used with Schema RAG in hybrid_rag flows.
    """
    chunk_id: str
    document_id: str
    content: str
    score: float
    token_count: int
    metadata: Optional[Dict[str, Any]] = None
    document_filename: Optional[str] = None


def _with_doc_version(chunk_meta: Any, doc_meta: Any) -> Any:
    """The document's edition facts (knowledge.versions) ride on each of its passages."""
    version = (doc_meta or {}).get("version") if isinstance(doc_meta, dict) else None
    if not version:
        return chunk_meta
    return {**(chunk_meta if isinstance(chunk_meta, dict) else {}), "version": version}


def _cosine_similarity(a: List[float], b: List[float]) -> float:
    """Cosine similarity between two vectors (0..1). Uses simsimd if available."""
    if not a or not b or len(a) != len(b):
        return 0.0
    try:
        import simsimd
        s = float(simsimd.cosine(a, b))
        return max(0.0, min(1.0, s))
    except Exception:
        pass
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(x * x for x in b))
    if na * nb == 0:
        return 0.0
    return max(0.0, min(1.0, dot / (na * nb)))


_STOP_WORDS = {
    "what", "show", "give", "tell", "list", "find", "from", "with",
    "that", "this", "which", "where", "when", "many", "much", "does",
    "have", "been", "will", "would", "could", "should", "about", "into",
    "than", "then", "them", "they", "their", "there", "these", "those",
    "the", "and", "for", "are", "but", "not", "you", "all", "can",
}
# Scripts written without spaces between words (Khmer, Thai, Lao, Burmese, Chinese, Japanese): words can't be split
# on spaces, so their text is compared by overlapping 3-character pieces instead.
_UNSPACED = re.compile(r"[\u1780-\u17FF\u19E0-\u19FF\u0E00-\u0E7F\u0E80-\u0EFF\u1000-\u109F\uAA60-\uAA7F"
                       r"\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF]+")
# INV-41, PO2025-07, 855012345678; each part bounded so a long run of letters can't make matching slow.
_CODE = re.compile(r"[a-z]{1,24}[-_/]?\d{1,24}[a-z0-9-]{0,32}|\d{3,}")


def _terms(text: str) -> Set[str]:
    """What a text is matched on: words (any spaced script, accents kept), codes and numbers, and 3-character pieces
    of unspaced scripts."""
    t = (text or "").lower()
    terms: Set[str] = set(_CODE.findall(t))
    for run in _UNSPACED.findall(t):
        terms |= {run[i:i + 3] for i in range(len(run) - 2)} if len(run) >= 3 else {run}
    spaced = _UNSPACED.sub(" ", t)
    terms |= {w for w in re.findall(r"[^\W\d_]{3,}", spaced) if w not in _STOP_WORDS}
    return terms


def _keyword_score(query: str, content: str) -> float:
    """Share of the query's terms found in the passage (0..1), in every language (see _terms)."""
    q_terms = _terms(query)
    if not q_terms:
        return 0.0
    c_terms = _terms(content)
    if not c_terms:
        return 0.0
    return len(q_terms & c_terms) / len(q_terms)


RAG_LEXICAL_CANDIDATES = int(os.environ.get("RAG_LEXICAL_CANDIDATES", "20") or "20")


def _lexical_patterns(query: str, most: int = 6) -> List[str]:
    """ILIKE patterns for the query's most specific parts: codes and numbers, long words, and 6-character pieces of
    unspaced scripts (whole Khmer/Thai phrases rarely appear verbatim). Empty when nothing is specific enough."""
    t = (query or "").lower()
    picks: List[str] = list(dict.fromkeys(_CODE.findall(t)))
    for run in _UNSPACED.findall(t):
        if len(run) >= 6:
            picks += [run[i:i + 6] for i in range(0, len(run) - 5, 4)]
    spaced = _UNSPACED.sub(" ", t)
    picks += sorted({w for w in re.findall(r"[^\W\d_]{6,}", spaced) if w not in _STOP_WORDS}, key=len, reverse=True)
    out = []
    for p in dict.fromkeys(picks):
        out.append("%" + p.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")
        if len(out) == most:
            break
    return out


def _is_english_only(*texts: str) -> bool:
    """True when the letters are Latin without Vietnamese/other accents: the English reranker reads it well."""
    letters = "".join(re.findall(r"[^\W\d_]", " ".join(texts)))
    return bool(letters) and all(c.isascii() for c in letters)


RERANK_KEYWORD_WEIGHT = 0.4  # blended with the existing hybrid score, not a replacement for it
# Cross-encoder relevance blended with the hybrid (embedding + keyword) score; it leads because
# it reads query and passage together, but a passage the embeddings strongly liked isn't buried.
RERANK_CE_WEIGHT = 0.6

# Cross-encoder rerank: a real relevance model (not just keyword overlap) scores
# each (query, chunk) pair directly, the industry-standard second stage after a
# fast bi-encoder/vector search narrows the candidate set. sentence-transformers
# already ships CrossEncoder alongside the SentenceTransformer this file's
# sibling embedding.py uses for embeddings -- no new dependency. Falls back to
# the keyword-blend rerank below on any load/inference failure (offline
# environment, first-run model download failure, ...), matching this
# codebase's fail-open convention for every optional AI enhancement.
RAG_RERANK_CROSS_ENCODER_MODEL = os.environ.get(
    "RAG_RERANK_CROSS_ENCODER_MODEL", "cross-encoder/ms-marco-MiniLM-L-6-v2"
).strip()
# The English model above can't read Khmer, Thai, Vietnamese…: on those it reorders passages almost at random. A
# query or passages in any other language go to this multilingual one (Apache-2.0, ~100 languages, 471 MB ONNX).
# Empty: every query uses the English model, as before.
RAG_RERANK_MULTILINGUAL_MODEL = os.environ.get(
    "RAG_RERANK_MULTILINGUAL_MODEL", "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1"
).strip()


def _rerank_model_for(query: str, chunks: List["RetrievedChunk"]) -> str:
    if not RAG_RERANK_MULTILINGUAL_MODEL:
        return RAG_RERANK_CROSS_ENCODER_MODEL
    sample = [query] + [str(c.content or "")[:300] for c in chunks[:RAG_RERANK_TOP_N]]
    return RAG_RERANK_CROSS_ENCODER_MODEL if _is_english_only(*sample) else RAG_RERANK_MULTILINGUAL_MODEL
_cross_encoder_cache: dict = {}  # model_name -> loaded CrossEncoder, one per process
_cross_encoder_unavailable = False  # sticky after first load failure -- don't retry every call


def _load_cross_encoder(model_name: str):
    from src.shared.model_loading import MODEL_LOAD_LOCK, track

    track("reranker", _cross_encoder_cache)
    model = _cross_encoder_cache.get(model_name)
    if model is not None:
        return model
    with MODEL_LOAD_LOCK:
        return _load_cross_encoder_locked(model_name)


def _load_cross_encoder_locked(model_name: str):
    model = _cross_encoder_cache.get(model_name)
    if model is None:
        from src.shared.onnx_models import OnnxCrossEncoder

        model = OnnxCrossEncoder(model_name)
        _cross_encoder_cache[model_name] = model
    return model


async def warm_reranker() -> None:
    """Load the rerank model at startup; its first load (~45 s) otherwise landed inside a
    user's first document search, on top of the embedding model's."""
    if not USE_RAG_RERANK:
        return
    import time

    loop = asyncio.get_event_loop()
    for name in filter(None, dict.fromkeys((RAG_RERANK_CROSS_ENCODER_MODEL, RAG_RERANK_MULTILINGUAL_MODEL))):
        started = time.monotonic()
        try:
            model = await loop.run_in_executor(None, _load_cross_encoder, name)
            await loop.run_in_executor(None, lambda: model.predict([("warm up", "warm up")]))
            logger.info("Search rerank model %s ready in %.1fs", name, time.monotonic() - started)
        except Exception as exc:
            logger.warning("Rerank warm-up skipped for %s: %s", name, exc)


async def _cross_encoder_rerank(chunks: List[RetrievedChunk], query: str) -> Optional[List[RetrievedChunk]]:
    """Real cross-encoder rerank. Returns None (caller falls back to keyword
    blend) on any failure -- never raises, this is a quality enhancement, not
    a correctness requirement."""
    global _cross_encoder_unavailable
    if _cross_encoder_unavailable:
        return None
    try:
        import asyncio

        loop = asyncio.get_event_loop()
        model_name = _rerank_model_for(query, chunks)
        model = await loop.run_in_executor(None, _load_cross_encoder, model_name)
        pairs = [(query, ch.content) for ch in chunks]
        # predict() is sync/CPU-bound (or GPU if available) -- executor keeps
        # the event loop free, same pattern as embedding.py's model.encode().
        raw_scores = await loop.run_in_executor(None, lambda: model.predict(pairs))
        # ms-marco cross-encoders output unbounded relevance logits, not a
        # 0..1 probability -- min-max normalize per-request so this always
        # sorts correctly regardless of the score's raw scale, and stays
        # comparable if a caller ever wants to blend it with something else.
        lo, hi = float(min(raw_scores)), float(max(raw_scores))
        spread = hi - lo
        normalized = [((float(s) - lo) / spread if spread > 1e-9 else 0.5) for s in raw_scores]
        # The score people see must be the one that decided the order: showing the pre-rerank
        # hybrid score next to rerank order read as "70%, 71%, 72%… best last".
        for norm, ch in zip(normalized, chunks):
            ch.score = round(RERANK_CE_WEIGHT * norm + (1 - RERANK_CE_WEIGHT) * ch.score, 4)
        return sorted(chunks, key=lambda c: c.score, reverse=True)
    except ImportError:
        logger.info("RAG rerank: onnxruntime not available, falling back to keyword rerank")
        _cross_encoder_unavailable = True
        return None
    except Exception as e:
        logger.warning("RAG cross-encoder rerank failed: %s", e)
        return None


def _keyword_rerank(chunks: List[RetrievedChunk], query: str) -> List[RetrievedChunk]:
    """
    Fallback rerank when the cross-encoder isn't available: re-score top
    candidates by keyword relevance to improve order.

    QUALITY: this used to fully replace the ranking with keyword overlap alone,
    discarding the embedding-similarity signal the hybrid score (ch.score) had
    already computed -- a chunk that's genuinely relevant but phrased with
    different vocabulary than the query could get pushed below a lexically-
    matching but less relevant one. Blends the two instead of replacing.
    """
    if not chunks or not query or not query.strip():
        return chunks
    scored: List[tuple] = []
    for ch in chunks:
        kw = _keyword_score(query, ch.content)
        blended = (1 - RERANK_KEYWORD_WEIGHT) * ch.score + RERANK_KEYWORD_WEIGHT * kw
        scored.append((blended, ch))
    scored.sort(key=lambda x: x[0], reverse=True)
    for blended, ch in scored:
        ch.score = round(blended, 4)  # shown score = ranking score
    return [c for _, c in scored]


async def _rerank_chunks(chunks: List[RetrievedChunk], query: str) -> List[RetrievedChunk]:
    """Rerank the top candidates: real cross-encoder when available, keyword
    blend otherwise. See _cross_encoder_rerank / _keyword_rerank docstrings."""
    if not chunks or not query or not query.strip():
        return chunks
    reranked = await _cross_encoder_rerank(chunks, query)
    if reranked is not None:
        return reranked
    return _keyword_rerank(chunks, query)


class RAGRetrievalService:
    """
    Hybrid retrieval over document_chunks.

    Usage:
        service = RAGRetrievalService(session)
        chunks = await service.retrieve("What is the refund policy?", ds_id, top_k=5)
    """

    def __init__(self, session: AsyncSession):
        self._session = session
        self._pgvector_available: Optional[bool] = None

    async def _pgvector_available_check(self) -> bool:
        if self._pgvector_available is not None:
            return self._pgvector_available
        try:
            ext = await self._session.execute(
                text("SELECT 1 FROM pg_extension WHERE extname = 'vector' LIMIT 1")
            )
            col = await self._session.execute(
                text(
                    "SELECT 1 FROM information_schema.columns "
                    "WHERE table_name = 'document_chunks' AND column_name = 'embedding_vector' LIMIT 1"
                )
            )
            self._pgvector_available = ext.first() is not None and col.first() is not None
        except Exception:
            self._pgvector_available = False
        return self._pgvector_available

    async def _retrieve_pgvector(
        self,
        query: str,
        query_embedding: Optional[List[float]],
        data_source_id: str,
        top_k: int,
        schema_table_names: Optional[List[str]] = None,
        viewer: Optional[Dict[str, Any]] = None,
    ) -> Optional[List[RetrievedChunk]]:
        if not query_embedding or not await self._pgvector_available_check():
            return None
        from src.modules.knowledge.access import acl_params, acl_sql
        try:
            vec_literal = "[" + ",".join(str(float(v)) for v in query_embedding) + "]"
            ann = await self._session.execute(
                text(
                    """
                    SELECT dc.id, dc.document_id, dc.content, dc.token_count, dc.metadata,
                           kd.filename,
                           (dc.embedding_vector <=> CAST(:qvec AS vector)) AS dist, kd.metadata
                    FROM document_chunks dc
                    JOIN knowledge_documents kd ON kd.id = dc.document_id
                    WHERE dc.data_source_id = :ds_id
                      AND kd.status = 'ready'
                      AND dc.embedding_vector IS NOT NULL
                      AND """ + acl_sql("kd") + """
                    ORDER BY dist
                    LIMIT :limit
                    """
                ),
                {"qvec": vec_literal, "ds_id": data_source_id, "limit": max(top_k, RAG_RERANK_TOP_N), **acl_params(viewer)},
            )
            rows = ann.fetchall()
            # Exact words the embeddings can miss (an invoice number, a name, a Khmer term): passages containing
            # them join the candidates; the scoring and rerank below decide their place. Uses the trigram index.
            patterns = _lexical_patterns(query)
            if patterns:
                have = {r[0] for r in rows}
                lex = await self._session.execute(
                    text(
                        """
                        SELECT dc.id, dc.document_id, dc.content, dc.token_count, dc.metadata,
                               kd.filename,
                               (dc.embedding_vector <=> CAST(:qvec AS vector)) AS dist, kd.metadata
                        FROM document_chunks dc
                        JOIN knowledge_documents kd ON kd.id = dc.document_id
                        WHERE dc.data_source_id = :ds_id
                          AND kd.status = 'ready'
                          AND dc.embedding_vector IS NOT NULL
                          AND dc.content ILIKE ANY(CAST(:pats AS text[]))
                          AND """ + acl_sql("kd") + """
                        ORDER BY dist
                        LIMIT :lex_limit
                        """
                    ),
                    {"qvec": vec_literal, "ds_id": data_source_id, "pats": patterns,
                     "lex_limit": RAG_LEXICAL_CANDIDATES, **acl_params(viewer)},
                )
                rows += [r for r in lex.fetchall() if r[0] not in have]
            if not rows:
                return None
        except Exception as exc:
            # RELIABILITY: this used to catch-and-continue without rolling
            # back -- any failure here (this one included: `:qvec::vector`
            # silently breaks SQLAlchemy's text() bind-parameter parsing,
            # a known gotcha, always throwing PostgresSyntaxError) leaves the
            # session's transaction poisoned. The caller's own JSONB fallback
            # query then failed too, with a *different*, misleading
            # InFailedSQLTransactionError that fully masked this one -- and
            # since this was logged at debug level, none of it was visible
            # in production logs. Rolling back here, and logging at warning,
            # is what makes the JSONB fallback actually work as a fallback.
            logger.warning("pgvector retrieval failed, falling back to JSONB: %s", exc)
            await self._session.rollback()
            return None

        schema_tables_lower: Set[str] = set()
        if schema_table_names:
            schema_tables_lower = {t.strip().lower() for t in schema_table_names if t and isinstance(t, str)}

        candidates: List[RetrievedChunk] = []
        for row in rows:
            chunk_id, document_id, content, token_count, chunk_meta, doc_filename, dist, doc_meta = row
            chunk_meta = _with_doc_version(chunk_meta, doc_meta)
            score = max(0.0, min(1.0, 1.0 - float(dist or 1.0)))
            kw = _keyword_score(query, content or "")
            final_score = 0.85 * score + 0.15 * kw
            if schema_tables_lower and isinstance(chunk_meta, dict):
                meta_tables = chunk_meta.get("table_names") or chunk_meta.get("tables") or []
                if isinstance(meta_tables, str):
                    meta_tables = [meta_tables]
                for t in meta_tables:
                    if t and isinstance(t, str) and t.strip().lower() in schema_tables_lower:
                        final_score = min(1.0, final_score + 0.05)
                        break
            candidates.append(
                RetrievedChunk(
                    chunk_id=str(chunk_id),
                    document_id=str(document_id),
                    content=content,
                    score=round(final_score, 4),
                    token_count=token_count or 0,
                    metadata=chunk_meta,
                    document_filename=doc_filename,
                )
            )
        candidates.sort(key=lambda c: c.score, reverse=True)
        if USE_RAG_RERANK and len(candidates) > top_k:
            candidates = await _rerank_chunks(candidates, query)
        return (await self._final_order(candidates, query, data_source_id))[:top_k]

    async def _final_order(self, candidates: List[RetrievedChunk], query: str, data_source_id: str) -> List[RetrievedChunk]:
        """The text's order fused with the knowledge graph's links and currentness (knowledge.ranking)."""
        from src.modules.knowledge.ranking import fuse, graph_scores

        try:
            graph = await graph_scores(self._session, data_source_id, query, sorted({c.document_id for c in candidates}))
        except Exception as exc:  # noqa: BLE001 - the text's order stands
            logger.debug("graph scores not read: %s", exc)
            await self._session.rollback()
            graph = {}
        return fuse(candidates, graph)

    async def retrieve(
        self,
        query: str,
        data_source_id: str,
        top_k: int = 5,
        schema_table_names: Optional[List[str]] = None,
        viewer: Optional[Dict[str, Any]] = None,
    ) -> List[RetrievedChunk]:
        """
        ``viewer`` ({"email", "groups"}, knowledge.access.viewer_for): who is searching. A document synced with its
        source's permissions is found only by them; without a viewer such documents are left out (fail closed).

        Retrieve top-k relevant chunks for a query, scoped to a data source.
        Uses hybrid ranking: embedding similarity + keyword overlap.
        Optional rerank (USE_RAG_RERANK) re-orders top candidates for relevance.
        When schema_table_names is provided (e.g. from Schema RAG), chunks whose
        metadata contains those table names get a small score boost for schema–document join.
        """
        if not query or not query.strip():
            return []

        query_embedding = await get_embedding_service().embed_text(
            query,
            instruction_prefix=QUERY_INSTRUCTION_PREFIX,
        )

        pgvector_hits = await self._retrieve_pgvector(
            query,
            query_embedding,
            data_source_id,
            top_k,
            schema_table_names,
            viewer,
        )
        if pgvector_hits is not None:
            return pgvector_hits

        # 1. Load all chunks for this data source (with document filenames)
        stmt = (
            select(
                DocumentChunk.id,
                DocumentChunk.document_id,
                DocumentChunk.content,
                DocumentChunk.token_count,
                DocumentChunk.embedding,
                DocumentChunk.chunk_metadata,
                KnowledgeDocument.filename,
                KnowledgeDocument.doc_metadata,
                KnowledgeDocument.source_acl,
            )
            .join(KnowledgeDocument, DocumentChunk.document_id == KnowledgeDocument.id)
            .where(DocumentChunk.data_source_id == data_source_id)
            .where(KnowledgeDocument.status == "ready")
        )
        result = await self._session.execute(stmt)
        from src.modules.knowledge.access import acl_allows

        rows = [r[:-1] for r in result.all() if acl_allows(r[-1], viewer)]

        if not rows:
            logger.debug("No ready chunks found for data_source_id=%s", data_source_id)
            return []

        schema_tables_lower: Set[str] = set()
        if schema_table_names:
            schema_tables_lower = {t.strip().lower() for t in schema_table_names if t and isinstance(t, str)}

        # 3. Score each chunk
        scored: List[tuple] = []
        for row in rows:
            chunk_id, document_id, content, token_count, embedding, chunk_meta, doc_filename, doc_meta = row
            chunk_meta = _with_doc_version(chunk_meta, doc_meta)

            # Embedding similarity
            emb_score = 0.0
            if query_embedding and embedding and isinstance(embedding, list):
                emb_score = _cosine_similarity(query_embedding, embedding)

            # Keyword similarity
            kw_score = _keyword_score(query, content)

            # Hybrid score
            if query_embedding:
                final_score = HYBRID_ALPHA * emb_score + (1 - HYBRID_ALPHA) * kw_score
            else:
                final_score = kw_score

            # Optional: boost chunks that reference schema tables (for schema–document join)
            if schema_tables_lower and isinstance(chunk_meta, dict):
                meta_tables = chunk_meta.get("table_names") or chunk_meta.get("tables") or []
                if isinstance(meta_tables, str):
                    meta_tables = [meta_tables]
                for t in meta_tables:
                    if t and isinstance(t, str) and t.strip().lower() in schema_tables_lower:
                        final_score = min(1.0, final_score + 0.05)
                        break

            scored.append((
                final_score,
                RetrievedChunk(
                    chunk_id=str(chunk_id),
                    document_id=str(document_id),
                    content=content,
                    score=round(final_score, 4),
                    token_count=token_count or 0,
                    metadata=chunk_meta,
                    document_filename=doc_filename,
                ),
            ))

        # 4. Sort by score descending; take more if rerank enabled
        scored.sort(key=lambda x: x[0], reverse=True)
        take_n = max(top_k, RAG_RERANK_TOP_N) if USE_RAG_RERANK else top_k
        candidates = [item[1] for item in scored[:take_n]]

        # 5. Optional rerank over top candidates
        if USE_RAG_RERANK and len(candidates) > top_k:
            candidates = await _rerank_chunks(candidates, query)
        return (await self._final_order(candidates, query, data_source_id))[:top_k]

    async def retrieve_multi(
        self,
        query: str,
        data_source_ids: List[str],
        top_k_per_source: int = 5,
        global_top_k: int = 8,
        schema_table_names: Optional[List[str]] = None,
        viewer: Optional[Dict[str, Any]] = None,
    ) -> List[RetrievedChunk]:
        """Retrieve from multiple knowledge bases, dedupe by chunk_id, return global top-k (``viewer``: see retrieve)."""
        if not query or not query.strip() or not data_source_ids:
            return []

        merged: Dict[str, RetrievedChunk] = {}
        for ds_id in data_source_ids:
            if not ds_id:
                continue
            try:
                chunks = await self.retrieve(
                    query,
                    str(ds_id),
                    top_k=top_k_per_source,
                    schema_table_names=schema_table_names,
                    viewer=viewer,
                )
            except Exception as exc:
                logger.warning("retrieve_multi failed for data_source_id=%s: %s", ds_id, exc)
                continue
            for ch in chunks:
                existing = merged.get(ch.chunk_id)
                if existing is None or ch.score > existing.score:
                    merged[ch.chunk_id] = ch

        ranked = sorted(merged.values(), key=lambda c: c.score, reverse=True)
        return ranked[:global_top_k]

    async def has_documents(self, data_source_id: str) -> bool:
        """Check if a data source has any ready knowledge documents."""
        stmt = (
            select(func.count(KnowledgeDocument.id))
            .where(KnowledgeDocument.data_source_id == data_source_id)
            .where(KnowledgeDocument.status == "ready")
        )
        result = await self._session.execute(stmt)
        count = result.scalar() or 0
        return count > 0

    async def retrieval_health(self) -> Dict[str, Any]:
        """Report pgvector availability, chunk stats, and optional probe latency."""
        import time

        pgvector_ext = False
        embedding_vector_column = False
        try:
            ext_row = await self._session.execute(
                text("SELECT 1 FROM pg_extension WHERE extname = 'vector' LIMIT 1")
            )
            pgvector_ext = ext_row.first() is not None
        except Exception:
            pgvector_ext = False

        try:
            col_row = await self._session.execute(
                text(
                    "SELECT 1 FROM information_schema.columns "
                    "WHERE table_name = 'document_chunks' AND column_name = 'embedding_vector' LIMIT 1"
                )
            )
            embedding_vector_column = col_row.first() is not None
        except Exception:
            embedding_vector_column = False

        # NOTE: SQLAlchemy's JSONB type serializes a Python `None` embedding
        # (an embedding call that failed) as a JSON *null* literal, not SQL
        # NULL -- `embedding IS NOT NULL` is true for those rows too, so it
        # was overcounting "with embedding" by including chunks that have no
        # usable vector at all. jsonb_typeof(...) = 'array' is the real check.
        stats_row = await self._session.execute(
            text(
                "SELECT COUNT(*) AS total, "
                "COUNT(*) FILTER (WHERE jsonb_typeof(embedding) = 'array') AS with_json_embedding "
                "FROM document_chunks"
            )
        )
        stats = stats_row.mappings().first() or {}
        total_chunks = int(stats.get("total") or 0)
        with_json = int(stats.get("with_json_embedding") or 0)

        # RELIABILITY: this used to report "backend": "pgvector" purely from
        # the extension/column *existing*, not from any row actually having
        # embedding_vector populated -- the pgvector fast path was silently
        # dead (nothing wrote to that column) for months while this endpoint
        # kept reporting it as active. Count real coverage instead.
        with_pgvector = 0
        if embedding_vector_column:
            try:
                pv_row = await self._session.execute(
                    text("SELECT COUNT(*) FILTER (WHERE embedding_vector IS NOT NULL) FROM document_chunks")
                )
                with_pgvector = int(pv_row.scalar() or 0)
            except Exception:
                with_pgvector = 0

        pgvector_populated = pgvector_ext and embedding_vector_column and (total_chunks == 0 or with_pgvector > 0)
        backend = "pgvector" if pgvector_populated else "jsonb_hybrid"

        # RELIABILITY: surfaces a config-vs-stored embedding model mismatch
        # (EMBEDDING_MODEL/EMBEDDING_PROVIDER changed after chunks were
        # embedded) instead of leaving it to silently degrade retrieval --
        # see current_embedding_model_id()'s docstring.
        live_model = "unknown"
        stored_models: List[str] = []
        try:
            from src.shared.embedding import get_embedding_service

            live_model = get_embedding_service().current_model_id()
            models_row = await self._session.execute(
                text(
                    "SELECT DISTINCT embedding_model FROM document_chunks "
                    "WHERE embedding_model IS NOT NULL"
                )
            )
            stored_models = [r[0] for r in models_row.all() if r[0]]
        except Exception:
            pass
        stale_embedding_model = bool(
            stored_models and live_model != "unknown" and live_model not in stored_models
        )

        probe_ms: Optional[float] = None
        if total_chunks > 0:
            ds_row = await self._session.execute(
                select(DocumentChunk.data_source_id)
                .join(KnowledgeDocument, DocumentChunk.document_id == KnowledgeDocument.id)
                .where(KnowledgeDocument.status == "ready")
                .limit(1)
            )
            ds_id = ds_row.scalar()
            if ds_id:
                t0 = time.perf_counter()
                try:
                    await self.retrieve("health check probe", str(ds_id), top_k=1)
                    probe_ms = round((time.perf_counter() - t0) * 1000, 2)
                except Exception as exc:
                    logger.debug("retrieval_health probe failed: %s", exc)

        return {
            "backend": backend,
            "pgvector_extension": pgvector_ext,
            "embedding_vector_column": embedding_vector_column,
            "total_chunks": total_chunks,
            "chunks_with_json_embedding": with_json,
            "chunks_with_pgvector_embedding": with_pgvector,
            "live_embedding_model": live_model,
            "stored_embedding_models": stored_models,
            "stale_embedding_model": stale_embedding_model,
            "probe_latency_ms": probe_ms,
            "healthy": (total_chunks == 0 or with_json > 0 or with_pgvector > 0) and not stale_embedding_model,
        }
