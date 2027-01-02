"""
Document Ingestion Service for RAG Knowledge Base.

Parses uploaded documents (PDF, DOCX, MD, TXT), splits into semantic chunks,
generates embeddings via the existing EmbeddingService, and persists to the
document_chunks table.

Content coverage:
- Text: full (PDF text layer, DOCX paragraphs, MD/TXT).
- Tables: structured extraction (PDF via PyMuPDF find_tables()→Markdown; DOCX via document.tables→Markdown).
- Images and scanned PDF pages: read with OCR (src/shared/ocr). PowerPoint and Excel: their text and tables.
See KNOWLEDGE_BASE_CONTENT_COVERAGE.md in this package for full matrix.
"""

import asyncio
import hashlib
import logging
import os
import re
import uuid
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.config import settings
from src.modules.knowledge.models import DocumentChunk, KnowledgeDocument
from src.shared.embedding import get_embedding_service

logger = logging.getLogger(__name__)

# ── Configuration ────────────────────────────────────────────────────────────
CHUNK_TARGET_TOKENS = 600
CHUNK_MAX_TOKENS = 800
CHUNK_OVERLAP_TOKENS = 100
EMBEDDING_BATCH_SIZE = 20
APPROX_CHARS_PER_TOKEN = 4  # rough heuristic for tiktoken-less estimation
# Must match the fixed pgvector column width -- see migration
# 2026_08_28_resize_embedding_vector_384 (originally 1536, OpenAI
# text-embedding-3-small's dimension; resized to 384 to match
# embedding_service.py's default local model, BAAI/bge-small-en-v1.5, since
# that's what most deployments actually embed with now). An embedding of any
# other width (e.g. a non-default local model or an API provider) is stored
# in the JSONB column only -- correct, if slower, degraded behavior; see
# EMBEDDING_LOCAL_MODEL in embedding_service.py if a deployment needs a
# different width to get the fast ANN path back.
PGVECTOR_EMBEDDING_DIMENSIONS = 384

_TIKTOKEN_ENCODING = None
_TIKTOKEN_LOAD_ATTEMPTED = False


def _get_tiktoken_encoding():
    global _TIKTOKEN_ENCODING, _TIKTOKEN_LOAD_ATTEMPTED
    if _TIKTOKEN_LOAD_ATTEMPTED:
        return _TIKTOKEN_ENCODING
    _TIKTOKEN_LOAD_ATTEMPTED = True
    try:
        import tiktoken

        _TIKTOKEN_ENCODING = tiktoken.get_encoding("cl100k_base")
    except Exception:
        logger.warning("tiktoken unavailable; falling back to chars/4 token estimation")
        _TIKTOKEN_ENCODING = None
    return _TIKTOKEN_ENCODING


# Max pages to process per document (0 = no limit). Prevents OOM on huge PDFs.
def _max_pages_per_document() -> int:
    return getattr(settings, "KNOWLEDGE_MAX_PAGES_PER_DOCUMENT", 0) or 0


@dataclass
class RawSection:
    """A section of parsed text with metadata."""
    text: str
    page_number: Optional[int] = None
    heading: Optional[str] = None
    source_filename: Optional[str] = None
    content_type: Optional[str] = None  # "table" | None (body text)


TRANSCRIPT_SECTION_SECONDS = 180
_CUE_TIME = re.compile(r"(\d{1,2}:)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->")
_VOICE = re.compile(r"^<v(?:\.[^ >]*)?\s+([^>]+)>(.*?)(?:</v>)?$", re.S)


def _clock(seconds: float) -> str:
    s = int(seconds)
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


def parse_transcript(content: str) -> List[Tuple[float, str, str]]:
    """(start seconds, speaker, text) for each cue of a WebVTT or SRT file."""
    cues: List[Tuple[float, str, str]] = []
    for block in re.split(r"\n\s*\n", content.replace("\r\n", "\n")):
        lines = [ln.strip() for ln in block.strip().split("\n") if ln.strip()]
        timing = next((i for i, ln in enumerate(lines) if "-->" in ln), None)
        if timing is None:
            continue
        m = _CUE_TIME.search(lines[timing])
        if not m:
            continue
        hours = int(m.group(1)[:-1]) if m.group(1) else 0
        start = hours * 3600 + int(m.group(2)) * 60 + int(m.group(3)) + int(m.group(4).ljust(3, "0")) / 1000
        text = " ".join(lines[timing + 1:])
        speaker = ""
        voice = _VOICE.match(text)
        if voice:
            speaker, text = voice.group(1).strip(), voice.group(2)
        elif re.match(r"^[A-Z][\w .'-]{0,40}:\s", text):
            speaker, text = text.split(":", 1)[0].strip(), text.split(":", 1)[1]
        text = re.sub(r"<[^>]+>", "", text).strip()
        if text:
            cues.append((start, speaker, text))
    return cues


@dataclass
class ChunkData:
    """A text chunk ready for embedding and storage."""
    content: str
    token_count: int
    chunk_index: int = 0
    metadata: Dict[str, Any] = field(default_factory=dict)


# Scanned pages read with a vision model per document (each is a model call).
_OCR_MAX_PAGES = int(os.getenv("KNOWLEDGE_OCR_MAX_PAGES", "30"))


def _link_in_graph_later(doc_id: str) -> None:
    """Which edition is current (knowledge.versions, every edition), then, on Enterprise, link the ready document into
    the knowledge graph (the things it talks about, the notes it links to), in the background (ontology.linking).
    Never in the way of ingestion."""
    from src.core.edition import is_ee_enabled

    try:
        import asyncio

        from src.modules.knowledge.versions import mark_versions_safely

        asyncio.get_running_loop().create_task(mark_versions_safely(doc_id))
    except Exception:  # noqa: BLE001
        logger.debug("Versions not scheduled for %s", doc_id, exc_info=True)
    if not is_ee_enabled():
        return
    try:
        import asyncio
        import importlib

        linking = importlib.import_module("src.modules.ontology.linking")
        asyncio.get_running_loop().create_task(linking.link_document_safely(doc_id))
    except Exception:  # noqa: BLE001
        logger.debug("Graph linking not scheduled for %s", doc_id, exc_info=True)


class DocumentIngestionService:
    """
    End-to-end document ingestion: parse → chunk → embed → store.

    Usage:
        service = DocumentIngestionService(session)
        doc = await service.ingest_document(file_path, data_source_id, user_id)
    """

    def __init__(self, session: AsyncSession):
        self._session = session
        self._pgvector_available: Optional[bool] = None
        # page number -> the OCR engine's confidence, for pages read from pictures
        self.ocr_confidence: Dict[int, float] = {}

    async def _pgvector_available_check(self) -> bool:
        """Mirrors RAGRetrievalService's probe (same table/extension check) --
        cached per-service-instance since ingestion of one document issues
        this once, not once per chunk."""
        if self._pgvector_available is not None:
            return self._pgvector_available
        try:
            from sqlalchemy import text as _sa_text

            ext = await self._session.execute(
                _sa_text("SELECT 1 FROM pg_extension WHERE extname = 'vector' LIMIT 1")
            )
            col = await self._session.execute(
                _sa_text(
                    "SELECT 1 FROM information_schema.columns "
                    "WHERE table_name = 'document_chunks' AND column_name = 'embedding_vector' LIMIT 1"
                )
            )
            self._pgvector_available = ext.first() is not None and col.first() is not None
        except Exception:
            self._pgvector_available = False
        return self._pgvector_available

    async def _resolve_organization_id(self, user_id: Optional[str]) -> Optional[str]:
        """Best-effort: resolve user_id's organization so an org BYOK
        embedding key (EE-only feature -- see
        ee/modules/ai/services/user_byok_embedding.py) can be used for this
        document's chunks. Returns None (falls back to the platform-wide
        EMBEDDING_PROVIDER config, exactly as before this existed) when EE
        isn't enabled, user_id is missing, or resolution fails for any
        reason -- must never block ingestion."""
        if not user_id:
            return None
        try:
            from src.core.edition import is_ee_enabled

            if not is_ee_enabled():
                return None
            from src.modules.ai.services.user_byok_models import _resolve_user_organization_id

            return await _resolve_user_organization_id(str(user_id), None)
        except Exception as exc:
            logger.debug("Organization resolution skipped for BYOK embeddings: %s", exc)
            return None

    # ── Public API ───────────────────────────────────────────────────────

    async def ingest_document(
        self,
        file_path: str,
        data_source_id: str,
        user_id: str,
        filename: Optional[str] = None,
        document_id: Optional[uuid.UUID] = None,
        object_key: Optional[str] = None,
    ) -> KnowledgeDocument:
        """
        Ingest a single document end-to-end.
        Returns the KnowledgeDocument row (status will be 'ready' or 'failed').

        document_id: when provided, reuse this pre-existing KnowledgeDocument
        row (already created with status="processing") instead of creating a
        new one -- used by the upload router, which creates the row up front
        and enqueues this whole call as a background ARQ job (see
        ingest_knowledge_document in src/shared/jobs/tasks.py) so the HTTP
        response can return a real document id immediately instead of
        blocking on parse+chunk+embed. Legacy callers that don't pass this
        (e.g. ee/modules/knowledge_connectors/router.py's sync, which has no
        pre-created row to hand in) get the original create-a-new-row
        behavior, unchanged.
        object_key: object-storage key (see UploadDatasourceStorageService)
        the original file's bytes are durably stored under; persisted onto
        the row so a later download endpoint can retrieve the original file.
        Only meaningful when the caller actually stored the file there.
        """
        resolved_filename = filename or os.path.basename(file_path)
        file_type = self._detect_file_type(resolved_filename)

        content_hash = await asyncio.get_event_loop().run_in_executor(None, self._hash_file, file_path)

        # DEDUP: an identical file already ingested (and successfully embedded)
        # for this data source needs no new parse/chunk/embed work at all --
        # without this, a re-upload (accidental double-click, "did that
        # upload work?" retry) silently duplicated every chunk in retrieval
        # results and re-spent real embedding cost (CPU for the local model,
        # or a metered API call per chunk for an API-backed provider).
        if content_hash:
            dedup_stmt = select(KnowledgeDocument).where(
                KnowledgeDocument.data_source_id == data_source_id,
                KnowledgeDocument.content_hash == content_hash,
                KnowledgeDocument.status == "ready",
            )
            if document_id is not None:
                # Exclude the caller's own placeholder row -- it always has
                # status="processing" at this point so it wouldn't match
                # anyway, but excluding it explicitly makes the intent clear.
                dedup_stmt = dedup_stmt.where(KnowledgeDocument.id != document_id)
            existing = (await self._session.execute(dedup_stmt)).scalar_one_or_none()
            if existing is not None:
                logger.info(
                    "Skipping ingest of %s: identical content already ingested as document %s",
                    resolved_filename, existing.id,
                )
                if document_id is not None:
                    # A placeholder row was already created and its id
                    # already handed back in the HTTP response before this
                    # background job ran -- fold it onto the existing ready
                    # document's results instead of leaving it stuck at
                    # status="processing" forever.
                    await self._session.execute(
                        update(KnowledgeDocument)
                        .where(KnowledgeDocument.id == document_id)
                        .values(
                            status="ready",
                            file_type=file_type,
                            content_hash=content_hash,
                            chunk_count=existing.chunk_count,
                            doc_metadata=existing.doc_metadata,
                        )
                    )
                    await self._session.commit()
                    refreshed = await self._session.execute(
                        select(KnowledgeDocument).where(KnowledgeDocument.id == document_id)
                    )
                    return refreshed.scalar_one()
                return existing

        if document_id is not None:
            existing_row = await self._session.execute(
                select(KnowledgeDocument).where(KnowledgeDocument.id == document_id)
            )
            doc = existing_row.scalar_one_or_none()
            if doc is None:
                raise ValueError(f"KnowledgeDocument {document_id} not found (expected pre-created row)")
            doc.filename = resolved_filename
            doc.file_type = file_type
            doc.content_hash = content_hash
            if object_key:
                doc.object_key = object_key
            doc.status = "processing"
        else:
            doc = KnowledgeDocument(
                id=uuid.uuid4(),
                data_source_id=data_source_id,
                user_id=user_id,
                filename=resolved_filename,
                file_type=file_type,
                content_hash=content_hash,
                object_key=object_key,
                status="processing",
            )
            self._session.add(doc)
        await self._session.commit()
        await self._session.refresh(doc)
        doc_id = doc.id

        try:
            sections, parse_meta = await self._parse_file(file_path, file_type, resolved_filename)
            if not sections:
                scanned = int(parse_meta.get("pages_without_text") or 0) > 0
                await self._mark_failed(doc_id, (
                    "This PDF is scanned pages with no text layer, and they couldn't be read as images. "
                    "Connect an AI model that reads images (Settings › AI), or upload a PDF with selectable text."
                ) if scanned else "No text content found in document")
                doc.status = "failed"
                return doc

            chunks = self._chunk_sections(sections)
            if not chunks:
                await self._mark_failed(doc_id, "Chunking produced no chunks")
                doc.status = "failed"
                return doc

            # Personal data is removed before anything is embedded, stored or sent to a model.
            redacted: Dict[str, int] = {}
            if await self._redacts_personal_data(data_source_id):
                from src.shared.redaction import redact

                for chunk in chunks:
                    chunk.content, found = redact(chunk.content)
                    for kind, n in found.items():
                        redacted[kind] = redacted.get(kind, 0) + n

            stored = await self._embed_and_store(doc_id, data_source_id, chunks, user_id=user_id)
            chunks_with_embedding = stored - getattr(self, "_last_failed_embeddings", 0)

            word_count = sum(len(s.text.split()) for s in sections)
            # For PDF: total_pages = file page count; pages_with_text = count of pages with extractable text
            total_pages = parse_meta.get("total_pages")
            pages_with_text = parse_meta.get("pages_with_text")
            if total_pages is None:
                total_pages = max((s.page_number or 0) for s in sections) if sections else 0
            if pages_with_text is None:
                pages_with_text = len(sections)

            doc_metadata: Dict[str, Any] = {
                "word_count": word_count,
                "page_count": int(total_pages),
                "pages_with_text": int(pages_with_text),
                "section_count": len(sections),
                # RELIABILITY: a document used to be marked "ready" with a
                # normal chunk_count even when every embedding call failed
                # (commonly: no embedding API key configured, previously only
                # logged at debug level) -- nothing in the document's own
                # metadata distinguished it from a fully-searchable one,
                # visible only via a separate, easy-to-miss deployment-wide
                # health endpoint. Surfaced here so a document list/detail UI
                # can show it.
                "chunks_with_embedding": chunks_with_embedding,
                "chunks_total": stored,
                "has_embeddings": chunks_with_embedding > 0,
                "redacted": redacted,
                "ocr_pages": int(parse_meta.get("ocr_pages") or 0),
                "pages_without_text": int(parse_meta.get("pages_without_text") or 0),
            }
            # A long document gets its table of contents, so the agent can open whole sections and cite pages.
            from src.modules.knowledge.outline import build_outline, needs_outline

            if needs_outline(int(total_pages or 0), len(sections)):
                try:
                    doc_metadata["outline"] = build_outline(sections, int(total_pages or 0))
                except Exception as exc:  # noqa: BLE001 - search works without it
                    logger.warning("Outline not built for %s: %s", resolved_filename, exc)
            doc_metadata.setdefault("outline", None)  # a re-read that became short drops an earlier outline

            # Merged, not replaced: whatever set metadata at upload (a mirrored note's path, [[links]] and #tags)
            # stays; ingestion adds what it measured.
            earlier = (await self._session.execute(
                select(KnowledgeDocument.doc_metadata).where(KnowledgeDocument.id == doc_id))).scalar()
            if isinstance(earlier, dict):
                doc_metadata = {**earlier, **doc_metadata}
            await self._session.execute(
                update(KnowledgeDocument)
                .where(KnowledgeDocument.id == doc_id)
                .values(
                    status="ready",
                    chunk_count=stored,
                    doc_metadata=doc_metadata,
                )
            )
            await self._session.commit()
            doc.status = "ready"
            doc.chunk_count = stored
            logger.info("Ingested %s: %d chunks stored", resolved_filename, stored)
            _link_in_graph_later(str(doc_id))

        except Exception as exc:
            logger.exception("Ingestion failed for %s", resolved_filename)
            await self._mark_failed(doc_id, str(exc)[:500])
            doc.status = "failed"

        return doc

    async def _redacts_personal_data(self, data_source_id: str) -> bool:
        """On unless the library turned it off (libraries keep the setting; default is to redact)."""
        from sqlalchemy import text as sa_text
        from sqlalchemy.exc import ProgrammingError

        try:
            row = (await self._session.execute(sa_text(
                "SELECT settings->>'redact_personal_data' FROM knowledge_libraries "
                "WHERE data_source_id = :ds AND is_deleted IS NOT TRUE LIMIT 1"
            ), {"ds": str(data_source_id)})).first()
        except ProgrammingError:  # no libraries table (Community): default on
            await self._session.rollback()
            return True
        return not (row and row[0] == "false")

    # ── File Parsing ─────────────────────────────────────────────────────

    async def _parse_file(
        self, file_path: str, file_type: str, filename: str
    ) -> Tuple[List[RawSection], Dict[str, Any]]:
        """Route to type-specific parser. Returns (sections, parse_meta). parse_meta may include total_pages (PDF)."""
        parsers = {
            "pdf": self._parse_pdf,
            "docx": self._parse_docx,
            "md": self._parse_markdown,
            "txt": self._parse_text,
            "transcript": self._parse_transcript,
            "image": self._parse_image,
            "pptx": self._parse_pptx,
            "xlsx": self._parse_xlsx,
        }
        parser = parsers.get(file_type)
        if parser is None:
            raise ValueError(f"Unsupported file type: {file_type}")
        return await parser(file_path, filename)

    async def _parse_pdf(self, file_path: str, filename: str) -> Tuple[List[RawSection], Dict[str, Any]]:
        """
        Parse a PDF (src/shared/pdf.py). Processes all pages; no page limit by default.

        Only pages with extractable text (text layer) are added. Image-only or blank
        pages go to _ocr_pages below.
        """
        from src.shared import pdf

        loop = asyncio.get_event_loop()

        def _extract():
            sections: List[RawSection] = []
            total_pages = pdf.page_count(file_path)
            # Optional safety cap (0 = no limit)
            cap = _max_pages_per_document()
            max_pages = cap if cap > 0 else total_pages
            pages_to_process = min(total_pages, max_pages)

            texts = pdf.page_texts(file_path, pages_to_process)
            try:
                tables = pdf.page_tables(file_path, pages_to_process)
            except Exception as te:  # noqa: BLE001
                logger.debug("PDF table extraction failed for %s: %s", filename, te)
                tables = [[] for _ in texts]

            empty_pages: List[int] = []
            for page_num, text in enumerate(texts):
                if text.strip():
                    sections.append(
                        RawSection(
                            text=text.strip(),
                            page_number=page_num + 1,
                            source_filename=filename,
                        )
                    )
                else:
                    empty_pages.append(page_num)
                # Tables as Markdown, for RAG
                for ti, md in enumerate(tables[page_num]):
                    sections.append(
                        RawSection(
                            text=md,
                            page_number=page_num + 1,
                            source_filename=filename,
                            heading=f"Table {ti + 1}",
                            content_type="table",
                        )
                    )

            if total_pages > 0 and len(sections) < total_pages and max_pages >= total_pages:
                logger.info(
                    "PDF %s: %d total pages, %d pages had extractable text (image-only/blank pages skipped; OCR not used)",
                    filename, total_pages, len(sections),
                )
            if cap > 0 and total_pages > max_pages:
                logger.warning(
                    "PDF %s: capped at %d pages (total %d). Set KNOWLEDGE_MAX_PAGES_PER_DOCUMENT=0 for no limit.",
                    filename, max_pages, total_pages,
                )

            parse_meta: Dict[str, Any] = {
                "total_pages": total_pages,
                "pages_with_text": len(sections),  # count of pages that had extractable text
                "empty_pages": empty_pages,
            }
            return sections, parse_meta

        sections, meta = await loop.run_in_executor(None, _extract)
        # Scanned pages have no text layer: read them as images where a vision model is available.
        empty = meta.pop("empty_pages", [])
        if empty:
            read = await self._ocr_pages(file_path, empty[:_OCR_MAX_PAGES], filename)
            sections = sorted(sections + read, key=lambda sec: sec.page_number or 0)
            meta["ocr_pages"] = len(read)
            meta["pages_without_text"] = len(empty) - len(read)
        return sections, meta

    async def _ocr_pages(self, file_path: str, pages: List[int], filename: str) -> List[RawSection]:
        """Transcribe image-only PDF pages with the shared OCR (src/shared/ocr): the organization's own OCR
        server when configured, else CPU OCR, with unclear pages escalated to the vision model."""
        from src.shared import ocr

        images = await asyncio.get_event_loop().run_in_executor(None, ocr.page_pngs, file_path, pages)
        out: List[RawSection] = []
        for page_num, png in images:
            try:
                page = await ocr.read_image(png)
            except Exception as exc:  # noqa: BLE001 - one unreadable page doesn't stop the document
                logger.info("OCR failed on %s page %d: %s", filename, page_num + 1, exc)
                continue
            if page and page.text.strip():
                self.ocr_confidence[page_num + 1] = page.confidence
                out.append(RawSection(text=page.text, page_number=page_num + 1, source_filename=filename, content_type="ocr"))
        return out

    async def _parse_image(self, file_path: str, filename: str) -> Tuple[List[RawSection], Dict[str, Any]]:
        """A photo or scan (receipt, whiteboard, screenshot): its text via OCR, as one page."""
        from src.shared import ocr

        with open(file_path, "rb") as f:
            raw = f.read()
        png = await asyncio.get_event_loop().run_in_executor(None, ocr.to_png, raw)
        page = await ocr.read_image(png)
        if not page or not page.text.strip():
            return [], {"total_pages": 1, "ocr_pages": 0}
        self.ocr_confidence[1] = page.confidence
        return ([RawSection(text=page.text, page_number=1, source_filename=filename, content_type="ocr")],
                {"total_pages": 1, "ocr_pages": 1, "ocr_engine": page.engine, "ocr_confidence": page.confidence})

    async def _parse_pptx(self, file_path: str, filename: str) -> Tuple[List[RawSection], Dict[str, Any]]:
        """A PowerPoint deck: each slide's text and notes, one section per slide (no extra packages)."""
        from src.shared.office_text import pptx_slides

        slides = await asyncio.get_event_loop().run_in_executor(None, pptx_slides, file_path)
        sections = [RawSection(text=text, page_number=n, source_filename=filename, content_type="slide")
                    for n, text in slides if text.strip()]
        return sections, {"total_pages": len(slides)}

    async def _parse_xlsx(self, file_path: str, filename: str) -> Tuple[List[RawSection], Dict[str, Any]]:
        """A workbook read as a document (a price list, a policy table): each sheet as a Markdown table."""
        from src.shared.office_text import xlsx_sheets

        sheets = await asyncio.get_event_loop().run_in_executor(None, xlsx_sheets, file_path)
        sections = [RawSection(text=f"## {name}\n\n{table}", page_number=n, source_filename=filename, content_type="table")
                    for n, (name, table) in enumerate(sheets, start=1) if table.strip()]
        return sections, {"total_pages": len(sheets)}

    async def _parse_docx(self, file_path: str, filename: str) -> Tuple[List[RawSection], Dict[str, Any]]:
        """Parse DOCX using python-docx. Paragraphs and tables are emitted in document order."""
        try:
            from docx import Document
            from docx.oxml.table import CT_Tbl
            from docx.oxml.text.paragraph import CT_P
            from docx.table import Table
            from docx.text.paragraph import Paragraph
        except ImportError as e:
            raise ImportError("python-docx is required for DOCX parsing: pip install python-docx") from e

        loop = asyncio.get_event_loop()

        def _iter_blocks(document: Any) -> List[Tuple[str, Any]]:
            """Yield ('paragraph', p) or ('table', t) in document body order."""
            out: List[Tuple[str, Any]] = []
            body = document.element.body
            for child in body.iterchildren():
                if isinstance(child, CT_P):
                    out.append(("paragraph", Paragraph(child, document)))
                elif isinstance(child, CT_Tbl):
                    out.append(("table", Table(child, document)))
            return out

        def _cell_text(cell: Any) -> str:
            t = (getattr(cell, "text", None) or "").replace("|", " ").replace("\n", " ").strip()
            return t

        def _table_to_markdown(table: Any) -> str:
            rows_list: List[str] = []
            for row in table.rows:
                cells = [_cell_text(cell) for cell in row.cells]
                rows_list.append("| " + " | ".join(cells) + " |")
            if not rows_list:
                return ""
            ncols = max(1, len(rows_list[0].split("|")) - 2)
            rows_list.insert(1, "|" + " --- |" * ncols)
            return "\n".join(rows_list)

        def _extract():
            doc = Document(file_path)
            sections: List[RawSection] = []
            current_heading: Optional[str] = None
            buffer: List[str] = []
            table_idx = 0

            for block_type, block in _iter_blocks(doc):
                if block_type == "paragraph":
                    para = block
                    text = (getattr(para, "text", None) or "").strip()
                    if not text:
                        continue
                    if getattr(para, "style", None) and getattr(para.style, "name", None) and str(para.style.name).startswith("Heading"):
                        if buffer:
                            sections.append(
                                RawSection(
                                    text="\n".join(buffer),
                                    heading=current_heading,
                                    source_filename=filename,
                                )
                            )
                            buffer = []
                        current_heading = text
                    else:
                        buffer.append(text)
                else:
                    # Table: flush paragraph buffer then emit table
                    if buffer:
                        sections.append(
                            RawSection(
                                text="\n".join(buffer),
                                heading=current_heading,
                                source_filename=filename,
                            )
                        )
                        buffer = []
                    table_idx += 1
                    table_md = _table_to_markdown(block)
                    if table_md:
                        sections.append(
                            RawSection(
                                text=table_md,
                                source_filename=filename,
                                heading=f"Table {table_idx}",
                                content_type="table",
                            )
                        )

            if buffer:
                sections.append(
                    RawSection(
                        text="\n".join(buffer),
                        heading=current_heading,
                        source_filename=filename,
                    )
                )

            return sections, {}

        return await loop.run_in_executor(None, _extract)

    async def _parse_transcript(self, file_path: str, filename: str) -> Tuple[List[RawSection], Dict[str, Any]]:
        """WebVTT / SRT transcripts (interviews, focus groups): every line keeps its timestamp and
        speaker ("[00:12:31] Participant 3: …"), so an answer quoting it cites where it was said.
        Lines are grouped into sections of about three minutes, headed with their time range."""
        with open(file_path, "r", encoding="utf-8-sig", errors="replace") as f:
            cues = parse_transcript(f.read())
        sections: List[RawSection] = []
        block: List[Tuple[float, str]] = []

        def flush() -> None:
            if block:
                heading = f"Transcript {_clock(block[0][0])}–{_clock(block[-1][0])}"
                sections.append(RawSection(text="\n".join(line for _, line in block), heading=heading,
                                           source_filename=filename))
                block.clear()

        for start, speaker, text in cues:
            if block and start - block[0][0] >= TRANSCRIPT_SECTION_SECONDS:
                flush()
            block.append((start, f"[{_clock(start)}] {speaker + ': ' if speaker else ''}{text}"))
        flush()
        return sections, {"cues": len(cues), "duration": _clock(cues[-1][0]) if cues else None}

    async def _parse_markdown(self, file_path: str, filename: str) -> Tuple[List[RawSection], Dict[str, Any]]:
        """Parse Markdown by splitting on headings."""
        loop = asyncio.get_event_loop()

        def _extract():
            with open(file_path, "r", encoding="utf-8", errors="replace") as f:
                content = f.read()

            sections: List[RawSection] = []
            # Split on markdown headings (# ... ##... etc.)
            parts = re.split(r"(?m)^(#{1,6}\s+.+)$", content)

            current_heading: Optional[str] = None
            buffer: List[str] = []

            def _looks_like_table(text: str) -> bool:
                lines = [ln.strip() for ln in text.split("\n") if ln.strip()]
                if len(lines) < 2:
                    return False
                has_pipe = all("|" in ln for ln in lines)
                has_sep = any(re.match(r"^[\s\|:\-]+$", ln) for ln in lines)
                return bool(has_pipe and (has_sep or len(lines) >= 2))

            for part in parts:
                part = part.strip()
                if not part:
                    continue
                if re.match(r"^#{1,6}\s+", part):
                    if buffer:
                        buf_text = "\n".join(buffer)
                        sections.append(
                            RawSection(
                                text=buf_text,
                                heading=current_heading,
                                source_filename=filename,
                                content_type="table" if _looks_like_table(buf_text) else None,
                            )
                        )
                        buffer = []
                    current_heading = re.sub(r"^#+\s*", "", part).strip()
                else:
                    buffer.append(part)

            if buffer:
                buf_text = "\n".join(buffer)
                sections.append(
                    RawSection(
                        text=buf_text,
                        heading=current_heading,
                        source_filename=filename,
                        content_type="table" if _looks_like_table(buf_text) else None,
                    )
                )
            return sections, {}

        return await loop.run_in_executor(None, _extract)

    async def _parse_text(self, file_path: str, filename: str) -> Tuple[List[RawSection], Dict[str, Any]]:
        """Parse plain text, splitting on double-newlines as paragraph boundaries."""
        loop = asyncio.get_event_loop()

        def _extract():
            with open(file_path, "r", encoding="utf-8", errors="replace") as f:
                content = f.read()

            paragraphs = re.split(r"\n{2,}", content)
            sections: List[RawSection] = []
            for para in paragraphs:
                text = para.strip()
                if text:
                    sections.append(
                        RawSection(text=text, source_filename=filename)
                    )
            return sections, {}

        return await loop.run_in_executor(None, _extract)

    # ── Chunking ─────────────────────────────────────────────────────────

    def _chunk_sections(self, sections: List[RawSection]) -> List[ChunkData]:
        """
        Split sections into token-bounded chunks with overlap.
        Respects paragraph boundaries where possible.
        """
        chunks: List[ChunkData] = []
        idx = 0

        for section in sections:
            paragraphs = section.text.split("\n")
            buffer: List[str] = []
            buffer_tokens = 0

            for para in paragraphs:
                para = para.strip()
                if not para:
                    continue
                para_tokens = self._estimate_tokens(para)

                # If single paragraph exceeds max, hard-split it
                if para_tokens > CHUNK_MAX_TOKENS:
                    if buffer:
                        chunks.append(self._make_chunk(buffer, buffer_tokens, idx, section))
                        idx += 1
                        buffer, buffer_tokens = self._overlap_tail(buffer)

                    for sub in self._hard_split(para, CHUNK_TARGET_TOKENS):
                        chunks.append(self._make_chunk([sub], self._estimate_tokens(sub), idx, section))
                        idx += 1
                    continue

                # Would adding this paragraph exceed target?
                if buffer_tokens + para_tokens > CHUNK_TARGET_TOKENS and buffer:
                    chunks.append(self._make_chunk(buffer, buffer_tokens, idx, section))
                    idx += 1
                    buffer, buffer_tokens = self._overlap_tail(buffer)

                buffer.append(para)
                buffer_tokens += para_tokens

            if buffer:
                chunks.append(self._make_chunk(buffer, buffer_tokens, idx, section))
                idx += 1

        # Re-index sequentially
        for i, chunk in enumerate(chunks):
            chunk.chunk_index = i

        return chunks

    def _make_chunk(
        self,
        paragraphs: List[str],
        token_count: int,
        idx: int,
        section: RawSection,
    ) -> ChunkData:
        meta: Dict[str, Any] = {}
        if section.page_number:
            meta["page_number"] = section.page_number
        if section.heading:
            meta["section_title"] = section.heading
        if section.content_type:
            meta["content_type"] = section.content_type
        if section.source_filename:
            meta["source_filename"] = section.source_filename

        return ChunkData(
            content="\n".join(paragraphs),
            token_count=token_count,
            chunk_index=idx,
            metadata=meta,
        )

    def _overlap_tail(self, buffer: List[str]):
        """Return the last ~CHUNK_OVERLAP_TOKENS worth of paragraphs from buffer."""
        tail: List[str] = []
        tail_tokens = 0
        for para in reversed(buffer):
            t = self._estimate_tokens(para)
            if tail_tokens + t > CHUNK_OVERLAP_TOKENS:
                break
            tail.insert(0, para)
            tail_tokens += t
        return tail, tail_tokens

    def _hard_split(self, text: str, target_tokens: int) -> List[str]:
        """Hard-split long text into ~target_tokens chunks by sentences or char boundary."""
        sentences = re.split(r"(?<=[.!?])\s+", text)
        parts: List[str] = []
        buf: List[str] = []
        buf_t = 0

        for sent in sentences:
            st = self._estimate_tokens(sent)
            if buf_t + st > target_tokens and buf:
                parts.append(" ".join(buf))
                buf = []
                buf_t = 0
            buf.append(sent)
            buf_t += st

        if buf:
            parts.append(" ".join(buf))
        return parts

    @staticmethod
    def _estimate_tokens(text: str) -> int:
        # QUALITY: a chars/4 heuristic is weakest exactly where this module
        # explicitly supports multilingual content (Khmer/Thai/CJK have a
        # very different char-to-token ratio than English), risking mis-sized
        # chunks and prompt-budget overruns for those languages specifically.
        # tiktoken is already a hard dependency (used elsewhere for LLM
        # calls); cl100k_base is a reasonable universal approximation for
        # chunk-sizing purposes even against non-OpenAI models.
        encoding = _get_tiktoken_encoding()
        if encoding is not None:
            try:
                return max(1, len(encoding.encode(text)))
            except Exception:
                pass
        return max(1, len(text) // APPROX_CHARS_PER_TOKEN)

    # ── Embedding & Storage ──────────────────────────────────────────────

    async def _embed_and_store(
        self, doc_id: uuid.UUID, data_source_id: str, chunks: List[ChunkData],
        user_id: Optional[str] = None,
    ) -> int:
        """Generate embeddings in batches and persist chunks to DB.

        user_id: resolved to the uploader's organization so an org BYOK
        embedding key (see ee/modules/ai/services/user_byok_embedding.py) is
        used for this document's chunks when the org has one configured --
        otherwise falls back to the platform-wide EMBEDDING_PROVIDER config,
        same as before. Resolved once per document (not per chunk/batch) so
        every chunk of the same document lands in the same vector space.
        """
        stored = 0
        failed_embeddings = 0
        pgvector_ok = await self._pgvector_available_check()
        organization_id = await self._resolve_organization_id(user_id)

        for batch_start in range(0, len(chunks), EMBEDDING_BATCH_SIZE):
            batch = chunks[batch_start : batch_start + EMBEDDING_BATCH_SIZE]
            embedding_service = get_embedding_service()
            embeddings = await asyncio.gather(
                *(embedding_service.embed_text(c.content, organization_id=organization_id) for c in batch),
                return_exceptions=True,
            )
            embedding_model_id = await embedding_service.current_model_id_async(organization_id)

            # (chunk_id, embedding) pairs needing the pgvector column set via
            # raw SQL below -- the ORM model has no typed column for it (see
            # the comment on the UPDATE below for why).
            pgvector_writes: List[Tuple[uuid.UUID, List[float]]] = []

            for chunk, emb_result in zip(batch, embeddings):
                embedding = None
                if isinstance(emb_result, list):
                    embedding = emb_result
                elif isinstance(emb_result, Exception):
                    logger.warning("Embedding failed for chunk %d: %s", chunk.chunk_index, emb_result)
                    failed_embeddings += 1
                else:
                    # get_embedding returns None on failure; chunk stored without embedding (keyword-only retrieval)
                    failed_embeddings += 1

                chunk_id = uuid.uuid4()
                row = DocumentChunk(
                    id=chunk_id,
                    document_id=doc_id,
                    data_source_id=data_source_id,
                    chunk_index=chunk.chunk_index,
                    content=chunk.content,
                    token_count=chunk.token_count,
                    embedding=embedding,
                    embedding_model=embedding_model_id if embedding is not None else None,
                    embedding_dims=len(embedding) if embedding is not None else None,
                    chunk_metadata=chunk.metadata or None,
                )
                self._session.add(row)
                stored += 1
                # embedding_vector is a fixed-dimension pgvector column (see
                # migration 2026_05_23_pgvector_embeddings); only write when
                # the embedding actually matches that dimension, matching the
                # same guard the migration's own backfill UPDATE uses.
                if pgvector_ok and embedding and len(embedding) == PGVECTOR_EMBEDDING_DIMENSIONS:
                    pgvector_writes.append((chunk_id, embedding))

            await self._session.commit()

            if pgvector_writes:
                # RELIABILITY: this column used to only ever be populated by a
                # one-time migration-time backfill -- every chunk ingested
                # since then had embedding_vector permanently NULL, silently
                # collapsing retrieval to a full linear Python scan over
                # every chunk's JSONB embedding (see
                # RAGRetrievalService._retrieve_pgvector's NULL filter and
                # its JSONB fallback). No ORM column type is declared for
                # this on purpose: `pgvector` isn't an installed Python
                # dependency in this image, and the column itself is optional
                # (the migration skips it entirely when the Postgres `vector`
                # extension isn't available) -- raw SQL with the same
                # `::vector` cast the migration's own backfill uses avoids
                # both problems.
                from sqlalchemy import text as _sa_text

                try:
                    for chunk_id, embedding in pgvector_writes:
                        vec_literal = "[" + ",".join(str(float(v)) for v in embedding) + "]"
                        await self._session.execute(
                            _sa_text(
                                "UPDATE document_chunks SET embedding_vector = CAST(:vec AS vector) WHERE id = :id"
                            ),
                            {"vec": vec_literal, "id": chunk_id},
                        )
                    await self._session.commit()
                except Exception as exc:
                    # `:vec::vector` (the Postgres `::` cast shorthand right
                    # after a SQLAlchemy text() bind param) silently breaks
                    # its parameter parsing -- a known gotcha, not specific to
                    # this query. It threw PostgresSyntaxError on every write,
                    # meaning embedding_vector has been going permanently
                    # unpopulated (falling back to the JSONB linear-scan path
                    # this comment already warns about) since whenever this
                    # code started using the :: shorthand. CAST(:vec AS
                    # vector) is the fix; verified directly against this DB.
                    logger.warning("Failed to write embedding_vector for a batch, JSONB embedding still stored: %s", exc)
                    await self._session.rollback()

        if failed_embeddings:
            logger.warning(
                "%d/%d chunks stored without an embedding for document %s (keyword-only retrieval for those)",
                failed_embeddings, stored, doc_id,
            )
        self._last_failed_embeddings = failed_embeddings

        return stored

    # ── Helpers ──────────────────────────────────────────────────────────

    async def _mark_failed(self, doc_id: uuid.UUID, error_msg: str) -> None:
        try:
            await self._session.execute(
                update(KnowledgeDocument)
                .where(KnowledgeDocument.id == doc_id)
                .values(status="failed", error_message=error_msg[:500])
            )
            await self._session.commit()
        except Exception:
            logger.exception("Failed to mark document %s as failed", doc_id)

    @staticmethod
    def _hash_file(file_path: str) -> Optional[str]:
        """SHA-256 of the raw file bytes, streamed so a large PDF doesn't
        require loading the whole file into memory at once. Returns None
        (dedup silently skipped, ingestion proceeds normally) on any read
        failure -- this is a cost-saving optimization, never something
        ingestion should fail over."""
        try:
            h = hashlib.sha256()
            with open(file_path, "rb") as f:
                for block in iter(lambda: f.read(1024 * 1024), b""):
                    h.update(block)
            return h.hexdigest()
        except Exception as e:
            logger.debug("Content hash failed for %s (non-fatal): %s", file_path, e)
            return None

    @staticmethod
    def _detect_file_type(filename: str) -> str:
        ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
        mapping = {
            "pdf": "pdf",
            "docx": "docx",
            "doc": "docx",
            "md": "md",
            "markdown": "md",
            "txt": "txt",
            "text": "txt",
            "vtt": "transcript",
            "srt": "transcript",
            "png": "image",
            "jpg": "image",
            "jpeg": "image",
            "webp": "image",
            "tif": "image",
            "tiff": "image",
            "bmp": "image",
            "pptx": "pptx",
            "xlsx": "xlsx",
        }
        return mapping.get(ext, "txt")
