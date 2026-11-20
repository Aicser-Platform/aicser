from sqlalchemy import CheckConstraint, Column, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID

from src.db.base import BaseModel
from src.modules.folders.models import AssetFolder  # noqa: F401 - folder_id references it

KINDS = ("data", "document", "form", "other")
STATUSES = ("queued", "processing", "ready", "needs_review", "failed")


class WorkspaceFile(BaseModel):
    """One uploaded file. The original stays in object storage (``storage_key``); ``kind`` is the lane
    triage chose (or the person picked) and ``links`` points at what it became: the dataset, the
    knowledge document, the extraction."""

    __tablename__ = "workspace_files"

    name = Column(String(255), nullable=False)
    ext = Column(String(16), nullable=False, server_default="")
    mime = Column(String(120), nullable=True)
    size = Column(Integer, nullable=False, server_default="0")
    sha256 = Column(String(64), nullable=False, index=True)
    storage_key = Column(String(512), nullable=True)
    user_id = Column(UUID(as_uuid=True), nullable=False, index=True)
    organization_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    project_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    folder_id = Column(UUID(as_uuid=True), ForeignKey("asset_folders.id", ondelete="SET NULL"), nullable=True, index=True)
    kind = Column(String(16), nullable=True)  # data | document | form | other (None until triaged)
    kind_chosen_by = Column(String(8), nullable=True)  # triage | person
    doc_type = Column(String(40), nullable=True)  # invoice, receipt, payslip… for forms and documents
    status = Column(String(16), nullable=False, server_default="queued")
    # {"reason", "pages", "ocr": {"engine", "confidence"}, "summary", "language"}
    detail = Column(JSONB, nullable=False, server_default="{}")
    # {"data_source_id", "knowledge_document_id", "knowledge_source_id", "extraction_id"}
    links = Column(JSONB, nullable=False, server_default="{}")
    template_id = Column(UUID(as_uuid=True), ForeignKey("extraction_templates.id", ondelete="SET NULL"), nullable=True)
    error = Column(String(500), nullable=True)
    # The document's text with page markers once read in full (OCR is costly on CPU: read once)
    text = Column(Text, nullable=True)

    __table_args__ = (
        Index("ix_workspace_files_scope", "organization_id", "project_id", "status"),
        CheckConstraint("kind IS NULL OR kind IN ('data', 'document', 'form', 'other')", name="ck_workspace_files_kind"),
    )


class ExtractionTemplate(BaseModel):
    """What to read from one kind of document: named fields (and optional line items) with types,
    plain-word instructions, and checks that must hold (``total = subtotal + tax``). ``starter`` names
    the built-in it was copied from. ``destination`` says where approved rows go (an app table)."""

    __tablename__ = "extraction_templates"

    name = Column(String(120), nullable=False)
    doc_type = Column(String(40), nullable=False)
    description = Column(String(500), nullable=True)
    instructions = Column(Text, nullable=False, server_default="")
    # [{"name", "label", "type", "required", "hint", "choices"}]
    fields = Column(JSONB, nullable=False, server_default="[]")
    # {"name", "label", "fields": [...]} or {}
    line_items = Column(JSONB, nullable=False, server_default="{}")
    # [{"expr": "total == subtotal + tax", "message", "tolerance"}]
    checks = Column(JSONB, nullable=False, server_default="[]")
    # Fields below this confidence (or failing a check) wait for a person.
    review_below = Column(Float, nullable=False, server_default="0.85")
    sensitive = Column(String(8), nullable=False, server_default="no")  # no | yes (IDs, payroll: masked in lists)
    starter = Column(String(40), nullable=True)
    # {"app_id", "entity", "lines_entity"} once rows are collected into an app
    destination = Column(JSONB, nullable=False, server_default="{}")
    version = Column(Integer, nullable=False, server_default="1")
    user_id = Column(UUID(as_uuid=True), nullable=False)
    organization_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    project_id = Column(UUID(as_uuid=True), nullable=True, index=True)

    __table_args__ = (
        Index("ix_extraction_templates_scope", "organization_id", "project_id"),
    )


class FileExtraction(BaseModel):
    """One reading of one file with one template version: the values, each field's confidence and
    where it was found, the checks, and the review state. A person's corrections are kept next to
    what was read, so accuracy per template is measurable."""

    __tablename__ = "file_extractions"

    file_id = Column(UUID(as_uuid=True), ForeignKey("workspace_files.id", ondelete="CASCADE"), nullable=False, index=True)
    template_id = Column(UUID(as_uuid=True), ForeignKey("extraction_templates.id", ondelete="CASCADE"), nullable=False, index=True)
    template_version = Column(Integer, nullable=False)
    status = Column(String(16), nullable=False, server_default="queued")  # queued|running|needs_review|approved|rejected|failed
    result = Column(JSONB, nullable=False, server_default="{}")  # {field: value, <line items name>: [{...}]}
    # {field: {"confidence", "page", "quote"}}
    evidence = Column(JSONB, nullable=False, server_default="{}")
    checks = Column(JSONB, nullable=False, server_default="[]")  # [{"expr", "ok", "message"}]
    confidence = Column(Float, nullable=True)  # the lowest field confidence
    corrected = Column(JSONB, nullable=False, server_default="{}")  # {field: {"from", "to"}}
    engine = Column(JSONB, nullable=False, server_default="{}")  # {"ocr", "model", "pages"}
    reviewed_by = Column(UUID(as_uuid=True), nullable=True)
    # {"app_id", "record_id"} once collected
    output = Column(JSONB, nullable=False, server_default="{}")
    error = Column(String(500), nullable=True)
    user_id = Column(UUID(as_uuid=True), nullable=False)
    organization_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    project_id = Column(UUID(as_uuid=True), nullable=True, index=True)

    __table_args__ = (
        Index("ix_file_extractions_review", "organization_id", "project_id", "status"),
    )
