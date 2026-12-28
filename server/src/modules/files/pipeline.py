"""What happens to a file after upload, in the background (job ``process_workspace_file``):

1. The original is already in object storage. Its **structure** picks tables vs. documents
   (triage.structure); a person's own choice ("use as data" / "use as a document") wins.
2. **Data** becomes a dataset through the same loader as Data › Upload (typed columns, Parquet).
3. **Documents** are read (text layer, OCR for scans and pictures — CPU first, see src/shared/ocr)
   and a model names what they are from page 1. Every document joins the project's **Files**
   knowledge library so Ask AI can search and cite it — except sensitive kinds (payslips, IDs,
   bank statements), which stay out of search.
4. **Forms** (invoices, receipts…) with a template in the project are read field by field
   (job ``run_file_extraction``); without one, the file says which starter fits.
"""

from __future__ import annotations

import hashlib
import logging
import os
import tempfile
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

from sqlalchemy import select

from src.db.session import async_session
from src.shared.llm_principal import set_llm_principal
from src.modules.files import extract, triage
from src.modules.files.models import ExtractionTemplate, FileExtraction, WorkspaceFile
from src.modules.files.starters import STARTERS

logger = logging.getLogger(__name__)

LIBRARY_NAME = "Files"
SENSITIVE_TYPES = {v["doc_type"] for v in STARTERS.values() if v.get("sensitive") == "yes"}
KNOWLEDGE_EXTS = {"pdf", "docx", "pptx", "md", "markdown", "txt", "vtt", "srt", "xlsx"} | triage.IMAGE_EXTS


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _s(v: Any) -> Optional[str]:
    return str(v) if v else None


def stored_in(f: WorkspaceFile) -> Optional[str]:
    """The project the original was stored under: a file moved to another place keeps its stored bytes where they
    were (``detail.stored_project_id``), so reading them never depends on where the file is filed now."""
    detail = f.detail or {}
    return _s(detail["stored_project_id"]) if "stored_project_id" in detail else _s(f.project_id)


@asynccontextmanager
async def local_copy(f: WorkspaceFile) -> AsyncIterator[str]:
    """The stored original as a short-lived local file (parsers need a path)."""
    from src.modules.data.services.upload_datasource_storage_service import UploadDatasourceStorageService

    content = await UploadDatasourceStorageService().get_file(f.storage_key, stored_in(f))
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=f".{f.ext or 'bin'}")
    try:
        tmp.write(content)
        tmp.close()
        yield tmp.name
    finally:
        try:
            os.unlink(tmp.name)
        except OSError:
            pass


async def _update(file_id: uuid.UUID, **values: Any) -> None:
    async with async_session() as db:
        f = await db.get(WorkspaceFile, file_id)
        if not f:
            return
        for k, v in values.items():
            if k in ("detail", "links"):
                v = {**(getattr(f, k) or {}), **v}
            setattr(f, k, v)
        await db.commit()


async def save_upload(content: bytes, name: str, mime: Optional[str], *, user_id: str, organization_id: Optional[str],
                      project_id: Optional[str], folder_id: Optional[str] = None, kind: Optional[str] = None,
                      may_load_data: bool = True) -> Tuple[WorkspaceFile, bool]:
    """Keep one uploaded file (or find the same bytes already kept in the project) and start its triage.
    Returns (file, already_there). Used by Drive uploads and by files given to chat or the Agent."""
    import mimetypes

    from src.modules.data.services.upload_datasource_storage_service import UploadDatasourceStorageService
    from src.shared.jobs.client import enqueue_job

    def u(v: Optional[str]) -> Optional[uuid.UUID]:
        return uuid.UUID(str(v)) if v else None

    digest = sha256(content)
    async with async_session() as db:
        same = (await db.execute(select(WorkspaceFile).where(
            WorkspaceFile.sha256 == digest, WorkspaceFile.is_deleted.is_not(True),
            WorkspaceFile.organization_id.is_not_distinct_from(u(organization_id)),
            WorkspaceFile.project_id.is_not_distinct_from(u(project_id))).limit(1))).scalars().first()
    if same:
        return same, True
    from src.modules.files import quota

    async with async_session() as db:  # every way in counts: Drive, desktop, chat, inbox mail, the Agent
        await quota.ensure_room(db, organization_id, len(content))
    fid = uuid.uuid4()
    name = (name or "file").replace("/", "_").replace("\\", "_")[:255]
    mime = mime or mimetypes.guess_type(name)[0] or "application/octet-stream"
    key = await UploadDatasourceStorageService().store_file(content, project_id, name, mime, f"files-{fid}",
                                                            organization_id=organization_id, user_id=user_id)
    async with async_session() as db:
        f = WorkspaceFile(id=fid, name=name, ext=triage.ext_of(name), mime=mime, size=len(content), sha256=digest,
                          storage_key=key, user_id=u(user_id), organization_id=u(organization_id), project_id=u(project_id),
                          folder_id=u(folder_id), kind=kind or None, kind_chosen_by="person" if kind else None,
                          status="queued", detail={} if may_load_data else {"no_dataset": True})
        db.add(f)
        await db.commit()
        await db.refresh(f)
    await enqueue_job("process_workspace_file", file_id=str(fid))
    return f, False


# ── lanes ─────────────────────────────────────────────────────────────────

async def _to_data(f: WorkspaceFile, path: str) -> Dict[str, Any]:
    if f.ext not in triage.DATASET_EXTS:
        raise ValueError(f"{f.ext.upper()} files can't be loaded as a dataset yet")
    from src.modules.data.services.data_connectivity_service import DataConnectivityService

    base = f.name.rsplit(".", 1)[0].replace("_", " ").strip() or "Uploaded file"
    result = await DataConnectivityService().upload_file_from_path(
        tmp_file_path=path, filename=f.name, file_size=os.path.getsize(path),
        options={"name": base, "user_id": str(f.user_id), "project_id": _s(f.project_id),
                 "organization_id": _s(f.organization_id), "include_data": False},
    )
    if not result.get("success"):
        raise ValueError(str(result.get("error") or "The file couldn't be loaded as a table")[:300])
    return {"data_source_id": str(result.get("data_source_id") or (result.get("data_source") or {}).get("id"))}


async def _files_library(f: WorkspaceFile) -> str:
    """The project's "Files" knowledge library (made on first use)."""
    from sqlalchemy import text

    async with async_session() as db:
        row = (await db.execute(text(
            "SELECT id FROM data_sources WHERE type = 'knowledge_base' AND name = :name AND is_active IS NOT FALSE "
            "AND project_id IS NOT DISTINCT FROM :project ORDER BY created_at LIMIT 1"
        ), {"name": LIBRARY_NAME, "project": _s(f.project_id)})).first()
    if row:
        return str(row[0])
    from src.modules.knowledge import router as kb

    ds_id = await kb._create_kb_data_source(
        LIBRARY_NAME, str(f.user_id), "Documents uploaded to Drive, searchable by Ask AI.",
        project_id=_s(f.project_id), organization_id=_s(f.organization_id),
    )
    from src.core.edition import is_ee_enabled

    if is_ee_enabled():
        try:
            import importlib

            lib = importlib.import_module("src.enterprise.modules.knowledge.library_service")
            await lib.KnowledgeLibraryService.ensure_library_for_data_source(ds_id, str(f.user_id))
        except Exception:
            logger.warning("Files library wrapper skipped for %s", ds_id, exc_info=True)
    return ds_id


async def drop_from_search(db, f: WorkspaceFile) -> None:
    """Remove the knowledge document (and its chunks) a file became; the caller commits."""
    from sqlalchemy import delete as sql_delete

    from src.modules.knowledge.models import DocumentChunk, KnowledgeDocument

    links = dict(f.links or {})
    doc_id = links.pop("knowledge_document_id", None)
    if not doc_id:
        return
    try:
        doc_uuid = uuid.UUID(str(doc_id))
    except ValueError:
        return
    await db.execute(sql_delete(DocumentChunk).where(DocumentChunk.document_id == doc_uuid))
    await db.execute(sql_delete(KnowledgeDocument).where(KnowledgeDocument.id == doc_uuid))
    links.pop("knowledge_source_id", None)
    f.links = links


async def _to_knowledge(f: WorkspaceFile) -> Dict[str, Any]:
    from src.modules.knowledge import router as kb
    from src.shared.jobs.client import enqueue_job

    ds_id = await _files_library(f)
    async with async_session() as db:
        doc = await kb._create_pending_document(db, ds_id, str(f.user_id), f.name, f.storage_key)
    await enqueue_job("ingest_knowledge_document", document_id=str(doc.id), object_key=f.storage_key,
                      data_source_id=ds_id, user_id=str(f.user_id), filename=f.name, project_id=_s(f.project_id))
    return {"knowledge_source_id": ds_id, "knowledge_document_id": str(doc.id)}


async def read_text(path: str, f: WorkspaceFile, first_page_only: bool = False) -> Tuple[str, Dict[int, float], Dict[str, Any]]:
    """The document's text with page markers, the OCR confidence per page, and parse details
    (``complete``: the whole document was read, so the text can be kept and not read again)."""
    from src.modules.knowledge.services.document_ingestion_service import DocumentIngestionService
    from src.shared import pdf

    kind = DocumentIngestionService._detect_file_type(f.name)
    if first_page_only and kind == "pdf" and pdf.page_count(path) > 1:
        texts = pdf.page_texts(path, 1)
        if texts and len(texts[0].strip()) >= 40:
            return texts[0], {}, {"total_pages": pdf.page_count(path), "complete": False}
    async with async_session() as db:
        svc = DocumentIngestionService(db)
        sections, meta = await svc._parse_file(path, kind, f.name)
        conf = dict(svc.ocr_confidence)
    pairs = [(s.page_number, s.text) for s in sections if s.text and s.text.strip()]
    meta = dict(meta or {})
    meta["complete"] = True
    if first_page_only and pairs:
        first = pairs[0][0]
        cut = [p for p in pairs if p[0] == first] or pairs[:1]
        meta["complete"] = len(cut) == len(pairs)
        pairs = cut
    return extract.page_text(pairs), conf, meta


async def template_for(f: WorkspaceFile, doc_type: Optional[str]) -> Optional[ExtractionTemplate]:
    if not doc_type:
        return None
    async with async_session() as db:
        return (await db.execute(select(ExtractionTemplate).where(
            ExtractionTemplate.doc_type == doc_type, ExtractionTemplate.is_deleted.is_not(True),
            ExtractionTemplate.organization_id.is_not_distinct_from(f.organization_id),
            ExtractionTemplate.project_id.is_not_distinct_from(f.project_id),
        ).order_by(ExtractionTemplate.created_at).limit(1))).scalars().first()


# ── the job ───────────────────────────────────────────────────────────────

async def process(file_id: str) -> Dict[str, Any]:
    fid = uuid.UUID(str(file_id))
    async with async_session() as db:
        f = await db.get(WorkspaceFile, fid)
    if not f or f.is_deleted:
        return {"success": False, "error": "file not found"}
    set_llm_principal(str(f.user_id) if f.user_id else None, str(f.organization_id) if f.organization_id else None)
    await _update(fid, status="processing", error=None)
    try:
        async with local_copy(f) as path:
            kind, detail = (f.kind, {"reason": "chosen by you"}) if f.kind_chosen_by == "person" and f.kind else triage.structure(path, f.name)
            links: Dict[str, Any] = {}
            doc_type = f.doc_type
            if kind == "data" and (f.detail or {}).get("no_dataset"):
                detail["reason"] = "a table; loading it as a dataset needs the data upload permission"
            elif kind == "data":
                links.update(await _to_data(f, path))
            elif kind in ("document", "form"):
                if f.kind_chosen_by != "person" or not doc_type:
                    text, conf, meta = await read_text(path, f, first_page_only=True)
                    detail["pages"] = meta.get("total_pages")
                    if meta.get("complete") and text.strip():
                        await _update(fid, text=text[:400_000],
                                      detail={"page_confidence": {str(k): v for k, v in conf.items()}})
                    if meta.get("ocr_engine"):
                        detail["ocr"] = {"engine": meta.get("ocr_engine"), "confidence": meta.get("ocr_confidence")}
                    if not text.strip():
                        detail["reason"] = "no readable text, even with OCR"
                    seen = await triage.classify(text)
                    if seen:
                        doc_type = seen["doc_type"]
                        detail.update({k: seen[k] for k in ("title", "language", "summary") if seen.get(k)})
                        if f.kind_chosen_by != "person":
                            kind = "form" if seen["lane"] == "form" else "document"
                if doc_type not in SENSITIVE_TYPES and f.ext in KNOWLEDGE_EXTS:
                    links.update(await _to_knowledge(f))
                elif doc_type in SENSITIVE_TYPES:
                    detail["kept_out_of_search"] = True
            status = "ready"
            template = await template_for(f, doc_type) if kind == "form" else None
            if kind == "form" and not template:
                detail["suggest_starter"] = next((k for k, v in STARTERS.items() if v["doc_type"] == doc_type), None)
            await _update(fid, kind=kind, doc_type=doc_type, detail=detail, links=links, status=status,
                          template_id=template.id if template else None)
        if template and not await _has_reading(fid):
            await start_extraction(f, template)
        return {"success": True, "kind": kind, "doc_type": doc_type}
    except Exception as exc:
        logger.exception("process_workspace_file failed for %s", file_id)
        await _update(fid, status="failed", error=str(exc)[:480])
        return {"success": False, "error": str(exc)[:200]}


async def start_extraction(f: WorkspaceFile, template: ExtractionTemplate) -> str:
    """A reading of the file with this template version; one already waiting or running is reused."""
    from src.shared.jobs.client import enqueue_job

    async with async_session() as db:
        same = (await db.execute(select(FileExtraction).where(
            FileExtraction.file_id == f.id, FileExtraction.template_id == template.id,
            FileExtraction.template_version == template.version,
            FileExtraction.status.in_(("queued", "running"))).limit(1))).scalars().first()
        if same:
            return str(same.id)
        ex = FileExtraction(file_id=f.id, template_id=template.id, template_version=template.version, status="queued",
                            user_id=f.user_id, organization_id=f.organization_id, project_id=f.project_id)
        db.add(ex)
        await db.commit()
        await db.refresh(ex)
    await _update(f.id, links={"extraction_id": str(ex.id)}, template_id=template.id)
    await enqueue_job("run_file_extraction", extraction_id=str(ex.id))
    return str(ex.id)


def _score(out: Dict[str, Any]) -> tuple:
    """Better reading first: fewer failed checks, fewer missing required fields, higher confidence."""
    failed = sum(1 for c in out.get("checks") or [] if c.get("ok") is False)
    return (-failed, -len(out.get("missing") or []), out.get("confidence") or 0)


async def _second_look(f: WorkspaceFile, template: Dict[str, Any], first: Dict[str, Any]) -> Optional[Tuple[Dict[str, Any], str]]:
    """Read the scanned pages again with the stronger reader and extract again; keep the better reading.
    CPU OCR does most pages well and fast; only readings it left unsure pay for the stronger model."""
    from src.shared import ocr

    try:
        async with local_copy(f) as path:
            if f.ext == "pdf":
                pages = sorted(int(k) for k in ((f.detail or {}).get("page_confidence") or {}))[:ocr.MAX_OCR_PAGES]
                images = [(n, png) for n, png in ocr.page_pngs(path, [p - 1 for p in pages])]
            else:
                with open(path, "rb") as fh:
                    images = [(0, ocr.to_png(fh.read()))]
        pairs = []
        for n, png in images:
            page = await ocr.read_with_vision(png)
            if page and page.text.strip():
                pairs.append((n + 1, page.text))
        if not pairs:
            return None
        text = extract.page_text(pairs)
        second = await extract.read(template, text, None)
    except Exception as exc:  # noqa: BLE001 - the first reading still stands
        logger.info("Second look failed for %s: %s", f.id, exc)
        return None
    if _score(second) > _score(first):
        await _update(f.id, text=text[:400_000], detail={"ocr": {"engine": "vision", "second_look": True}})
        return second, text
    return None


async def _has_reading(file_id: uuid.UUID) -> bool:
    async with async_session() as db:
        return (await db.execute(select(FileExtraction.id).where(FileExtraction.file_id == file_id).limit(1))).first() is not None


def template_dict(t: ExtractionTemplate) -> Dict[str, Any]:
    return {"id": str(t.id), "name": t.name, "doc_type": t.doc_type, "description": t.description,
            "instructions": t.instructions or "", "fields": t.fields or [], "line_items": t.line_items or {},
            "checks": t.checks or [], "review_below": t.review_below, "sensitive": t.sensitive == "yes",
            "starter": t.starter, "destination": t.destination or {}, "version": t.version,
            "project_id": _s(t.project_id), "updated_at": t.updated_at.isoformat() if t.updated_at else None}


async def run_extraction(extraction_id: str) -> Dict[str, Any]:
    eid = uuid.UUID(str(extraction_id))
    async with async_session() as db:
        ex = await db.get(FileExtraction, eid)
        if not ex:
            return {"success": False, "error": "not found"}
        f = await db.get(WorkspaceFile, ex.file_id)
        t = await db.get(ExtractionTemplate, ex.template_id)
        set_llm_principal(str(f.user_id) if f.user_id else None, str(f.organization_id) if f.organization_id else None)
        ex.status = "running"
        await db.commit()
    try:
        if f.text:
            text, meta = f.text, {"total_pages": (f.detail or {}).get("pages")}
            page_conf = {int(k): float(v) for k, v in ((f.detail or {}).get("page_confidence") or {}).items()}
        else:
            async with local_copy(f) as path:
                text, page_conf, meta = await read_text(path, f)
            if text.strip():
                await _update(f.id, text=text[:400_000],
                              detail={"page_confidence": {str(k): v for k, v in page_conf.items()}})
        if not text.strip():
            raise ValueError("No readable text in this file, even with OCR. Try a sharper scan or photo.")
        out = await extract.read(template_dict(t), text, page_conf)
        if out["needs_review"] and page_conf and (f.detail or {}).get("ocr", {}).get("engine") != "vision":
            better = await _second_look(f, template_dict(t), out)
            if better:
                out, text = better
                meta["second_look"] = True
        status = "needs_review" if out["needs_review"] else "approved"
        async with async_session() as db:
            ex = await db.get(FileExtraction, eid)
            ex.result, ex.evidence, ex.checks, ex.confidence = out["values"], out["evidence"], out["checks"], out["confidence"]
            ex.engine = {"model": out.get("model"), "pages": meta.get("total_pages"),
                         "ocr": ((f.detail or {}).get("ocr") or {}).get("engine") or meta.get("ocr_engine"),
                         "ocr_pages": len(page_conf) or None}
            ex.status = status
            ex.error = None
            await db.commit()
        await _update(f.id, status="needs_review" if status == "needs_review" else "ready")
        if status == "approved" and (t.destination or {}).get("app_id"):
            await collect(str(eid), str(f.user_id), automatic=True)
        return {"success": True, "status": status, "confidence": out["confidence"]}
    except Exception as exc:
        logger.exception("run_file_extraction failed for %s", extraction_id)
        async with async_session() as db:
            ex = await db.get(FileExtraction, eid)
            ex.status, ex.error = "failed", str(exc)[:480]
            await db.commit()
        await _update(f.id, status="failed", error=str(exc)[:480])
        return {"success": False, "error": str(exc)[:200]}


# ── collecting into an app ───────────────────────────────────────────────

_APP_TYPES = {"text", "long_text", "integer", "number", "money", "percent", "boolean", "date", "datetime", "choice",
              "email", "phone", "url"}


def app_spec_for(t: Dict[str, Any]) -> Dict[str, Any]:
    """An Apps definition with one table for the documents and one for their line items."""
    def field(f: Dict[str, Any]) -> Dict[str, Any]:
        out = {"name": f["name"], "label": f.get("label") or f["name"], "type": f.get("type") if f.get("type") in _APP_TYPES else "text"}
        if out["type"] == "choice":
            out["choices"] = list(f.get("choices") or []) or ["other"]
        return out

    entity = (t.get("doc_type") or "document").replace("-", "_")[:40] + "s"
    fields = [field(f) for f in t.get("fields") or []]
    fields += [{"name": "source_file", "label": "Source file", "type": "url"},
               {"name": "read_confidence", "label": "Read confidence", "type": "percent"}]
    entities = [{"name": entity, "label": t.get("name") or entity, "title_field": fields[0]["name"], "fields": fields}]
    lines = t.get("line_items") or {}
    if lines.get("fields"):
        lname = (entity[:-1] + "_" + (lines.get("name") or "lines"))[:48]
        entities.append({"name": lname, "label": lines.get("label") or "Line items",
                         "fields": [{"name": "parent", "label": t.get("name") or "Document", "type": "relation",
                                     "relation": entity, "on_delete": "cascade", "required": True}]
                         + [field(f) for f in lines["fields"]]})
    return {"name": t.get("name") or "Collected documents", "description": "Rows read from uploaded files.",
            "entities": entities}


async def collect(extraction_id: str, user_id: str, *, automatic: bool = False) -> Dict[str, Any]:
    """Write an approved reading into the template's app (made on first collect)."""
    try:
        from src.modules.apps import records as app_records, service as app_service  # Enterprise Apps, via its shim
    except ImportError as exc:
        raise RuntimeError("Collecting rows into a table needs Aicser Apps (Enterprise).") from exc
    eid = uuid.UUID(str(extraction_id))
    async with async_session() as db:
        ex = await db.get(FileExtraction, eid)
        t = await db.get(ExtractionTemplate, ex.template_id)
        f = await db.get(WorkspaceFile, ex.file_id)
    if (ex.output or {}).get("record_id"):
        return dict(ex.output)
    td = template_dict(t)
    dest = dict(t.destination or {})
    if not dest.get("app_id"):
        spec = app_spec_for(td)
        made = await app_service.create_app(organization_id=_s(t.organization_id), project_id=_s(t.project_id),
                                            user_id=user_id, spec=spec)
        dest = {"app_id": made["id"], "entity": spec["entities"][0]["name"],
                "lines_entity": spec["entities"][1]["name"] if len(spec["entities"]) > 1 else None}
        async with async_session() as db:
            row = await db.get(ExtractionTemplate, t.id)
            row.destination = dest
            await db.commit()
    app = await app_service.load(dest["app_id"], _s(t.organization_id))
    if dest.get("map"):
        output = await _collect_mapped(app, dest, ex, td, f, user_id, app_records)
        output.update({"collected_at": datetime.now(timezone.utc).isoformat(), "automatic": automatic})
        async with async_session() as db:
            row = await db.get(FileExtraction, eid)
            row.output = output
            await db.commit()
        return output
    values = dict(ex.result or {})
    lines_key = (td["line_items"] or {}).get("name")
    lines = values.pop(lines_key, []) if lines_key else []
    known = {f["name"] for f in td["fields"]}
    record = {k: v for k, v in values.items() if k in known and v is not None}
    record["source_file"] = f"/drive?file={f.id}"
    record["read_confidence"] = round((ex.confidence or 0) * 100, 1)
    saved = await app_records.write_record(app, dest["entity"], record, user_id)
    rid = str(saved.get("id"))
    if lines and dest.get("lines_entity"):
        rows = [{**{k: v for k, v in r.items() if v is not None}, "parent": rid} for r in lines]
        await app_records.import_records(app, dest["lines_entity"], rows, user_id)
    output = {"app_id": dest["app_id"], "record_id": rid, "entity": dest["entity"],
              "collected_at": datetime.now(timezone.utc).isoformat(), "automatic": automatic}
    async with async_session() as db:
        row = await db.get(FileExtraction, eid)
        row.output = output
        await db.commit()
    return output


def _fit(app_field: Any, value: Any) -> Any:
    """A read value in the app field's terms: a choice matched without case ("meals" → "Meals")."""
    if value is None:
        return None
    choices = getattr(app_field, "choices", None) or []
    if getattr(app_field, "type", None) == "choice" and choices:
        low = str(value).strip().lower()
        return next((c for c in choices if c.lower() == low), None) or next(
            (c for c in choices if c.lower() == "other"), None)
    return value


async def _uploader_email(user_id: Any) -> Optional[str]:
    from sqlalchemy import text

    async with async_session() as db:
        row = (await db.execute(text("SELECT email FROM users WHERE CAST(id AS TEXT) = :id OR user_id = :id LIMIT 1"),
                                {"id": str(user_id)})).first()
    return str(row[0]) if row and row[0] else None


async def _collect_mapped(app: Any, dest: Dict[str, Any], ex: FileExtraction, td: Dict[str, Any], f: WorkspaceFile,
                          user_id: str, app_records: Any) -> Dict[str, Any]:
    """A package's destination: fields mapped by name, relations found (or added) by their title."""
    from src.modules.apps.records import entity_of

    values = dict(ex.result or {})
    entity = entity_of(app, dest["entity"])
    fields = {x.name: x for x in entity.fields}
    record: Dict[str, Any] = {}
    for target, source in dest["map"].items():
        if target in fields and values.get(source) is not None:
            fitted = _fit(fields[target], values[source])
            if fitted is not None:
                record[target] = fitted
    for target, parts in (dest.get("compose") or {}).items():
        if target in fields:
            record[target] = " ".join(str(values[p]) for p in parts if values.get(p) is not None)
    titles: Dict[str, Any] = {}
    for target, lk in (dest.get("lookups") or {}).items():
        title = titles[target] = values.get(lk["from"])
        if not title:
            continue
        found = await app_records.list_records(app, lk["entity"], filters={lk["match"]: {"op": "eq", "value": title}}, limit=1)
        rows = found.get("items") or found.get("records") or []
        if rows:
            record[target] = str(rows[0]["id"])
        else:
            extra = {k: values.get(v) for k, v in (lk.get("also") or {}).items() if values.get(v) is not None}
            made = await app_records.write_record(app, lk["entity"], {lk["match"]: title, **extra}, user_id)
            record[target] = str(made["id"])
    # The same document sent twice (another photo, the paper and the email) is one record.
    same = [k for k in dest.get("same") or [] if record.get(k)]
    if same and len(same) == len(dest["same"]):
        found = await app_records.list_records(app, dest["entity"], conditions=[{"field": k, "op": "eq", "value": record[k]} for k in same], limit=1)
        if found.get("records"):
            return {"app_id": str(app.id), "record_id": str(found["records"][0]["id"]), "entity": dest["entity"], "duplicate": True}
    unlike = dest.get("distinct")
    if unlike and record.get(unlike):
        found = await app_records.list_records(app, dest["entity"], conditions=[{"field": unlike, "op": "eq", "value": record[unlike]}], limit=1)
        party = next((str(v) for v in titles.values() if v), "")
        if found.get("records") and party:
            record[unlike] = f"{record[unlike]} ({party[:60]})"
            again = await app_records.list_records(app, dest["entity"], conditions=[{"field": unlike, "op": "eq", "value": record[unlike]}], limit=1)
            if again.get("records"):
                return {"app_id": str(app.id), "record_id": str(again["records"][0]["id"]), "entity": dest["entity"], "duplicate": True}
    if dest.get("uploader_field") in fields:
        email = await _uploader_email(f.user_id)
        if email:
            record[dest["uploader_field"]] = email
    if dest.get("source_field") in fields:
        record[dest["source_field"]] = f"/drive?file={f.id}"
    saved = await app_records.write_record(app, dest["entity"], record, user_id)
    rid = str(saved.get("id"))
    lines_key = (td.get("line_items") or {}).get("name")
    lines = values.get(lines_key) if lines_key else None
    if lines and dest.get("lines_entity"):
        lent = entity_of(app, dest["lines_entity"])
        lfields = {x.name: x for x in lent.fields}
        rows = []
        for line in lines:
            row = {t: _fit(lfields[t], line.get(s)) for t, s in dest.get("lines_map", {}).items()
                   if t in lfields and line.get(s) is not None}
            if row:
                rows.append({**row, dest["lines_parent"]: rid})
        if rows:
            await app_records.import_records(app, dest["lines_entity"], rows, user_id)
    return {"app_id": str(app.id), "record_id": rid, "entity": dest["entity"]}

