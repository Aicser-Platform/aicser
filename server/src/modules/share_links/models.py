"""One short link per shareable asset (chart, dashboard, session, doc, slides, video, picture, app, skill),
plus lightweight personal referral attributions for product-led sharing."""

from sqlalchemy import Boolean, Column, DateTime, Integer, Numeric, String, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB, UUID

from src.db.base import BaseModel


class ShareLink(BaseModel):
    __tablename__ = "share_links"

    slug = Column(String(16), nullable=False, unique=True, index=True)
    kind = Column(String(24), nullable=False)  # chart | dashboard | session | doc | slides | video | picture | app | skill
    resource_id = Column(UUID(as_uuid=True), nullable=False)
    organization_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    created_by = Column(UUID(as_uuid=True), nullable=False)
    title = Column(String(300), nullable=True)
    access = Column(String(16), nullable=False, server_default=text("'organization'"))  # organization | public
    status = Column(String(16), nullable=False, server_default=text("'active'"))  # active | pending | off
    live_data = Column(Boolean, nullable=False, server_default=text("false"))
    discoverable = Column(Boolean, nullable=False, server_default=text("false"))
    referral_code = Column(String(24), nullable=True, index=True)
    expires_at = Column(DateTime(timezone=True), nullable=True)
    password_hash = Column(String(200), nullable=True)
    allowed_domains = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))
    view_count = Column(Integer, nullable=False, server_default=text("0"))
    last_viewed_at = Column(DateTime(timezone=True), nullable=True)
    snapshot = Column(JSONB, nullable=True)
    snapshot_at = Column(DateTime(timezone=True), nullable=True)
    reminded_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (UniqueConstraint("kind", "resource_id", name="uq_share_link_resource"), {"extend_existing": True})


class ReferralAttribution(BaseModel):
    """Personal referral tracking decoupled from org admin invitations (zero org-permission grant)."""

    __tablename__ = "referral_attributions"

    referral_code = Column(String(24), nullable=False, index=True)
    referrer_user_id = Column(UUID(as_uuid=True), nullable=False, index=True)
    referred_user_id = Column(UUID(as_uuid=True), nullable=False, unique=True, index=True)
    source_slug = Column(String(16), nullable=True)
    source_kind = Column(String(24), nullable=True)
    status = Column(String(16), nullable=False, server_default=text("'signed_up'"))  # signed_up | activated | rewarded
    reward_credits = Column(Numeric(10, 2), nullable=False, server_default=text("0"))
    activated_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = ({"extend_existing": True},)
