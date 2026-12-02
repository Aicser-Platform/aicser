from sqlalchemy import BigInteger, Column, ForeignKey, Index, Integer, String
from sqlalchemy.dialects.postgresql import JSONB, UUID

from src.db.base import BaseModel
from src.modules.folders.models import AssetFolder  # noqa: F401 - folder_id references it

VISIBILITIES = ("private", "project", "organization")
STATUSES = ("recording", "ready")


class Recording(BaseModel):
    """A screen (and camera, and voice) recording. The video is kept in object storage in the parts it arrived in, so a
    long recording is saved while it is made and plays from any point. Edits never touch it: ``cuts`` say which stretches
    playback and documents leave out. ``steps`` are the moments the person marked, or that were noticed while recording
    (a click in Aicser, a new screen), each with its picture: what a step-by-step document is made from, with or without AI."""

    __tablename__ = "recordings"

    title = Column(String(200), nullable=False, server_default="")
    user_id = Column(UUID(as_uuid=True), nullable=False, index=True)
    organization_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    project_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    folder_id = Column(UUID(as_uuid=True), ForeignKey("asset_folders.id", ondelete="SET NULL"), nullable=True, index=True)
    visibility = Column(String(16), nullable=False, server_default="private")  # private | project | organization
    source = Column(String(16), nullable=False, server_default="person")  # person | agent
    status = Column(String(16), nullable=False, server_default="recording")  # recording | ready
    mime = Column(String(80), nullable=False, server_default="video/webm")
    size = Column(BigInteger, nullable=False, server_default="0")
    duration_ms = Column(Integer, nullable=False, server_default="0")
    # [{"n", "key", "size"}] in order
    parts = Column(JSONB, nullable=False, server_default="[]")
    # [{"id", "at_ms", "kind": "mark|click|screen", "text", "image"}]: image names one of ``images``
    steps = Column(JSONB, nullable=False, server_default="[]")
    # {"name": {"key", "size"}}
    images = Column(JSONB, nullable=False, server_default="{}")
    poster = Column(String(40), nullable=True)
    # [[start_ms, end_ms]] left out of playback, sorted
    cuts = Column(JSONB, nullable=False, server_default="[]")
    # The voice, in short WAV pieces, only while AI still has to read it: [{"n", "key", "at_ms"}]
    audio = Column(JSONB, nullable=False, server_default="[]")
    # {"status": "none|waiting|ready|failed", "segments": [{"at_ms", "end_ms", "text"}], "error"}
    transcript = Column(JSONB, nullable=False, server_default="{}")
    # {"summary", "chapters": [{"at_ms", "title"}]}
    ai = Column(JSONB, nullable=False, server_default="{}")
    # Documents made from it: [{"file_id", "title"}]
    documents = Column(JSONB, nullable=False, server_default="[]")

    __table_args__ = (Index("ix_recordings_scope", "organization_id", "project_id", "status"),)
