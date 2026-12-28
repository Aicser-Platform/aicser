"""Dashboards models — consolidated dashboard models to avoid mapper conflicts.

All dashboard-related models are defined here to ensure single source of truth
and avoid duplicate mapper registration conflicts.
"""

import re

from src.modules.folders.models import AssetFolder
from src.shared.model import BaseModel
from src.db.base import Base
from sqlalchemy import Column, String, Text, Boolean, Integer, DateTime, JSON, ForeignKey, UUID, Float
from sqlalchemy.orm import validates, relationship
from sqlalchemy import func, Table, MetaData
from sqlalchemy.dialects.postgresql import JSONB, UUID as PG_UUID
from sqlalchemy.ext.mutable import MutableDict
from sqlalchemy.sql import text
import uuid
from src.core.edition import is_ee_enabled


_SCRUB_PLACEHOLDER = re.compile(r"<[A-Z][A-Z_]{2,}>")


def clean_display_name(value, fallback: str):
    """Names users read must never carry privacy-scrubber placeholders ("<DATE_TIME> Performance")."""
    if not isinstance(value, str):
        return value
    cleaned = " ".join(_SCRUB_PLACEHOLDER.sub(" ", value).split()).strip(" -–—:|")
    return cleaned or fallback


def _org_fk():
    return [ForeignKey("organizations.id")] if is_ee_enabled() else []

def _project_fk():
    return [ForeignKey("projects.id")] if is_ee_enabled() else []


# Folders are shared by every asset in a project (src/modules/folders); the name is kept for the
# library service that files dashboards.
DashboardCollection = AssetFolder

class DashboardChart(Base):
    """
    DashboardChart model matching database schema.
    Table: dashboard_charts

    Schema:
    - id : UUID (PK)
    - dashboard_id :  UUID (FK)
    - chart_id : UUID (FK)
    - created_at : timestamp
    - updated_at : timestamp

    Note: Does not inherit from BaseModel because we don't need is_active or is_deleted.
    """
    __tablename__ = "dashboard_charts"

    # Primary key
    id = Column(UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid(), index=True)

    # Ownership
    dashboard_id = Column(UUID(as_uuid=True), nullable=False, index=True)
    chart_id = Column(UUID(as_uuid=True), nullable=False, index=True)

    layout = Column(MutableDict.as_mutable(JSONB), nullable=True)

    # Timestamps
    created_at = Column(DateTime(timezone=True), nullable=True, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=True, server_default=func.now(), onupdate=func.now())


class Dashboard(BaseModel):
    """Dashboard model - single canonical definition"""
    __tablename__ = "dashboards"
    __table_args__ = {'extend_existing': True}

    @validates("name")
    def _clean_name(self, _key, value):
        return clean_display_name(value, "Untitled dashboard")
    
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    config = Column(JSON, nullable=True)
    project_id = Column(UUID(as_uuid=True), *_project_fk(), nullable=True, index=True)
    # CE per-user scoping. Nullable: pre-existing rows have no recorded owner
    # and stay visible rather than being guessed at or hidden (see
    # alembic/versions/2026_07_06_dashboard_created_by.py).
    created_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    # Library organization (mirrors charts)
    collection_id = Column(
        UUID(as_uuid=True),
        ForeignKey("asset_folders.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    is_favorite = Column(Boolean, nullable=False, server_default=text("false"), index=True)
    last_opened_at = Column(DateTime(timezone=True), nullable=True, index=True)
    tags = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))

    @property
    def title(self):
        return self.name

    @title.setter
    def title(self, value):
        self.name = value
    
    # Relationships — use simple class names for registry lookup
    embeds = relationship("DashboardEmbed", back_populates="dashboard", lazy='select')
    pages = relationship("DashboardPage", back_populates="dashboard", lazy='select')
    shares = relationship("DashboardShare", back_populates="dashboard", lazy='select')


class DashboardPage(BaseModel):
    """Dashboard page model for multi-page dashboards"""
    __tablename__ = "dashboard_pages"
    __table_args__ = {'extend_existing': True}

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    dashboard_id = Column(UUID(as_uuid=True), ForeignKey("dashboards.id"), nullable=False)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    page_order = Column(Integer, default=0)
    
    # Page settings
    layout_config = Column(JSON, nullable=True)  # Page-specific layout
    filters = Column(JSON, nullable=True)        # Page-specific filters
    
    # Timestamps
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
    
    # Relationship to Dashboard — use simple class name for registry lookup
    dashboard = relationship("Dashboard", back_populates="pages", lazy='select')


class DashboardView(Base):
    """A saved view of a dashboard: parameters, filters and page under a name (alembic 2027_02_02_dashboard_views)."""
    __tablename__ = "dashboard_views"
    __table_args__ = {'extend_existing': True}

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid())
    dashboard_id = Column(UUID(as_uuid=True), ForeignKey("dashboards.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(120), nullable=False)
    state = Column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    shared = Column(Boolean, nullable=False, server_default=text("false"))
    is_default = Column(Boolean, nullable=False, server_default=text("false"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())


class DashboardVersion(Base):
    """
    Named dashboard version snapshots ("Version History" in Studio).
    Table: dashboard_versions

    Schema:
    - id : UUID (PK)
    - dashboard_id : UUID (FK -> dashboards.id)
    - label : string, nullable (user-provided snapshot name)
    - config : JSONB (full { widgets, layout } snapshot — same shape the
      Studio canvas keeps in memory)
    - created_by : UUID (FK -> users.id)
    - created_at : timestamp

    Server-backed replacement for the old localStorage-only history
    (aicser_dash_versions_<dashboard_id>), which was invisible to teammates
    and lost if the browser's storage was cleared.

    Note: Does not inherit from BaseModel because snapshots are immutable —
    no is_active/is_deleted/updated_at needed (same reasoning as DashboardChart).
    """
    __tablename__ = "dashboard_versions"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid(), index=True)

    dashboard_id = Column(UUID(as_uuid=True), ForeignKey("dashboards.id"), nullable=False, index=True)
    label = Column(String(255), nullable=True)
    config = Column(JSONB, nullable=False)
    created_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    created_at = Column(DateTime(timezone=True), nullable=True, server_default=func.now())


class AssetRevision(Base):
    """What a chart or alert was before a change. Assets with their own version tables (dashboards,
    recipes, notebooks, sheets, models, documents) keep using those."""
    __tablename__ = "asset_revisions"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid())
    asset_type = Column(String(20), nullable=False)
    asset_id = Column(String(64), nullable=False, index=True)
    snapshot = Column(JSONB, nullable=False)
    created_by = Column(String(64), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=True, server_default=func.now())


# Standalone Table definition for dashboard_widgets (not an ORM class)
# This is used for raw SQL operations, bypassing SQLAlchemy's ORM mapper.
metadata_obj = MetaData()
dashboard_widgets_table = Table(
    "dashboard_widgets",
    metadata_obj,
    Column("id", UUID(as_uuid=True), primary_key=True, default=uuid.uuid4),
    Column("dashboard_id", UUID(as_uuid=True), ForeignKey("dashboards.id"), nullable=False),
    Column("page_id", UUID(as_uuid=True), ForeignKey("dashboard_pages.id"), nullable=True),
    Column("name", String(255), nullable=False),
    Column("widget_type", String(50), nullable=False),
    Column("chart_type", String(50), nullable=True),
    Column("config", JSON, nullable=True),
    Column("data_config", JSON, nullable=True),
    Column("style_config", JSON, nullable=True),
    Column("x", Integer, default=0),
    Column("y", Integer, default=0),
    Column("width", Integer, default=4),
    Column("height", Integer, default=3),
    Column("z_index", Integer, default=0),
    Column("is_visible", Boolean, default=True),
    Column("is_locked", Boolean, default=False),
    Column("is_resizable", Boolean, default=True),
    Column("is_draggable", Boolean, default=True),
    Column("is_deleted", Boolean, default=False),
    Column("last_data_refresh", DateTime(timezone=True), nullable=True),
    Column("data_cache_ttl", Integer, default=300),
    Column("query_execution_time", Float, nullable=True),
    Column("created_at", DateTime(timezone=True), server_default=func.now()),
    Column("updated_at", DateTime(timezone=True), onupdate=func.now()),
)

class DashboardShare(BaseModel):
    """Dashboard sharing model for collaboration"""
    __tablename__ = "dashboard_shares"
    __table_args__ = {'extend_existing': True}

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    dashboard_id = Column(UUID(as_uuid=True), ForeignKey("dashboards.id"), nullable=False)
    shared_by = Column(PG_UUID(as_uuid=True), nullable=False)
    shared_with = Column(PG_UUID(as_uuid=True), nullable=True)
    organization_id = Column(UUID(as_uuid=True), *_org_fk(), nullable=True)
    
    # Share settings
    permission = Column(String(20), default="view")  # view, edit, admin
    expires_at = Column(DateTime(timezone=True), nullable=True)
    is_active = Column(Boolean, default=True)
    
    # Share metadata
    share_token = Column(String(255), nullable=True)  # For public shares
    access_count = Column(Integer, default=0)
    last_accessed_at = Column(DateTime(timezone=True), nullable=True)
    
    # Timestamps
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
    
    # Relationship to Dashboard — use simple class name for registry lookup
    dashboard = relationship("Dashboard", back_populates="shares", lazy='select')
    # organization relationship removed: Organization is defined in app.db.models and importing
    # it here causes circular mapper init errors. Use organization_id FK column directly.


class DashboardTemplate(BaseModel):
    """Dashboard template model for reusable dashboard designs"""
    __tablename__ = "dashboard_templates"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # Which org a saved template belongs to - None for the CE-only path where
    # organizations aren't a concept the ORM models here (see _org_fk() above,
    # same conditional-FK convention already used for other tables in this
    # file); the organizations TABLE always exists (shared migration
    # history), only the declared Python relationship is conditional.
    organization_id = Column(UUID(as_uuid=True), *_org_fk(), nullable=True, index=True)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    category = Column(String(100), nullable=True)  # sales, marketing, finance, etc.

    # Template configuration
    template_config = Column(JSON, nullable=False)  # Complete dashboard configuration
    preview_image_url = Column(String(500), nullable=True)
    
    # Template metadata
    is_public = Column(Boolean, default=False)
    is_featured = Column(Boolean, default=False)
    usage_count = Column(Integer, default=0)
    rating = Column(Float, default=0.0)
    
    # Plan requirements
    required_plan = Column(String(20), default="free")  # free, pro, team, enterprise
    
    # Timestamps
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
    
    # Relationships
    created_by = Column(PG_UUID(as_uuid=True), nullable=True)


class DashboardAnalytics(BaseModel):
    """Dashboard analytics model for usage tracking"""
    __tablename__ = "dashboard_analytics"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    dashboard_id = Column(UUID(as_uuid=True), ForeignKey("dashboards.id"), nullable=False)
    user_id = Column(PG_UUID(as_uuid=True), nullable=True)
    
    # Analytics data
    event_type = Column(String(50), nullable=False)  # view, edit, share, export, etc.
    event_data = Column(JSON, nullable=True)         # Additional event metadata
    session_id = Column(String(255), nullable=True)
    
    # Performance metrics
    load_time = Column(Float, nullable=True)         # Dashboard load time
    render_time = Column(Float, nullable=True)       # Widget render time
    query_time = Column(Float, nullable=True)        # Data query time
    
    # Timestamps
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    
    # Relationships
    dashboard = relationship("Dashboard")


# Plan-based feature restrictions
PLAN_LIMITS = {
    "free": {
        "max_dashboards": 3,
        "max_widgets_per_dashboard": 10,
        "max_pages_per_dashboard": 3,
        "max_shared_dashboards": 1,
        "export_formats": ["png"],
        "refresh_interval_min": 300,  # 5 minutes
        "data_retention_days": 30,
        "collaboration": False,
        "custom_themes": False,
        "advanced_filters": False,
        "real_time_data": False
    },
    "pro": {
        "max_dashboards": 20,
        "max_widgets_per_dashboard": 50,
        "max_pages_per_dashboard": 10,
        "max_shared_dashboards": 10,
        "export_formats": ["png", "pdf", "html"],
        "refresh_interval_min": 60,   # 1 minute
        "data_retention_days": 90,
        "collaboration": True,
        "custom_themes": True,
        "advanced_filters": True,
        "real_time_data": False
    },
    "team": {
        "max_dashboards": 100,
        "max_widgets_per_dashboard": 100,
        "max_pages_per_dashboard": 20,
        "max_shared_dashboards": 50,
        "export_formats": ["png", "pdf", "html", "excel"],
        "refresh_interval_min": 30,   # 30 seconds
        "data_retention_days": 180,
        "collaboration": True,
        "custom_themes": True,
        "advanced_filters": True,
        "real_time_data": True,
        "api_access": True,
        "webhooks": True
    },
    "enterprise": {
        "max_dashboards": -1,  # Unlimited
        "max_widgets_per_dashboard": -1,  # Unlimited
        "max_pages_per_dashboard": -1,    # Unlimited
        "max_shared_dashboards": -1,      # Unlimited
        "export_formats": ["png", "pdf", "html", "excel", "csv", "json"],
        "refresh_interval_min": 10,       # 10 seconds
        "data_retention_days": 365,
        "collaboration": True,
        "custom_themes": True,
        "advanced_filters": True,
        "real_time_data": True,
        "api_access": True,
        "webhooks": True,
        "sso": True,
        "audit_logs": True,
        "custom_branding": True,
        "priority_support": True
    }
}

# Ensure cross-module relationship targets are registered in the same declarative registry.
# Dashboard.embeds references "DashboardEmbed" which is defined in charts.models.
from src.modules.charts.models import DashboardEmbed  # noqa: F401


class DashboardComment(Base):
    """A comment on a dashboard or one of its widgets. Top-level comments start a thread
    (replies point to it with parent_id) that can be resolved and reopened; edits are marked
    and deletes are soft, so a thread keeps its shape."""

    __tablename__ = "dashboard_comments"

    id = Column(PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    dashboard_id = Column(PG_UUID(as_uuid=True), ForeignKey("dashboards.id", ondelete="CASCADE"), nullable=False, index=True)
    widget_id = Column(String(128), nullable=True)
    parent_id = Column(PG_UUID(as_uuid=True), ForeignKey("dashboard_comments.id", ondelete="CASCADE"), nullable=True, index=True)
    author_id = Column(PG_UUID(as_uuid=True), nullable=False, index=True)
    author_name = Column(String(255), nullable=True)
    body = Column(Text, nullable=False)
    edited_at = Column(DateTime(timezone=True), nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)
    resolved_by = Column(PG_UUID(as_uuid=True), nullable=True)
    is_deleted = Column(Boolean, nullable=False, server_default=text("false"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())
