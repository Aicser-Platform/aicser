"""Social feed domain SQLAlchemy models."""
from sqlalchemy import (
    Column, String, Integer, DateTime, Text, Boolean, ForeignKey,
    UniqueConstraint, Enum, Index,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import validates
from sqlalchemy.sql import func, text

from src.core.edition import is_ee_enabled
from src.db.base import Base

def _org_fk():
    return [ForeignKey("organizations.id")] if is_ee_enabled() else []
def _project_fk():
    return [ForeignKey("projects.id")] if is_ee_enabled() else []


# ============================================================================
# SOCIAL FEED MODELS (SIMPLIFIED)
# ============================================================================


class FeedPost(Base):
    """
    Core feed posts referencing dashboard/chart assets.
    Table: feed_posts
    """
    __tablename__ = "feed_posts"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)

    asset_type = Column(
        # "post": a pure-text discussion post with no backing dashboard/chart/
        # insight/query row - asset_id is still a real (random) UUID for this
        # type, same synthetic-id trick already used for "insight"/"query",
        # so this NOT NULL column and every index/query assuming it's present
        # never had to change.
        Enum("dashboard", "chart", "insight", "query", "post", name="asset_type_enum"),
        nullable=False,
    )
    asset_id = Column(UUID(as_uuid=True), nullable=False)

    organization_id = Column(UUID(as_uuid=True), *_org_fk(), nullable=True)
    project_id = Column(UUID(as_uuid=True), *_project_fk(), nullable=True)
    author_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    # @mentions on the post body itself (not a comment) - mirrors
    # FeedComment.mentions below; same notification fan-out via
    # FeedServiceActionsMixin._notify_mentions.
    mentions = Column(ARRAY(UUID(as_uuid=True)), nullable=True)
    # Set only when the author edits a pure-text post's own content after
    # publishing (mirrors FeedComment.edited_at) - deliberately separate from
    # `updated_at` below, which also moves on unrelated denormalized-counter
    # writes (comment_count, reaction_count, ...) and so can't double as an
    # "edited by the author" signal.
    edited_at = Column(DateTime(timezone=True), nullable=True)

    visibility = Column(
        Enum("private", "project", "organization", "public", name="feed_visibility_enum"),
        nullable=False,
        server_default=text("'private'"),
    )
    status = Column(
        Enum("draft", "pending", "approved", "rejected", name="publish_status_enum"),
        nullable=False,
        server_default=text("'draft'"),
    )

    title = Column(String(255), nullable=True)
    description = Column(Text, nullable=True)
    tags = Column(ARRAY(Text()), nullable=False, server_default=text("'{}'"))

    @validates("title")
    def _clean_title(self, _key, value):
        # Shared cards carry the asset's title; never persist a privacy-scrubber placeholder.
        from src.modules.dashboards.models import clean_display_name

        return clean_display_name(value, "Untitled insight") if value else value

    approved_by = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    approved_at = Column(DateTime(timezone=True), nullable=True)
    rejected_by = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    rejected_at = Column(DateTime(timezone=True), nullable=True)
    rejection_reason = Column(Text, nullable=True)

    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())
    published_at = Column(DateTime(timezone=True), nullable=True)
    # Public items end here (organization setting); the owner keeps them privately.
    expires_at = Column(DateTime(timezone=True), nullable=True)
    approval_reminded_at = Column(DateTime(timezone=True), nullable=True)
    last_activity_at = Column(DateTime(timezone=True), nullable=True)

    featured = Column(Boolean, nullable=False, server_default=text("false"))
    featured_until = Column(DateTime(timezone=True), nullable=True)
    public_access_level = Column(
        Enum("results_only", "full_access", name="publication_access_level_enum"),
        nullable=False,
        server_default=text("'results_only'"),
    )
    requires_login = Column(Boolean, nullable=False, server_default=text("true"))

    comment_count = Column(Integer, nullable=False, server_default=text("0"))
    reaction_count = Column(Integer, nullable=False, server_default=text("0"))
    save_count = Column(Integer, nullable=False, server_default=text("0"))
    view_count = Column(Integer, nullable=False, server_default=text("0"))
    share_count = Column(Integer, nullable=False, server_default=text("0"))
    preview_metadata = Column(JSONB, nullable=True)

    render_mode = Column(
        Enum("snapshot", "live", name="feed_render_mode_enum"),
        nullable=False,
        server_default=text("'snapshot'"),
    )
    current_snapshot_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    snapshot_version = Column(Integer, nullable=False, server_default=text("0"))

    __table_args__ = (
        Index("idx_feed_posts_asset", "asset_type", "asset_id"),
        Index("idx_feed_posts_org_visibility", "organization_id", "visibility"),
        Index("idx_feed_posts_project_visibility", "project_id", "visibility"),
    )


class FeedSnapshot(Base):
    """
    Immutable captured payload for a feed publication (snapshot render mode).
    Table: feed_snapshots
    """
    __tablename__ = "feed_snapshots"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    post_id = Column(UUID(as_uuid=True), ForeignKey("feed_posts.id", ondelete="CASCADE"), nullable=False, index=True)
    version = Column(Integer, nullable=False, server_default=text("1"))
    payload = Column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    payload_hash = Column(String(64), nullable=True)
    byte_size = Column(Integer, nullable=False, server_default=text("0"))
    filter_state = Column(JSONB, nullable=True)
    captured_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    created_by = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    thumbnail_url = Column(String(1024), nullable=True)

    __table_args__ = (
        UniqueConstraint("post_id", "version", name="uq_feed_snapshots_post_version"),
        Index("idx_feed_snapshots_post", "post_id"),
    )


class FeedChatDraft(Base):
    """Server-side chat insight publish draft (replaces sessionStorage)."""
    __tablename__ = "feed_chat_drafts"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    conversation_id = Column(String(255), nullable=False)
    message_id = Column(String(255), nullable=False)
    draft = Column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        UniqueConstraint("user_id", "conversation_id", "message_id", name="uq_feed_chat_drafts_user_message"),
    )


class FeedComment(Base):
    """
    Comments on feed posts (threaded via parent_id).
    Table: feed_comments
    """
    __tablename__ = "feed_comments"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    post_id = Column(UUID(as_uuid=True), ForeignKey("feed_posts.id"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    parent_id = Column(UUID(as_uuid=True), ForeignKey("feed_comments.id"), nullable=True)
    content = Column(Text, nullable=False)
    mentions = Column(ARRAY(UUID(as_uuid=True)), nullable=True)
    is_deleted = Column(Boolean, nullable=False, server_default=text("false"))
    deleted_at = Column(DateTime(timezone=True), nullable=True)
    deleted_by = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    moderation_status = Column(String(32), nullable=False, server_default=text("'active'"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    edited_at = Column(DateTime(timezone=True), nullable=True)


class FeedCommentReaction(Base):
    """
    Reactions on individual comments.
    Table: feed_comment_reactions
    """
    __tablename__ = "feed_comment_reactions"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    comment_id = Column(UUID(as_uuid=True), ForeignKey("feed_comments.id"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    reaction = Column(
        Enum("like", "love", "insightful", "applause", "funny", "celebrate", name="comment_reaction_type_enum"),
        nullable=False,
    )
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("comment_id", "user_id", name="uq_feed_comment_reaction_user"),
        Index("idx_feed_comment_reactions_comment", "comment_id"),
    )


class FeedPostAttachment(Base):
    """
    Existing dashboards/charts referenced ("attached") by a feed post - distinct
    from FeedPost.asset_type/asset_id (the post's own primary subject, or a
    synthetic id for a pure-text "post"). A post can reference several of these;
    each is access-checked per-VIEWER at serialization time (service_serialization.py),
    not just once at creation, since a post's own visibility doesn't imply every
    viewer can also see every asset it happens to reference.
    Table: feed_post_attachments
    """
    __tablename__ = "feed_post_attachments"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    post_id = Column(UUID(as_uuid=True), ForeignKey("feed_posts.id", ondelete="CASCADE"), nullable=False, index=True)
    asset_type = Column(Enum("dashboard", "chart", "insight", name="feed_attachment_asset_type_enum"), nullable=False)
    asset_id = Column(UUID(as_uuid=True), nullable=False)
    # The real feed publication that represents this dashboard/chart - created
    # on the fly (same pipeline as "Publish to Feed") the first time it's
    # attached anywhere, and reused after that. Attachments used to link
    # straight into the live dashboards app by (asset_type, asset_id), which
    # depended on that app's own routing/project-context state and had no
    # real preview to show; a publication always renders correctly at
    # /feed/{id} and already has a proper preview/snapshot. Nullable + SET
    # NULL: if the publication is later deleted, the attachment just shows as
    # no longer available rather than taking the whole post down with it.
    referenced_post_id = Column(
        UUID(as_uuid=True), ForeignKey("feed_posts.id", ondelete="SET NULL"), nullable=True, index=True
    )
    position = Column(Integer, nullable=False, server_default=text("0"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("post_id", "asset_type", "asset_id", name="uq_feed_post_attachment"),
        Index("idx_feed_post_attachments_post", "post_id"),
    )


class FeedPostImage(Base):
    """An image uploaded into a feed post (screenshots, photos of a whiteboard...).

    Bytes live in the deployment's object storage (S3 / Azure Blob / PostgreSQL, the same
    backend CSV and knowledge uploads use); this row only holds the key. Uploaded before the
    post exists (post_id NULL, visible only to the uploader), then linked by publish_asset.
    Served through GET /api/feed/images/{id}, which applies the post's own visibility rules.
    Table: feed_post_images
    """
    __tablename__ = "feed_post_images"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    post_id = Column(UUID(as_uuid=True), ForeignKey("feed_posts.id", ondelete="CASCADE"), nullable=True, index=True)
    uploader_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    organization_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    object_key = Column(Text, nullable=False)
    content_type = Column(String(64), nullable=False, server_default=text("'image/webp'"))
    width = Column(Integer, nullable=True)
    height = Column(Integer, nullable=True)
    size_bytes = Column(Integer, nullable=True)
    alt_text = Column(String(300), nullable=True)
    position = Column(Integer, nullable=False, server_default=text("0"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class FeedInteraction(Base):
    """
    Likes/reactions/saves on feed posts.
    Table: feed_interactions
    """
    __tablename__ = "feed_interactions"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    post_id = Column(UUID(as_uuid=True), ForeignKey("feed_posts.id"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    type = Column(
        Enum("like", "love", "insightful", "applause", "funny", "celebrate", "save", name="interaction_type_enum"),
        nullable=False,
    )
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("post_id", "user_id", "type", name="uq_feed_interactions_user_type"),
    )


class FeedAuthorFollow(Base):
    """
    Follow relationships between feed users.
    Table: feed_author_follows
    """
    __tablename__ = "feed_author_follows"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    follower_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    following_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("follower_id", "following_id", name="uq_feed_author_follow"),
        Index("idx_feed_author_follows_follower", "follower_id"),
        Index("idx_feed_author_follows_following", "following_id"),
    )


class FeedEvent(Base):
    """
    Feed event stream (publish/comment/reaction/approval).
    Table: feed_events
    """
    __tablename__ = "feed_events"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    organization_id = Column(UUID(as_uuid=True), *_org_fk(), nullable=True)
    project_id = Column(UUID(as_uuid=True), *_project_fk(), nullable=True)
    post_id = Column(UUID(as_uuid=True), ForeignKey("feed_posts.id"), nullable=False)
    actor_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    target_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    type = Column(
        Enum(
            "publish",
            "comment",
            "reaction",
            "approval",
            "share",
            "save",
            "mention",
            "created",
            "updated",
            "approved",
            "rejected",
            "approval_requested",
            name="event_type_enum",
        ),
        nullable=False,
    )
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    is_read = Column(Boolean, nullable=False, server_default=text("false"))
    event_metadata = Column("metadata", JSONB, nullable=True)


class FeedView(Base):
    """
    View tracking for feed posts.
    Table: feed_views
    """
    __tablename__ = "feed_views"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    post_id = Column(UUID(as_uuid=True), ForeignKey("feed_posts.id"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    viewed_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    session_id = Column(String(255), nullable=True)
    duration_seconds = Column(Integer, nullable=True)
    ip_address = Column(String(64), nullable=True)
    user_agent = Column(Text, nullable=True)
    referrer = Column(Text, nullable=True)
    referral_code = Column(String(100), nullable=True)
    referrer_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


class FeedCollection(Base):
    """
    Collections for saved feed posts.
    Table: feed_collections
    """
    __tablename__ = "feed_collections"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    owner_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    organization_id = Column(UUID(as_uuid=True), *_org_fk(), nullable=True)
    project_id = Column(UUID(as_uuid=True), *_project_fk(), nullable=True)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    is_public = Column(Boolean, nullable=False, server_default=text("false"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())


class FeedCollectionItem(Base):
    """
    Collection items for feed posts.
    Table: feed_collection_items
    """
    __tablename__ = "feed_collection_items"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    collection_id = Column(UUID(as_uuid=True), ForeignKey("feed_collections.id", ondelete="CASCADE"), nullable=False)
    post_id = Column(UUID(as_uuid=True), ForeignKey("feed_posts.id", ondelete="CASCADE"), nullable=False)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("collection_id", "post_id", name="uq_feed_collection_item"),
    )


class FeedNotification(Base):
    """
    Notifications for feed activity (mentions/comments/reactions/shares/approvals).
    Table: feed_notifications
    """
    __tablename__ = "feed_notifications"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    recipient_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    actor_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    post_id = Column(UUID(as_uuid=True), ForeignKey("feed_posts.id"), nullable=True)
    comment_id = Column(UUID(as_uuid=True), ForeignKey("feed_comments.id"), nullable=True)
    type = Column(
        Enum(
            "mention",
            "comment",
            "reaction",
            "share",
            "approval",
            "follow",
            "publish",
            "notice",
            name="notification_type_enum",
        ),
        nullable=False,
    )
    notification_metadata = Column("metadata", JSONB, nullable=True)
    is_read = Column(Boolean, nullable=False, server_default=text("false"))
    read_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class FeedShare(Base):
    """
    Share log for feed posts.
    Table: feed_shares
    """
    __tablename__ = "feed_shares"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    post_id = Column(UUID(as_uuid=True), ForeignKey("feed_posts.id"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    channel = Column(String(64), nullable=True)
    share_metadata = Column("metadata", JSONB, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class FeedDigestSubscription(Base):
    """
    Weekly trending digest email subscriptions for public discover feed.
    Table: feed_digest_subscriptions
    """
    __tablename__ = "feed_digest_subscriptions"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), index=True)
    email = Column(String(320), nullable=False, index=True)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    unsubscribe_token = Column(String(64), nullable=False, unique=True)
    is_active = Column(Boolean, nullable=False, server_default=text("true"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    last_sent_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        UniqueConstraint("email", name="uq_feed_digest_subscriptions_email"),
        Index("idx_feed_digest_subscriptions_active", "is_active"),
    )
