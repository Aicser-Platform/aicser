"""Files API: upload anything, see what it became, read forms with templates, review what was read."""

from __future__ import annotations

import logging
import uuid
from typing import Any, Dict, List, Optional, Tuple, Union

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.authentication.rbac.guard import require_permission
from src.modules.data.services.governed_sql import Caller, caller_from_token
from src.modules.files import checks as checks_mod, pipeline, quota, starters, triage
from src.modules.files.models import ExtractionTemplate, FileExtraction, WorkspaceFile

logger = logging.getLogger(__name__)
router = APIRouter()

MAX_FILE_BYTES = 100 * 1024 * 1024
MAX_FILES = 25
_KIND = r"^(data|document|form|other)$"


def _uuid(value: Optional[str]) -> Optional[uuid.UUID]:
    if not value:
        return None
    try:
        return uuid.UUID(str(value))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Not found") from exc


async def _caller(token: Any, project_id: Optional[str], perm: str = "query:execute") -> Caller:
    caller = caller_from_token(token, project_id)
    await require_permission(caller.user_id, perm, organization_id=caller.organization_id, project_id=caller.project_id)
    return caller


async def _may(caller: Caller, perm: str) -> bool:
    try:
        await require_permission(caller.user_id, perm, organization_id=caller.organization_id, project_id=caller.project_id)
        return True
    except HTTPException:
        return False


def _scope(model: Any, caller: Caller) -> List[Any]:
    org, proj = _uuid(caller.organization_id), _uuid(caller.project_id)
    return [model.is_deleted.is_not(True), model.organization_id.is_not_distinct_from(org),
            model.project_id.is_not_distinct_from(proj)]


def file_dict(f: WorkspaceFile, caller: Caller, extraction: Optional[FileExtraction] = None) -> Dict[str, Any]:
    out = {
        "id": str(f.id), "name": f.name, "ext": f.ext, "mime": f.mime, "size": f.size, "sha256": f.sha256, "kind": f.kind,
        "kind_chosen_by": f.kind_chosen_by, "doc_type": f.doc_type, "status": f.status,
        "detail": {k: v for k, v in (f.detail or {}).items() if k != "film"},  # a video's script and drawings: large
        "links": f.links or {}, "template_id": str(f.template_id) if f.template_id else None, "error": f.error,
        "folder_id": str(f.folder_id) if f.folder_id else None, "project_id": str(f.project_id) if f.project_id else None,
        "user_id": str(f.user_id), "is_owner": str(f.user_id) == caller.user_id,
        "created_at": f.created_at.isoformat() if f.created_at else None,
        "updated_at": f.updated_at.isoformat() if f.updated_at else None,
    }
    if extraction is not None:
        out["extraction"] = {"id": str(extraction.id), "status": extraction.status, "confidence": extraction.confidence}
    return out


async def _load_file(db: AsyncSession, file_id: str, caller: Caller) -> WorkspaceFile:
    f = await db.get(WorkspaceFile, _uuid(file_id))
    if not f or f.is_deleted or f.organization_id != _uuid(caller.organization_id) or f.project_id != _uuid(caller.project_id):
        raise HTTPException(status_code=404, detail="File not found")
    return f


async def _linked_file(db: AsyncSession, file_id: str, token: Any, project_id: Optional[str]) -> Tuple[Caller, WorkspaceFile]:
    """The file behind a plain link. A picture, a video player or a link in an answer can't say which organization or
    project is open, so the file's own are used, and the person needs the permission there.
    Returns the person, placed there, and the file."""
    if project_id:
        caller = await _caller(token, project_id)
        return caller, await _load_file(db, file_id, caller)
    me = caller_from_token(token)
    f = await db.get(WorkspaceFile, _uuid(file_id))
    if f and f.organization_id and not f.is_deleted:
        me.organization_id, me.project_id = str(f.organization_id), str(f.project_id) if f.project_id else None
        if not await _may(me, "query:execute"):
            raise HTTPException(status_code=404, detail="File not found")  # not even that it exists
        return me, f
    caller = await _caller(token, None)
    return caller, await _load_file(db, file_id, caller)


def _sensitive_hidden(f: WorkspaceFile, caller: Caller, may_edit_data: bool) -> bool:
    return f.doc_type in pipeline.SENSITIVE_TYPES and str(f.user_id) != caller.user_id and not may_edit_data


# ── upload and list ───────────────────────────────────────────────────────

@router.post("")
async def upload_files(
    files: List[UploadFile] = File(...),
    project_id: Optional[str] = Form(None),
    folder_id: Optional[str] = Form(None),
    kind: Optional[str] = Form(None, pattern=_KIND, description="Skip triage: data, document, form or other"),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Upload up to 25 files. Each is kept as is, then sent down its lane in the background:
    tables become datasets, documents become searchable, forms are read field by field."""
    caller = await _caller(current_token, project_id, "query:save")
    if not files:
        raise HTTPException(status_code=400, detail="Choose at least one file.")
    if len(files) > MAX_FILES:
        raise HTTPException(status_code=400, detail=f"Upload at most {MAX_FILES} files at a time.")
    may_load = await _may(caller, "data:upload")
    if folder_id:
        from src.modules.folders.models import AssetFolder

        folder = await db.get(AssetFolder, _uuid(folder_id))
        if not folder or str(folder.project_id or "") != str(caller.project_id or ""):
            raise HTTPException(status_code=400, detail="That folder belongs to another project.")
    out: List[Dict[str, Any]] = []
    for up in files:
        name = (up.filename or "file").replace("/", "_").replace("\\", "_")[:255]
        ext = triage.ext_of(name)
        if ext not in triage.ALLOWED:
            out.append({"name": name, "error": f"{ext.upper() or 'This'} files aren't supported yet."})
            continue
        content = await up.read()
        if not content:
            out.append({"name": name, "error": "The file is empty."})
            continue
        if len(content) > MAX_FILE_BYTES:
            out.append({"name": name, "error": "Files can be at most 100 MB."})
            continue
        try:
            f, already = await pipeline.save_upload(
                content, name, up.content_type, user_id=caller.user_id, organization_id=caller.organization_id,
                project_id=caller.project_id, folder_id=folder_id, kind=kind, may_load_data=may_load)
        except HTTPException as exc:  # the plan's storage is full: said per file, the others still go
            out.append({"name": name, "error": exc.detail, "status": exc.status_code})
            continue
        if already:
            out.append({**file_dict(f, caller), "duplicate": True})
            continue
        out.append(file_dict(f, caller))
    return {"items": out}


@router.get("")
async def list_files(
    project_id: Optional[str] = Query(None, max_length=64),
    kind: Optional[str] = Query(None, pattern=_KIND),
    status: Optional[str] = Query(None, max_length=16),
    q: Optional[str] = Query(None, max_length=200),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Files uploaded in the project: what each became (dataset, searchable document, form) and its status."""
    caller = await _caller(current_token, project_id)
    conds = _scope(WorkspaceFile, caller)
    if kind:
        conds.append(WorkspaceFile.kind == kind)
    if status:
        conds.append(WorkspaceFile.status == status)
    if q and q.strip():
        needle = "%" + q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        conds.append(or_(WorkspaceFile.name.ilike(needle), WorkspaceFile.doc_type.ilike(needle)))
    rows = (await db.execute(select(WorkspaceFile).where(and_(*conds))
                             .order_by(WorkspaceFile.created_at.desc()).limit(500))).scalars().all()
    return {"items": [file_dict(f, caller) for f in rows]}


@router.get("/bin")
async def files_bin(project_id: Optional[str] = Query(None, max_length=64),
                    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                    db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Uploads moved to the bin (from the web, Aicser Desktop or a file manager), newest first: restore brings one
    back where it was (``POST /{id}/restore``)."""
    caller = await _caller(current_token, project_id)
    org, proj = _uuid(caller.organization_id), _uuid(caller.project_id)
    rows = (await db.execute(select(WorkspaceFile).where(
        WorkspaceFile.is_deleted.is_(True), WorkspaceFile.organization_id.is_not_distinct_from(org),
        WorkspaceFile.project_id.is_not_distinct_from(proj),
    ).order_by(WorkspaceFile.updated_at.desc()).limit(500))).scalars().all()
    return {"items": [{"id": str(f.id), "name": f.name, "ext": f.ext, "size": f.size,
                       "folder_id": str(f.folder_id) if f.folder_id else None,
                       "deleted_at": f.updated_at.isoformat() if f.updated_at else None,
                       "mine": str(f.user_id) == caller.user_id} for f in rows]}


# ── templates ─────────────────────────────────────────────────────────────

class TemplateField(BaseModel):
    name: str = Field(..., pattern=r"^[a-z][a-z0-9_]{0,47}$")
    label: Optional[str] = Field(None, max_length=80)
    type: str = Field("text", pattern=r"^(text|long_text|integer|number|money|percent|boolean|date|datetime|choice|email|phone|url)$")
    required: bool = False
    hint: Optional[str] = Field(None, max_length=300)
    choices: List[str] = Field(default_factory=list, max_length=60)


class LineItems(BaseModel):
    name: str = Field("lines", pattern=r"^[a-z][a-z0-9_]{0,30}$")
    label: Optional[str] = Field(None, max_length=80)
    fields: List[TemplateField] = Field(default_factory=list, max_length=30)


class TemplateCheck(BaseModel):
    expr: str = Field(..., max_length=300)
    message: Optional[str] = Field(None, max_length=200)


class TemplateIn(BaseModel):
    name: Optional[str] = Field(None, max_length=120)
    doc_type: Optional[str] = Field(None, pattern=r"^[a-z][a-z0-9_]{0,39}$")
    description: Optional[str] = Field(None, max_length=500)
    instructions: Optional[str] = Field(None, max_length=4000)
    fields: Optional[List[TemplateField]] = Field(None, max_length=60)
    line_items: Optional[LineItems] = None
    checks: Optional[List[TemplateCheck]] = Field(None, max_length=30)
    review_below: Optional[float] = Field(None, ge=0, le=1.01)
    starter: Optional[str] = Field(None, max_length=40, description="Copy a built-in: invoice, receipt, payslip…")


def _validate_template(t: Dict[str, Any]) -> None:
    names = [f["name"] for f in t.get("fields") or []]
    if not names:
        raise HTTPException(status_code=400, detail="A template reads at least one field.")
    if len(names) != len(set(names)):
        raise HTTPException(status_code=400, detail="Two fields have the same name.")
    for f in t.get("fields") or []:
        if f.get("type") == "choice" and not f.get("choices"):
            raise HTTPException(status_code=400, detail=f"{f['name']}: a choice field lists its choices.")
    problem = checks_mod.first_problem(t.get("checks"))
    if problem:
        raise HTTPException(status_code=400, detail=f"Check {problem}")
    known = set(names) | {(t.get("line_items") or {}).get("name") or "lines"}
    for c in t.get("checks") or []:
        unknown = [n for n in checks_mod.names_in(c["expr"]) if n not in known]
        if unknown:
            raise HTTPException(status_code=400, detail=f"Check {c['expr']!r} uses {', '.join(unknown)}, which isn't a field.")


@router.get("/templates/starters")
async def list_starter_templates(current_token: Union[str, dict] = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """Built-in extraction templates to start from: invoices, receipts, payslips, bank statements, purchase
    orders, delivery notes, contract terms, ID documents."""
    caller_from_token(current_token)
    return {"items": starters.catalog()}


@router.get("/templates")
async def list_templates(project_id: Optional[str] = Query(None, max_length=64),
                         current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                         db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """The project's extraction templates: what each reads, its checks, and how many readings wait for review."""
    caller = await _caller(current_token, project_id)
    rows = (await db.execute(select(ExtractionTemplate).where(*_scope(ExtractionTemplate, caller))
                             .order_by(ExtractionTemplate.name))).scalars().all()
    waiting = dict((await db.execute(select(FileExtraction.template_id, func.count()).where(
        FileExtraction.status == "needs_review", *_scope(FileExtraction, caller)).group_by(FileExtraction.template_id))).all())
    return {"items": [{**pipeline.template_dict(t), "waiting": waiting.get(t.id, 0)} for t in rows]}


@router.post("/templates")
async def create_template(body: TemplateIn, project_id: Optional[str] = Query(None, max_length=64),
                          current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                          db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Make an extraction template, from a starter (``starter="invoice"``) and/or your own fields and checks."""
    caller = await _caller(current_token, project_id, "query:save")
    raw: Dict[str, Any] = {}
    if body.starter:
        try:
            raw = starters.starter(body.starter)
        except KeyError:
            raise HTTPException(status_code=400, detail=f"No starter {body.starter!r}.") from None
    given = body.model_dump(exclude_none=True, exclude={"starter"})
    raw.update(given)
    raw.setdefault("name", "Untitled template")
    raw.setdefault("doc_type", "other")
    _validate_template(raw)
    t = ExtractionTemplate(
        name=raw["name"], doc_type=raw["doc_type"], description=raw.get("description"),
        instructions=raw.get("instructions") or "", fields=raw.get("fields") or [], line_items=raw.get("line_items") or {},
        checks=raw.get("checks") or [], review_below=raw.get("review_below", 0.85), sensitive=raw.get("sensitive", "no"),
        starter=raw.get("starter"), user_id=_uuid(caller.user_id), organization_id=_uuid(caller.organization_id),
        project_id=_uuid(caller.project_id))
    db.add(t)
    await db.commit()
    await db.refresh(t)
    return pipeline.template_dict(t)


async def _load_template(db: AsyncSession, template_id: str, caller: Caller) -> ExtractionTemplate:
    t = await db.get(ExtractionTemplate, _uuid(template_id))
    if not t or t.is_deleted or t.organization_id != _uuid(caller.organization_id) or t.project_id != _uuid(caller.project_id):
        raise HTTPException(status_code=404, detail="Template not found")
    return t


@router.get("/templates/{template_id}")
async def get_template(template_id: str, project_id: Optional[str] = Query(None, max_length=64),
                       current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                       db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """One extraction template with how accurate it has been: per field, how often a person corrected it."""
    caller = await _caller(current_token, project_id)
    t = await _load_template(db, template_id, caller)
    reviewed = (await db.execute(select(FileExtraction.corrected).where(
        FileExtraction.template_id == t.id, FileExtraction.status == "approved",
        FileExtraction.reviewed_by.is_not(None)))).scalars().all()
    fixes: Dict[str, int] = {}
    for c in reviewed:
        for name in (c or {}):
            fixes[name] = fixes.get(name, 0) + 1
    n = len(reviewed)
    accuracy = {f["name"]: round(1 - fixes.get(f["name"], 0) / n, 3) for f in t.fields or []} if n else {}
    return {**pipeline.template_dict(t), "reviewed": n, "accuracy": accuracy}


@router.put("/templates/{template_id}")
async def update_template(template_id: str, body: TemplateIn, project_id: Optional[str] = Query(None, max_length=64),
                          current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                          db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Change a template's fields, instructions or checks. Readings already made keep the version they used;
    fields added later are added to its app table at the next collect."""
    caller = await _caller(current_token, project_id, "query:save")
    t = await _load_template(db, template_id, caller)
    given = body.model_dump(exclude_none=True, exclude={"starter"})
    merged = {**pipeline.template_dict(t), **given}
    _validate_template(merged)
    for k, v in given.items():
        setattr(t, k, v)
    t.version = (t.version or 1) + 1
    await db.commit()
    await db.refresh(t)
    return pipeline.template_dict(t)


@router.delete("/templates/{template_id}")
async def delete_template(template_id: str, project_id: Optional[str] = Query(None, max_length=64),
                          current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                          db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Delete a template. Its collected rows stay in their app."""
    caller = await _caller(current_token, project_id, "query:save")
    t = await _load_template(db, template_id, caller)
    t.is_deleted = True
    await db.commit()
    return {"id": str(t.id), "deleted": True}


# ── assistant packages ───────────────────────────────────────────────────

@router.get("/packages")
async def list_packages(project_id: Optional[str] = Query(None, max_length=64),
                        current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                        db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Ready-made assistants (accounts payable, expenses): a reading template wired to a workflow app,
    and whether each is set up in this project."""
    caller = await _caller(current_token, project_id)
    from src.modules.files.packages import catalog

    rows = (await db.execute(select(ExtractionTemplate).where(*_scope(ExtractionTemplate, caller)))).scalars().all()
    by_pkg = {(t.destination or {}).get("package"): t for t in rows if (t.destination or {}).get("package")}
    return {"items": [{**p, "template_id": str(by_pkg[p["key"]].id) if p["key"] in by_pkg else None,
                       "app_id": (by_pkg[p["key"]].destination or {}).get("app_id") if p["key"] in by_pkg else None}
                      for p in catalog()]}


@router.post("/packages/{package_key}")
async def set_up_package(package_key: str, project_id: Optional[str] = Query(None, max_length=64),
                         current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                         db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Set up an assistant in the project: its reading template and its app (made once)."""
    from src.modules.files.packages import PACKAGES

    caller = await _caller(current_token, project_id, "query:save")
    pkg = PACKAGES.get(package_key)
    if not pkg:
        raise HTTPException(status_code=404, detail="No such assistant.")
    if not await _may(caller, "org:edit"):
        raise HTTPException(status_code=403, detail="Setting up an assistant makes an app; ask an admin.")
    rows = (await db.execute(select(ExtractionTemplate).where(*_scope(ExtractionTemplate, caller)))).scalars().all()
    t = next((r for r in rows if (r.destination or {}).get("package") == package_key), None)
    if t and (t.destination or {}).get("app_id"):
        return {"template": pipeline.template_dict(t), "app_id": t.destination["app_id"], "already": True}
    try:
        from src.modules.apps import service as app_service  # Enterprise Apps, via its shim
    except ImportError:
        raise HTTPException(status_code=400, detail="Assistants need Aicser Apps (Enterprise).") from None
    # A project that keeps its books in an Accounting app gets its bills there, next to the bank, not in a second app.
    from src.modules.apps.models import AppDefinition

    books = (await db.execute(select(AppDefinition).where(
        AppDefinition.template == "accounting", AppDefinition.deleted_at.is_(None),
        AppDefinition.organization_id.is_not_distinct_from(_uuid(caller.organization_id)),
        AppDefinition.project_id.is_not_distinct_from(_uuid(caller.project_id))).order_by(AppDefinition.created_at).limit(1))).scalars().first()
    if books:
        app = {"id": str(books.id)}
    else:
        # The app comes with its package (forms, approvals, reminders) and its reading template is wired in.
        app = await app_service.create_app(organization_id=caller.organization_id, project_id=caller.project_id,
                                           user_id=caller.user_id, template=pkg["app_template"], name=pkg["name"])
    from src.modules.files.packages import wire_reading

    t = await wire_reading(db, package_key=package_key, app_id=app["id"], user_id=caller.user_id,
                           organization_id=caller.organization_id, project_id=caller.project_id, accounting=books is not None)
    return {"template": pipeline.template_dict(t), "app_id": app["id"], "already": False}


# ── extractions and review ───────────────────────────────────────────────

def extraction_dict(ex: FileExtraction, f: Optional[WorkspaceFile], t: Optional[ExtractionTemplate], hide: bool) -> Dict[str, Any]:
    values = ex.result or {}
    if hide:
        values = {k: ("•••" if v not in (None, "", []) else v) for k, v in values.items()}
    return {
        "id": str(ex.id), "status": ex.status, "confidence": ex.confidence, "values": values,
        "evidence": {} if hide else (ex.evidence or {}), "checks": ex.checks or [], "corrected": ex.corrected or {},
        "engine": ex.engine or {}, "output": ex.output or {}, "error": ex.error, "masked": hide,
        "template_version": ex.template_version,
        "file": {"id": str(f.id), "name": f.name, "ext": f.ext, "doc_type": f.doc_type} if f else None,
        "template": pipeline.template_dict(t) if t else None,
        "created_at": ex.created_at.isoformat() if ex.created_at else None,
    }


@router.get("/extractions")
async def list_extractions(project_id: Optional[str] = Query(None, max_length=64),
                           status: Optional[str] = Query(None, pattern=r"^(queued|running|needs_review|approved|rejected|failed)$"),
                           template_id: Optional[str] = Query(None, max_length=64),
                           current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                           db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Readings of files with templates; status=needs_review is the review queue."""
    caller = await _caller(current_token, project_id)
    conds = _scope(FileExtraction, caller)
    if status:
        conds.append(FileExtraction.status == status)
    if template_id:
        conds.append(FileExtraction.template_id == _uuid(template_id))
    rows = (await db.execute(
        select(FileExtraction, WorkspaceFile, ExtractionTemplate)
        .join(WorkspaceFile, WorkspaceFile.id == FileExtraction.file_id)
        .join(ExtractionTemplate, ExtractionTemplate.id == FileExtraction.template_id)
        .where(and_(*conds), WorkspaceFile.is_deleted.is_not(True))
        .order_by(FileExtraction.created_at.desc()).limit(300))).all()
    may_edit = await _may(caller, "data:edit")
    return {"items": [extraction_dict(ex, f, t, _sensitive_hidden(f, caller, may_edit)) for ex, f, t in rows]}


async def _load_extraction(db: AsyncSession, extraction_id: str, caller: Caller):
    ex = await db.get(FileExtraction, _uuid(extraction_id))
    if not ex or ex.organization_id != _uuid(caller.organization_id) or ex.project_id != _uuid(caller.project_id):
        raise HTTPException(status_code=404, detail="Not found")
    f = await db.get(WorkspaceFile, ex.file_id)
    t = await db.get(ExtractionTemplate, ex.template_id)
    return ex, f, t


@router.get("/extractions/{extraction_id}")
async def get_extraction(extraction_id: str, project_id: Optional[str] = Query(None, max_length=64),
                         current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                         db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """One reading: each field's value, confidence, the words and page it came from, and the checks."""
    caller = await _caller(current_token, project_id)
    ex, f, t = await _load_extraction(db, extraction_id, caller)
    return extraction_dict(ex, f, t, _sensitive_hidden(f, caller, await _may(caller, "data:edit")))


class ReviewIn(BaseModel):
    decision: str = Field(..., pattern=r"^(approve|reject)$")
    values: Dict[str, Any] = Field(default_factory=dict, description="Corrected values, by field name")
    collect: bool = True


@router.post("/extractions/{extraction_id}/review")
async def review_extraction(extraction_id: str, body: ReviewIn, project_id: Optional[str] = Query(None, max_length=64),
                            current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                            db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Approve a reading (with any corrections) or reject it. Approved rows go to the template's app table."""
    caller = await _caller(current_token, project_id, "query:save")
    ex, f, t = await _load_extraction(db, extraction_id, caller)
    if _sensitive_hidden(f, caller, await _may(caller, "data:edit")):
        raise HTTPException(status_code=403, detail="Only the uploader or a data editor can review sensitive documents.")
    if ex.status in ("queued", "running"):
        raise HTTPException(status_code=409, detail="Still reading this file.")
    from src.modules.files import extract

    td = pipeline.template_dict(t)
    by_name = {fd["name"]: fd for fd in td["fields"]}
    lines_spec = td["line_items"] or {}
    result = dict(ex.result or {})
    corrected = dict(ex.corrected or {})
    for name, raw in body.values.items():
        if name in by_name:
            new = extract.coerce(by_name[name], raw)
            if new != result.get(name):
                corrected[name] = {"from": result.get(name), "to": new}
                result[name] = new
        elif lines_spec.get("name") == name and isinstance(raw, list):
            cols = {c["name"]: c for c in lines_spec.get("fields") or []}
            rows = [{k: extract.coerce(cols[k], v) for k, v in r.items() if k in cols} for r in raw if isinstance(r, dict)]
            if rows != result.get(name):
                corrected[name] = {"from": len(result.get(name) or []), "to": len(rows)}
                result[name] = rows
    ex.result, ex.corrected = result, corrected
    ex.checks = checks_mod.run(td["checks"], result)
    ex.status = "approved" if body.decision == "approve" else "rejected"
    ex.reviewed_by = _uuid(caller.user_id)
    f.status = "ready"
    await db.commit()
    out: Dict[str, Any] = {"id": str(ex.id), "status": ex.status, "checks": ex.checks}
    if ex.status == "approved" and body.collect:
        try:
            out["output"] = await pipeline.collect(str(ex.id), caller.user_id)
        except Exception as exc:
            out["collect_error"] = str(exc)[:300]
    return out


@router.post("/extractions/{extraction_id}/collect")
async def collect_extraction(extraction_id: str, project_id: Optional[str] = Query(None, max_length=64),
                             current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                             db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Write an approved reading into the template's app table (made on first use), with a link to the file."""
    caller = await _caller(current_token, project_id, "query:save")
    ex, _, _ = await _load_extraction(db, extraction_id, caller)
    if ex.status != "approved":
        raise HTTPException(status_code=409, detail="Approve the reading first.")
    try:
        return await pipeline.collect(str(ex.id), caller.user_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc



# ── email in ──────────────────────────────────────────────────────────────

def _inbox_token(organization_id: Optional[str], project_id: Optional[str]) -> str:
    import hashlib
    import hmac

    from src.core.config import settings

    key = str(getattr(settings, "SECRET_KEY", "") or getattr(settings, "JWT_SECRET_KEY", "")).encode()
    body = f"{organization_id or '-'}:{project_id or '-'}"
    sig = hmac.new(key, body.encode(), hashlib.sha256).hexdigest()[:20]
    import base64

    return base64.urlsafe_b64encode(body.encode()).decode().rstrip("=") + "." + sig


def _inbox_scope(token: str) -> tuple:
    import base64
    import hmac

    raw, _, sig = (token or "").partition(".")
    try:
        body = base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)).decode()
    except Exception as exc:
        raise HTTPException(status_code=404, detail="Not found") from exc
    org, _, proj = body.partition(":")
    expected = _inbox_token(None if org == "-" else org, None if proj == "-" else proj).partition(".")[2]
    if not hmac.compare_digest(sig, expected):
        raise HTTPException(status_code=404, detail="Not found")
    return (None if org == "-" else org), (None if proj == "-" else proj)


@router.get("/inbox-address")
async def inbox_address(project_id: Optional[str] = Query(None, max_length=64),
                        current_token: Union[str, dict] = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """The project's email address for files: forward invoices, receipts or reports to it and each attachment
    is read like an upload. Empty when this install has no inbound email set up (INBOUND_EMAIL_DOMAIN)."""
    import os

    caller = await _caller(current_token, project_id, "query:save")
    domain = os.getenv("INBOUND_EMAIL_DOMAIN", "").strip()
    token = _inbox_token(caller.organization_id, caller.project_id)
    return {"address": f"files+{token}@{domain}" if domain else None,
            "webhook": f"/api/files/inbound/{token}", "configured": bool(domain)}


@router.post("/inbound/{token}")
async def inbound_email(token: str, request: Request) -> Dict[str, Any]:
    """An email's attachments from the mail provider's inbound webhook (multipart: Mailgun, SendGrid, Postmark
    form posts). The address's signed token says which project they belong to; the sender must be a person
    in that organization, so the address alone can't fill a project with files."""
    org, proj = _inbox_scope(token)
    form = await request.form()
    sender = str(form.get("sender") or form.get("from") or form.get("From") or "")
    import re

    email = (re.search(r"[\w.+-]+@[\w-]+(\.[\w-]+)+", sender) or [None])[0]
    owner = await _member_of(email, org) if email else None
    if not owner:
        return {"accepted": 0, "reason": "sender is not a member"}
    from src.shared import abuse

    if not abuse.allow(f"inbound-email:{token}", (60, 3600), (300, 86400)):  # a From address is easily faked
        return {"accepted": 0, "reason": "too many emails for now"}
    items = [v for _, v in form.multi_items() if hasattr(v, "filename") and getattr(v, "filename", None)]
    saved = 0
    for up in items[:MAX_FILES]:
        name = str(up.filename)[:255]
        if triage.ext_of(name) not in triage.ALLOWED:
            continue
        content = await up.read()
        if not content or len(content) > MAX_FILE_BYTES:
            continue
        f, _ = await pipeline.save_upload(content, name, getattr(up, "content_type", None), user_id=owner,
                                          organization_id=org, project_id=proj)
        saved += 1
        from src.shared.middleware.audit_logger import log_audit_event

        await log_audit_event(event_type="file_received", category="files", user_id=owner, org_id=org,
                              resource_type="workspace_file", resource_id=str(f.id), action="create",
                              metadata={"actor_kind": "email", "from": email, "name": name})
    return {"accepted": saved}


async def _member_of(email: str, organization_id: Optional[str]) -> Optional[str]:
    from sqlalchemy import text as sql

    from src.db.session import async_session

    async with async_session() as db:
        row = (await db.execute(sql("SELECT CAST(id AS TEXT) FROM users WHERE lower(email) = lower(:e) LIMIT 1"),
                                {"e": email})).first()
        if not row:
            return None
        if not organization_id:
            return row[0]
        from src.modules.pricing.feature_gate import get_user_organization_id

        org = await get_user_organization_id(row[0], db)
    return row[0] if str(org or "") == str(organization_id) else None


# ── one file ─────────────────────────────────────────────────────────────

@router.get("/{file_id}")
async def get_file(file_id: str, project_id: Optional[str] = Query(None, max_length=64),
                   current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                   db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """One file: its lane, what it became, and its latest reading."""
    caller = await _caller(current_token, project_id)
    f = await _load_file(db, file_id, caller)
    ex = (await db.execute(select(FileExtraction).where(FileExtraction.file_id == f.id)
                           .order_by(FileExtraction.created_at.desc()).limit(1))).scalars().first()
    return file_dict(f, caller, ex)


_SHOWN = ("application/pdf", "image/png", "image/jpeg", "image/webp", "video/mp4")


def _byte_range(header: Optional[str], size: int) -> Optional[Tuple[int, int]]:
    """The one byte range asked for (first, last), or None to send the whole file."""
    import re

    match = re.fullmatch(r"bytes=(\d*)-(\d*)", (header or "").strip())
    if not match or not (match.group(1) or match.group(2)):
        return None
    if match.group(1):
        start, end = int(match.group(1)), int(match.group(2)) if match.group(2) else size - 1
    else:
        start, end = max(0, size - int(match.group(2))), size - 1
    end = min(end, size - 1)
    return (start, end) if start <= end else None


@router.get("/{file_id}/download")
async def download_file(file_id: str, request: Request, project_id: Optional[str] = Query(None, max_length=64),
                        inline: bool = Query(False),
                        current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                        db: AsyncSession = Depends(get_async_session)) -> Response:
    """The original file as uploaded. Someone else's sensitive document (payslip, ID) only for a data editor, as
    its readings."""
    caller, f = await _linked_file(db, file_id, current_token, project_id)
    if f.doc_type in pipeline.SENSITIVE_TYPES and str(f.user_id) != caller.user_id and not await _may(caller, "data:edit"):
        raise HTTPException(status_code=403, detail="Only the uploader or a data editor can open this sensitive document.")
    from src.modules.data.services.upload_datasource_storage_service import UploadDatasourceStorageService

    content = await UploadDatasourceStorageService().get_file(f.storage_key, pipeline.stored_in(f))
    if not inline:  # a copy leaving Aicser (the web's Download, the desktop Drive opening a file) is recorded
        await _audit(caller, "file_downloaded", f, client=(request.headers.get("user-agent") or "")[:80])
    from urllib.parse import quote

    safe = f.name.encode("ascii", "replace").decode().replace('"', "'")
    named = f"filename=\"{safe}\"; filename*=UTF-8''{quote(f.name or 'file')}"  # the real name, in any language
    # Only pictures, videos and PDFs open in the page; everything else downloads (no HTML from uploads in our origin).
    show = inline and (f.mime or "").split(";")[0] in _SHOWN
    if show and f.mime.startswith("video/"):
        part = _byte_range(request.headers.get("range"), len(content))  # players seek by asking for a part
        headers = {"Content-Disposition": f"inline; {named}", "X-Content-Type-Options": "nosniff",
                   "Content-Security-Policy": "default-src 'none'", "Referrer-Policy": "no-referrer",
                   "Cache-Control": "private, max-age=300", "Accept-Ranges": "bytes"}
        if part:
            start, end = part
            return Response(content=content[start:end + 1], status_code=206, media_type=f.mime,
                            headers={**headers, "Content-Range": f"bytes {start}-{end}/{len(content)}"})
        return Response(content=content, media_type=f.mime, headers=headers)
    # Nothing opened from an upload can run: a picture is a sandboxed page, a PDF gets the browser's own viewer.
    csp = "default-src 'none'" if (f.mime or "").startswith("application/pdf") else "sandbox; default-src 'none'"
    return Response(content=content, media_type=f.mime if show else "application/octet-stream", headers={
        "Content-Disposition": f'{"inline" if show else "attachment"}; {named}', "Content-Security-Policy": csp,
        "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "private, max-age=300"})


@router.put("/{file_id}/content")
async def replace_content(file_id: str, file: UploadFile = File(...), project_id: Optional[str] = Query(None, max_length=64),
                          if_match: Optional[str] = Header(None, alias="If-Match"),
                          current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                          db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """A new version of the same file (edited on the desktop): same id, folder and name, new bytes, read again.
    If-Match: the SHA-256 the editor started from — when someone saved a newer version meanwhile the save is
    refused (412) and nothing is lost: the desktop keeps the edit as a copy beside it."""
    from src.modules.data.services.upload_datasource_storage_service import UploadDatasourceStorageService
    from src.shared.jobs.client import enqueue_job

    caller = await _caller(current_token, project_id, "query:save")
    f = await _load_file(db, file_id, caller)
    if if_match and if_match.strip('"') != (f.sha256 or ""):
        raise HTTPException(status_code=412, detail="Someone saved a newer version of this file.")
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="The file is empty.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="Files can be at most 100 MB.")
    digest = pipeline.sha256(content)
    if digest == f.sha256:
        return file_dict(f, caller)  # saved without a change
    await quota.ensure_room(db, caller.organization_id, len(content) - int(f.size or 0))
    f.storage_key = await UploadDatasourceStorageService().store_file(
        content, caller.project_id, f.name, f.mime, f"files-{f.id}-{digest[:12]}",
        organization_id=caller.organization_id, user_id=caller.user_id)
    f.sha256, f.size, f.status = digest, len(content), "queued"
    await db.commit()
    await db.refresh(f)
    await enqueue_job("process_workspace_file", file_id=str(f.id))
    return file_dict(f, caller)


class FilePatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    kind: Optional[str] = Field(None, pattern=_KIND)
    doc_type: Optional[str] = Field(None, pattern=r"^[a-z][a-z0-9_]{0,39}$")


@router.patch("/{file_id}")
async def update_file(file_id: str, body: FilePatch, project_id: Optional[str] = Query(None, max_length=64),
                      current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                      db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Rename a file, or send it down another lane (kind) or as another document type; a new lane reprocesses it."""
    caller = await _caller(current_token, project_id, "query:save")
    f = await _load_file(db, file_id, caller)
    if body.name:
        f.name = body.name
    rerun = False
    if body.kind and body.kind != f.kind:
        f.kind, f.kind_chosen_by, rerun = body.kind, "person", True
    if body.doc_type and body.doc_type != f.doc_type:
        f.doc_type, f.kind_chosen_by, rerun = body.doc_type, "person", True
        f.kind = f.kind or "form"
    if rerun:
        f.status = "queued"
    await db.commit()
    await db.refresh(f)
    if rerun:
        from src.shared.jobs.client import enqueue_job

        await enqueue_job("process_workspace_file", file_id=str(f.id))
    return file_dict(f, caller)


class ExtractIn(BaseModel):
    template_id: Optional[str] = Field(None, max_length=64)
    starter: Optional[str] = Field(None, max_length=40, description="Copy this built-in into the project first")


@router.post("/{file_id}/extract")
async def extract_file(file_id: str, body: ExtractIn, project_id: Optional[str] = Query(None, max_length=64),
                       current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                       db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Read a file's fields with a template (or a starter, copied into the project). Runs in the background."""
    caller = await _caller(current_token, project_id, "query:save")
    f = await _load_file(db, file_id, caller)
    if body.template_id:
        t = await _load_template(db, body.template_id, caller)
    elif body.starter:
        try:
            raw = starters.starter(body.starter)
        except KeyError:
            raise HTTPException(status_code=400, detail=f"No starter {body.starter!r}.") from None
        t = (await db.execute(select(ExtractionTemplate).where(
            ExtractionTemplate.starter == body.starter, *_scope(ExtractionTemplate, caller)).limit(1))).scalars().first()
        if not t:
            t = ExtractionTemplate(**{k: raw[k] for k in ("name", "doc_type", "description", "instructions", "fields",
                                                          "line_items", "checks", "review_below", "sensitive", "starter")},
                                   user_id=_uuid(caller.user_id), organization_id=_uuid(caller.organization_id),
                                   project_id=_uuid(caller.project_id))
            db.add(t)
            await db.commit()
            await db.refresh(t)
    else:
        raise HTTPException(status_code=400, detail="Say which template (template_id) or starter to read it with.")
    f.kind, f.doc_type = "form", t.doc_type
    await db.commit()
    extraction_id = await pipeline.start_extraction(f, t)
    return {"extraction_id": extraction_id, "template": pipeline.template_dict(t)}


@router.post("/{file_id}/reprocess")
async def reprocess_file(file_id: str, project_id: Optional[str] = Query(None, max_length=64),
                         current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                         db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Run triage and its lane again (after a failure, or once AI or OCR is set up)."""
    caller = await _caller(current_token, project_id, "query:save")
    f = await _load_file(db, file_id, caller)
    f.status, f.error = "queued", None
    await db.commit()
    from src.shared.jobs.client import enqueue_job

    await enqueue_job("process_workspace_file", file_id=str(f.id))
    return file_dict(f, caller)


async def _audit(caller: Caller, event: str, f: WorkspaceFile, **meta: Any) -> None:
    """One line in the organization's audit log for a Drive action (non-blocking, never fails the action)."""
    from src.shared.middleware.audit_logger import log_audit_event

    await log_audit_event(event_type=event, category="files", user_id=caller.user_id, org_id=caller.organization_id,
                          resource_type="workspace_file", resource_id=str(f.id), action=event.split("_", 1)[-1],
                          metadata={"name": f.name, "project_id": str(f.project_id) if f.project_id else None, **meta})


class TransferIn(BaseModel):
    to_project_id: Optional[str] = Field(None, max_length=64, description="Another project of the organization; none: My files")
    folder_id: Optional[str] = Field(None, max_length=64, description="A folder of that place; none: its top")


@router.post("/{file_id}/transfer")
async def transfer_file(file_id: str, body: TransferIn, project_id: Optional[str] = Query(None, max_length=64),
                        current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                        db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Move a file to another place of the same organization (My files, a project), keeping its id, history and
    links, as moving between Google shared drives does. It takes the right to change it here (its uploader or a data
    editor) and to save files there; moving it out of a project follows the organization's Drive rule (``move_out``:
    editors, admins only, or never: copy instead). Into My files only your own uploads. Another organization (a
    personal one included) is never a move: copy instead, so work and personal files stay apart. Audited."""
    from src.modules.workspace import drive_rules

    caller = await _caller(current_token, project_id, "query:save")
    f = await _load_file(db, file_id, caller)
    target = body.to_project_id or None
    if str(target or "") == str(f.project_id or ""):
        raise HTTPException(status_code=400, detail="It is already there.")
    if str(f.user_id) != caller.user_id and not await _may(caller, "data:edit"):
        raise HTTPException(status_code=403, detail="Only the uploader or a data editor can move this file.")
    if target is None and str(f.user_id) != caller.user_id:
        raise HTTPException(status_code=403, detail="Only your own files can go to My files. Copy it instead.")
    if f.project_id is not None:
        rule = (await drive_rules.get_rules(db, caller.organization_id))["move_out"]
        if rule == "off" or (rule == "admins" and not await drive_rules.is_admin(db, caller.user_id, caller.organization_id)):
            raise HTTPException(status_code=403, detail=(
                "Your organization keeps files in their projects. Copy it instead." if rule == "off"
                else "Only your organization's owners and admins can move files out of a project. Copy it instead."))
    there = await _caller(current_token, target, "query:save")  # the right to save files in the target place
    if target is not None:
        from src.modules.project.models import Project

        project = await db.get(Project, _uuid(target))
        if not project or str(project.organization_id or "") != str(caller.organization_id or ""):
            raise HTTPException(status_code=404, detail="That project isn't in this organization.")
    folder = None
    if body.folder_id:
        from src.modules.folders.models import AssetFolder

        folder = await db.get(AssetFolder, _uuid(body.folder_id))
        if not folder or str(folder.project_id or "") != str(target or "") or (
                target is None and str(folder.user_id or "") != caller.user_id):
            raise HTTPException(status_code=400, detail="That folder isn't in the place you're moving to.")
    detail = dict(f.detail or {})
    detail.setdefault("stored_project_id", str(f.project_id) if f.project_id else None)
    from_project = str(f.project_id) if f.project_id else None
    f.detail, f.project_id, f.folder_id = detail, _uuid(target), folder.id if folder else None
    await db.commit()
    await db.refresh(f)
    await _audit(caller, "file_transferred", f, from_project_id=from_project, to_project_id=target,
                 folder_id=str(folder.id) if folder else None)
    return file_dict(f, there)


@router.delete("/{file_id}")
async def delete_file(file_id: str, project_id: Optional[str] = Query(None, max_length=64),
                      current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                      db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Move a file to the bin (restore undoes it). Its knowledge document leaves search with it, so
    Ask never cites a file the person deleted; datasets and collected rows it became stay."""
    caller = await _caller(current_token, project_id, "query:save")
    f = await _load_file(db, file_id, caller)
    if str(f.user_id) != caller.user_id and not await _may(caller, "data:edit"):
        raise HTTPException(status_code=403, detail="Only the uploader or a data editor can delete this file.")
    f.is_deleted = True
    await pipeline.drop_from_search(db, f)
    await db.commit()
    await _audit(caller, "file_deleted", f)
    return {"id": str(f.id), "deleted": True}


@router.post("/{file_id}/restore")
async def restore_file(file_id: str, project_id: Optional[str] = Query(None, max_length=64),
                       current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                       db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Undo deleting a file (a document goes back into search)."""
    caller = await _caller(current_token, project_id, "query:save")
    f = await db.get(WorkspaceFile, _uuid(file_id))
    if not f or f.organization_id != _uuid(caller.organization_id) or f.project_id != _uuid(caller.project_id):
        raise HTTPException(status_code=404, detail="File not found")
    f.is_deleted = False
    back_to_search = f.kind == "document" and not (f.links or {}).get("knowledge_document_id")
    if back_to_search:
        f.status = "queued"
    await db.commit()
    await _audit(caller, "file_restored", f)
    if back_to_search:
        from src.shared.jobs.client import enqueue_job

        await enqueue_job("process_workspace_file", file_id=str(f.id))
    return file_dict(f, caller)

