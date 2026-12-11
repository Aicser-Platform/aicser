from sqlalchemy import Boolean, CheckConstraint, Column, DateTime, ForeignKey, Index, Integer, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB, UUID

from src.db.base import Base, BaseModel
from src.modules.folders.models import AssetFolder  # noqa: F401 - office_files.folder_id references it


class OfficeFile(BaseModel):
    """A Docs document or a Slides presentation. ``body`` is the editor's own JSON (TipTap content and
    page setup for a document; theme and slides for a presentation), read and written whole by the
    browser, which also converts to and from .docx / .pptx. ``meta`` holds small list details
    (word or slide count) so the list never loads bodies."""

    __tablename__ = "office_files"

    kind = Column(String(20), nullable=False)  # document | presentation | board
    title = Column(String(200), nullable=False)
    body = Column(JSONB, nullable=False, server_default="{}")
    meta = Column(JSONB, nullable=False, server_default="{}")
    user_id = Column(UUID(as_uuid=True), nullable=False, index=True)
    organization_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    project_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    # private: only the owner; project: everyone who can run queries in the project (read-only).
    visibility = Column(String(20), nullable=False, server_default="private")
    folder_id = Column(UUID(as_uuid=True), ForeignKey("asset_folders.id", ondelete="SET NULL"), nullable=True, index=True)
    version = Column(Integer, nullable=False, server_default="1")
    # True while a signature, stamp or thumbprint seals this exact version. A later edit is a new version.
    frozen = Column(Boolean, nullable=False, server_default=text("false"))

    __table_args__ = (
        Index("ix_office_files_scope", "organization_id", "project_id", "kind", "visibility"),
        CheckConstraint("kind IN ('document', 'presentation', 'board')", name="ck_office_files_kind"),
    )


class OfficeFileShare(BaseModel):
    """Who else may open a document or presentation: one person (view or edit) or the file's link (view only,
    for signed-in members of the organization or for anyone). Every share waits for an organization owner or
    admin to approve it (status ``pending``) unless the person sharing is one of them."""

    __tablename__ = "office_file_shares"

    file_id = Column(UUID(as_uuid=True), ForeignKey("office_files.id", ondelete="CASCADE"), nullable=False, index=True)
    organization_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    target = Column(String(10), nullable=False)  # person | link
    # person: users.id of who it is shared with
    person_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    role = Column(String(10), nullable=False, server_default="view")  # view | edit (links: view)
    # link: random slug in the address, and who may open it
    slug = Column(String(24), nullable=True, unique=True, index=True)
    link_access = Column(String(16), nullable=True)  # organization | public
    status = Column(String(10), nullable=False, server_default="pending")  # pending | active | declined | off
    requested_by = Column(UUID(as_uuid=True), nullable=False)
    decided_by = Column(UUID(as_uuid=True), nullable=True)
    decided_at = Column(DateTime(timezone=True), nullable=True)
    note = Column(String(300), nullable=True)
    view_count = Column(Integer, nullable=False, server_default="0")

    __table_args__ = (
        Index("ix_office_file_shares_org_status", "organization_id", "status"),
        CheckConstraint("target IN ('person', 'link')", name="ck_office_file_shares_target"),
        CheckConstraint("role IN ('view', 'edit')", name="ck_office_file_shares_role"),
    )


class OfficeRemoteSession(Base):
    """A phone remote for one slide show: the phone opens a token-guarded page (no sign-in) and sends Previous /
    Next; the presenting browser polls for them and posts the current slide (number, title, notes) back. Only a
    hash of the token is kept, and the session ends with the slide show or after a few hours."""

    __tablename__ = "office_remote_sessions"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    file_id = Column(UUID(as_uuid=True), ForeignKey("office_files.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(UUID(as_uuid=True), nullable=False)
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    # {"index", "total", "title", "notes"}: what the phone shows
    state = Column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    # [{"seq", "action"}]: the latest phone presses, newest last
    commands = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))
    seq = Column(Integer, nullable=False, server_default="0")
    phone_seen_at = Column(DateTime(timezone=True), nullable=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class OfficeFileVersion(Base):
    """A saved point of a document or presentation, kept before a change that didn't come from the open
    editor (Aicser Agent, an MCP client, the CLI) — so every such change can be undone and the file's
    history shows who changed what. The editor's own keystrokes have their in-editor undo."""

    __tablename__ = "office_file_versions"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    file_id = Column(UUID(as_uuid=True), ForeignKey("office_files.id", ondelete="CASCADE"), nullable=False)
    # The file's version number this snapshot holds (its state before the change).
    version = Column(Integer, nullable=False)
    title = Column(String(200), nullable=False)
    body = Column(JSONB, nullable=False)
    meta = Column(JSONB, nullable=False, server_default="{}")
    # Who made the change that followed, and through what (agent | mcp | cli | restore).
    changed_by = Column(UUID(as_uuid=True), nullable=False)
    source = Column(String(20), nullable=False, server_default="agent")
    summary = Column(String(500), nullable=False, server_default="")
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    __table_args__ = (Index("ix_office_file_versions_file", "file_id", "created_at"),)


class OfficeFileSeal(Base):
    """One person's mark on one exact version of a document. The picture is the mark they recognize;
    ``payload`` and ``seal`` are the record that version was agreed by that signed-in person."""

    __tablename__ = "office_file_seals"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    file_id = Column(UUID(as_uuid=True), ForeignKey("office_files.id", ondelete="CASCADE"), nullable=False)
    version = Column(Integer, nullable=False)
    content_hash = Column(String(64), nullable=False)
    mark = Column(String(10), nullable=False)  # sign | stamp | thumb
    mark_image = Column(Text, nullable=False)
    signer_id = Column(String(64), nullable=False)
    signer_name = Column(String(200), nullable=False)
    statement = Column(String(400), nullable=False)
    disclosure = Column(String(2000), nullable=True)
    signer_email = Column(String(200), nullable=True)
    # login: a member's session. email_code: a guest proved they hold the invited inbox.
    auth_method = Column(String(20), nullable=True)
    # The place in the document it was put in (a signature field); null: on the document as a whole.
    field_id = Column(String(64), nullable=True)
    # The exact bytes the seal covers, so a later read checks them without rebuilding the clock.
    payload = Column(Text, nullable=False)
    seal = Column(String(64), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        Index("ix_office_file_seals_file", "file_id", "created_at"),
        CheckConstraint("mark IN ('sign', 'stamp', 'thumb')", name="ck_office_file_seals_mark"),
    )


class OfficeUserMark(Base):
    """A person's own signature, stamp or thumbprint image, kept to use again. Encrypted; only they can read it, and using
    it is still signing: they agree each time."""

    __tablename__ = "office_user_marks"

    user_id = Column(String(64), primary_key=True)
    mark = Column(String(10), primary_key=True)
    image = Column(Text, nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class OfficeSigningRequest(Base):
    """One request that parties sign a frozen version, in order or all at once."""

    __tablename__ = "office_signing_requests"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    file_id = Column(UUID(as_uuid=True), ForeignKey("office_files.id", ondelete="CASCADE"), nullable=False)
    organization_id = Column(UUID(as_uuid=True), nullable=True)
    version = Column(Integer, nullable=False)
    content_hash = Column(String(64), nullable=False)
    # sent | completed | declined | superseded
    status = Column(String(20), nullable=False)
    # sequential | parallel
    order_mode = Column(String(20), nullable=False)
    created_by = Column(String(64), nullable=False)
    sender_name = Column(String(200), nullable=False)
    disclosure = Column(String(2000), nullable=False)
    sent_at = Column(DateTime(timezone=True), nullable=False)
    completed_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        Index("ix_office_signing_requests_file", "file_id", "sent_at"),
        CheckConstraint("status IN ('sent', 'completed', 'declined', 'superseded')", name="ck_office_signing_status"),
        CheckConstraint("order_mode IN ('sequential', 'parallel')", name="ck_office_signing_order"),
    )


class OfficeSigningParty(Base):
    """One person asked to put one mark on a signing request."""

    __tablename__ = "office_signing_parties"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    request_id = Column(UUID(as_uuid=True), ForeignKey("office_signing_requests.id", ondelete="CASCADE"), nullable=False)
    position = Column(Integer, nullable=False)
    kind = Column(String(10), nullable=False)  # member | guest
    user_id = Column(String(64), nullable=True)
    email = Column(String(200), nullable=False)
    name = Column(String(200), nullable=False)
    mark = Column(String(10), nullable=False)
    field_id = Column(String(64), nullable=True)
    # pending | current | signed | declined
    status = Column(String(20), nullable=False)
    token_hash = Column(String(64), nullable=True, unique=True)
    code_hash = Column(String(64), nullable=True)
    code_expires_at = Column(DateTime(timezone=True), nullable=True)
    code_sent_count = Column(Integer, nullable=False, server_default="0")
    code_fails = Column(Integer, nullable=False, server_default="0")
    auth_method = Column(String(20), nullable=True)
    disclosure = Column(String(2000), nullable=True)
    declined_reason = Column(String(500), nullable=True)
    seal_id = Column(UUID(as_uuid=True), nullable=True)
    ip_address = Column(String(64), nullable=True)
    acted_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        Index("ix_office_signing_parties_request", "request_id", "position"),
        CheckConstraint("kind IN ('member', 'guest')", name="ck_office_signing_party_kind"),
        CheckConstraint("mark IN ('sign', 'stamp', 'thumb')", name="ck_office_signing_party_mark"),
        CheckConstraint("status IN ('pending', 'current', 'signed', 'declined')", name="ck_office_signing_party_status"),
    )


class OfficeFileComment(BaseModel):
    """A comment on a document: a thread anchored to some words (the editor marks them with the
    thread's id), or a reply in one. Anyone who can open the document can read and add comments;
    the author edits their own; the author or an editor resolves a thread."""

    __tablename__ = "office_file_comments"

    file_id = Column(UUID(as_uuid=True), ForeignKey("office_files.id", ondelete="CASCADE"), nullable=False, index=True)
    # Replies point at the thread's first comment.
    parent_id = Column(UUID(as_uuid=True), ForeignKey("office_file_comments.id", ondelete="CASCADE"), nullable=True, index=True)
    author_id = Column(UUID(as_uuid=True), nullable=False)
    body = Column(String(4000), nullable=False)
    # The words commented on, as they were (shown when the marked words are later changed or removed).
    quote = Column(String(500), nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)
    resolved_by = Column(UUID(as_uuid=True), nullable=True)
