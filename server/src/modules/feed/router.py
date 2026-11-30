"""API routes for social feed."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.edition import is_ee_enabled
from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer, current_user_payload
from src.modules.authentication.helpers import extract_user_payload
from src.modules.feed.schemas import (
    AddCommentRequest,
    AddCommentResponse,
    AddCollectionItemRequest,
    ActivityFeedResponse,
    ApprovalDecisionRequest,
    ApprovalDecisionResponse,
    ApprovalQueueResponse,
    AssetType,
    CreateCollectionRequest,
    DeleteItemResponse,
    DeleteCollectionResponse,
    DeleteCommentResponse,
    FeedCollectionDetail,
    FeedCollectionItem,
    FeedCollectionListResponse,
    FeedFilterOptionsResponse,
    FeedItemResponse,
    FeedResponse,
    FeedScope,
    FeedSidebarResponse,
    FeedSort,
    MarkNotificationReadResponse,
    LeaderboardSortBy,
    LeaderboardTimeRange,
    PublishAssetRequest,
    PublishAssetResponse,
    PublishFromChatRequest,
    UpdateSnapshotRequest,
    ChatFeedDraftRequest,
    ChatFeedDraftResponse,
    ReactCommentRequest,
    ReactCommentResponse,
    ReactRequest,
    ReactResponse,
    FollowAuthorResponse,
    SaveResponse,
    ShareResponse,
    TrackViewRequest,
    TrackViewResponse,
    PublicationLookupResponse,
    PublicAuthorProfileResponse,
    DigestSubscribeRequest,
    DigestSubscribeResponse,
    DigestPreviewResponse,
    DigestSendResponse,
    RemixFeedRequest,
    RemixFeedResponse,
    PublicLeaderboardResponse,
    UpdateCommentRequest,
    UpdateCommentResponse,
    UpdateCollectionItemRequest,
    UpdateCollectionRequest,
    UpdatePostRequest,
    UpdatePostResponse,
    NotificationResponse,
)
from src.modules.feed.service import FeedService

router = APIRouter()


def _normalize_user_payload(token_or_payload: Any) -> Dict[str, Any]:
    if isinstance(token_or_payload, dict):
        return token_or_payload
    if isinstance(token_or_payload, str):
        return extract_user_payload(token_or_payload)
    return {}


@router.get("", response_model=FeedResponse)
async def get_feed(
    scope: FeedScope = Query(default=FeedScope.organization),
    sort: FeedSort = Query(default=FeedSort.recommended),
    tags: Optional[List[str]] = Query(default=None),
    search: Optional[str] = Query(default=None),
    author_id: Optional[str] = Query(default=None, alias="authorId"),
    asset_type: Optional[AssetType] = Query(default=None, alias="assetType"),
    time_window_days: Optional[int] = Query(default=None, ge=1, le=365, alias="timeWindowDays"),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    organization_id: Optional[UUID] = Query(default=None, alias="organizationId"),
    project_id: Optional[UUID] = Query(default=None, alias="projectId"),
    private_project_only: bool = Query(default=False, alias="privateProjectOnly"),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> FeedResponse:
    service = FeedService(db)
    return await service.get_feed(
        scope=scope,
        sort=sort,
        tags=tags,
        search=search,
        author_id=author_id,
        asset_type=asset_type,
        time_window_days=time_window_days,
        limit=limit,
        offset=offset,
        user_payload=_normalize_user_payload(current_user),
        organization_id=organization_id,
        project_id=project_id,
        private_project_only=private_project_only,
    )


@router.get("/public", response_model=FeedResponse)
async def get_public_feed(
    sort: FeedSort = Query(default=FeedSort.recommended),
    tags: Optional[List[str]] = Query(default=None),
    search: Optional[str] = Query(default=None),
    author_id: Optional[str] = Query(default=None, alias="authorId"),
    asset_type: Optional[AssetType] = Query(default=None, alias="assetType"),
    time_window_days: Optional[int] = Query(default=None, ge=1, le=365, alias="timeWindowDays"),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_async_session),
    ) -> FeedResponse:
    service = FeedService(db)
    return await service.get_feed(
        scope=FeedScope.public,
        sort=sort,
        tags=tags,
        search=search,
        author_id=author_id,
        asset_type=asset_type,
        time_window_days=time_window_days,
        limit=limit,
        offset=offset,
        user_payload=None,
    )


@router.get("/public/trending", response_model=FeedResponse)
async def get_public_trending_feed(
    tags: Optional[List[str]] = Query(default=None),
    author_id: Optional[str] = Query(default=None, alias="authorId"),
    asset_type: Optional[AssetType] = Query(default=None, alias="assetType"),
    time_window_days: Optional[int] = Query(default=None, ge=1, le=365, alias="timeWindowDays"),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_async_session),
) -> FeedResponse:
    service = FeedService(db)
    return await service.get_trending_feed(
        scope=FeedScope.public,
        tags=tags,
        author_id=author_id,
        asset_type=asset_type,
        time_window_days=time_window_days,
        limit=limit,
        offset=offset,
        user_payload=None,
    )


@router.get("/trending", response_model=FeedResponse)
async def get_trending_feed(
    scope: FeedScope = Query(default=FeedScope.organization),
    tags: Optional[List[str]] = Query(default=None),
    author_id: Optional[str] = Query(default=None, alias="authorId"),
    asset_type: Optional[AssetType] = Query(default=None, alias="assetType"),
    time_window_days: Optional[int] = Query(default=None, ge=1, le=365, alias="timeWindowDays"),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    organization_id: Optional[UUID] = Query(default=None, alias="organizationId"),
    project_id: Optional[UUID] = Query(default=None, alias="projectId"),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> FeedResponse:
    service = FeedService(db)
    return await service.get_trending_feed(
        scope=scope,
        tags=tags,
        author_id=author_id,
        asset_type=asset_type,
        time_window_days=time_window_days,
        limit=limit,
        offset=offset,
        user_payload=_normalize_user_payload(current_user),
        organization_id=organization_id,
        project_id=project_id,
    )


@router.get("/saved", response_model=FeedResponse)
async def get_saved_feed(
    sort: FeedSort = Query(default=FeedSort.recent),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> FeedResponse:
    service = FeedService(db)
    return await service.get_saved_feed(
        sort=sort,
        limit=limit,
        offset=offset,
        user_payload=_normalize_user_payload(current_user),
    )


@router.get("/commented", response_model=FeedResponse)
async def get_commented_feed(
    sort: FeedSort = Query(default=FeedSort.recent),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> FeedResponse:
    service = FeedService(db)
    return await service.get_commented_feed(
        sort=sort,
        limit=limit,
        offset=offset,
        user_payload=_normalize_user_payload(current_user),
    )


@router.get("/filters", response_model=FeedFilterOptionsResponse)
async def get_feed_filters(
    scope: FeedScope = Query(default=FeedScope.organization),
    organization_id: Optional[UUID] = Query(default=None, alias="organizationId"),
    project_id: Optional[UUID] = Query(default=None, alias="projectId"),
    private_project_only: bool = Query(default=False, alias="privateProjectOnly"),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> FeedFilterOptionsResponse:
    service = FeedService(db)
    return await service.get_filter_options(
        _normalize_user_payload(current_user),
        scope=scope,
        organization_id=organization_id,
        project_id=project_id,
        private_project_only=private_project_only,
    )


@router.get("/sidebar", response_model=FeedSidebarResponse)
async def get_feed_sidebar(
    scope: FeedScope = Query(default=FeedScope.organization),
    organization_id: Optional[UUID] = Query(default=None, alias="organizationId"),
    project_id: Optional[UUID] = Query(default=None, alias="projectId"),
    private_project_only: bool = Query(default=False, alias="privateProjectOnly"),
    time_range: LeaderboardTimeRange = Query(default=LeaderboardTimeRange.week, alias="timeRange"),
    content_type: Optional[AssetType] = Query(default=None, alias="contentType"),
    sort_by: LeaderboardSortBy = Query(default=LeaderboardSortBy.popular, alias="sortBy"),
    leaderboard_limit: int = Query(default=8, ge=3, le=20, alias="leaderboardLimit"),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
    ) -> FeedSidebarResponse:
    service = FeedService(db)
    return await service.get_sidebar_data(
        user_payload=_normalize_user_payload(current_user),
        scope=scope,
        organization_id=organization_id,
        project_id=project_id,
        private_project_only=private_project_only,
        time_range=time_range,
        content_type=content_type,
        sort_by=sort_by,
        leaderboard_limit=leaderboard_limit,
    )


class PublishingPolicy(BaseModel):
    public: Literal["off", "approval", "members"] = "approval"
    expiry_days: Optional[int] = Field(default=None, ge=1, le=3650)
    second_approver: bool = False


async def _org_approver(current_user: Dict[str, Any], db: AsyncSession) -> tuple:
    """(organization id, user id) for an owner or admin; anyone else is refused."""
    from src.modules.feed import publish_policy as policy
    from src.modules.pricing.feature_gate import get_user_organization_id

    service = FeedService(db)
    payload = _normalize_user_payload(current_user)
    user_id = service.resolve_user_id(payload)
    org_id = await get_user_organization_id(str(user_id), db) if user_id else None
    if not org_id:
        raise HTTPException(status_code=403, detail="An organization is required.")
    if str(user_id) not in {str(i) for i in await policy.approvers(db, org_id)}:
        raise HTTPException(status_code=403, detail="Only organization owners and admins can do this.")
    return UUID(str(org_id)), user_id


@router.get("/publishing/policy")
async def get_publishing_policy(current_user: Dict[str, Any] = Depends(JWTCookieBearer()), db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    from src.modules.feed import publish_policy as policy

    org_id, _ = await _org_approver(current_user, db)
    return await policy.get_policy(db, org_id)


@router.put("/publishing/policy")
async def put_publishing_policy(body: PublishingPolicy, current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
                                db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    from src.modules.feed import publish_policy as policy

    org_id, user_id = await _org_approver(current_user, db)
    current = await policy.get_policy(db, org_id)
    if body.second_approver and not current.get("second_approver"):
        from src.modules.pricing.feature_gate import org_entitlement

        allowed, reason = await org_entitlement(str(org_id), db, "compliance")
        if not allowed:
            raise HTTPException(status_code=402, detail={"message": reason, "feature": "compliance", "upgrade_required": True})
    saved = await policy.set_policy(db, org_id, {**current, **body.model_dump()})
    await db.commit()
    await policy.audit("publishing_policy_changed", user_id=user_id, org_id=org_id, resource_type="organization", resource_id=org_id, metadata=saved)
    return saved


@router.post("/publishing/take-down")
async def take_down_public(current_user: Dict[str, Any] = Depends(JWTCookieBearer()), db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    org_id, user_id = await _org_approver(current_user, db)
    return await FeedService(db).take_down_public(org_id, user_id)


@router.post("/publishing/take-down/undo")
async def undo_take_down(current_user: Dict[str, Any] = Depends(JWTCookieBearer()), db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    org_id, user_id = await _org_approver(current_user, db)
    return await FeedService(db).restore_public(org_id, user_id)


@router.get("/approvals/queue", response_model=ApprovalQueueResponse)
async def get_approval_queue(
    organization_id: Optional[UUID] = Query(default=None, alias="organizationId"),
    project_id: Optional[UUID] = Query(default=None, alias="projectId"),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> ApprovalQueueResponse:
    service = FeedService(db)
    return await service.get_approval_queue(
        user_payload=_normalize_user_payload(current_user),
        organization_id=organization_id,
        project_id=project_id,
        limit=limit,
        offset=offset,
    )


@router.post("/approvals/{item_id}/approve", response_model=ApprovalDecisionResponse)
async def approve_feed_item(
    item_id: UUID,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> ApprovalDecisionResponse:
    service = FeedService(db)
    return await service.approve_publication(item_id, _normalize_user_payload(current_user))


@router.post("/approvals/{item_id}/reject", response_model=ApprovalDecisionResponse)
async def reject_feed_item(
    item_id: UUID,
    payload: ApprovalDecisionRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> ApprovalDecisionResponse:
    service = FeedService(db)
    return await service.reject_publication(item_id, payload, _normalize_user_payload(current_user))


@router.get("/notifications", response_model=NotificationResponse)
async def list_notifications(
    unread_only: bool = Query(default=False, alias="unreadOnly"),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> NotificationResponse:
    service = FeedService(db)
    return await service.get_notifications(
        user_payload=_normalize_user_payload(current_user),
        limit=limit,
        offset=offset,
        unread_only=unread_only,
    )


@router.post("/notifications/{notification_id}/read", response_model=MarkNotificationReadResponse)
async def mark_notification_read(
    notification_id: UUID,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> MarkNotificationReadResponse:
    service = FeedService(db)
    return await service.mark_notification_read(notification_id, _normalize_user_payload(current_user))


@router.get("/activity", response_model=ActivityFeedResponse)
async def get_activity_feed(
    organization_id: Optional[UUID] = Query(default=None, alias="organizationId"),
    project_id: Optional[UUID] = Query(default=None, alias="projectId"),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> ActivityFeedResponse:
    service = FeedService(db)
    return await service.get_activity_feed(
        user_payload=_normalize_user_payload(current_user),
        organization_id=organization_id,
        project_id=project_id,
        limit=limit,
        offset=offset,
    )

@router.get("/collections", response_model=FeedCollectionListResponse)
async def list_collections(
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> FeedCollectionListResponse:
    service = FeedService(db)
    return await service.get_collections(_normalize_user_payload(current_user))


@router.post("/collections", response_model=FeedCollectionDetail, status_code=status.HTTP_201_CREATED)
async def create_collection(
    payload: CreateCollectionRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> FeedCollectionDetail:
    service = FeedService(db)
    return await service.create_collection(payload, _normalize_user_payload(current_user))


@router.get("/collections/{collection_id}", response_model=FeedCollectionDetail)
async def get_collection_detail(
    collection_id: UUID,
    current_user: Dict[str, Any] = Depends(current_user_payload),
    db: AsyncSession = Depends(get_async_session),
) -> FeedCollectionDetail:
    service = FeedService(db)
    return await service.get_collection_detail(collection_id, _normalize_user_payload(current_user))


@router.patch("/collections/{collection_id}", response_model=FeedCollectionDetail)
async def update_collection(
    collection_id: UUID,
    payload: UpdateCollectionRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> FeedCollectionDetail:
    service = FeedService(db)
    return await service.update_collection(collection_id, payload, _normalize_user_payload(current_user))


@router.delete("/collections/{collection_id}", response_model=DeleteCollectionResponse)
async def delete_collection(
    collection_id: UUID,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> DeleteCollectionResponse:
    service = FeedService(db)
    return await service.delete_collection(collection_id, _normalize_user_payload(current_user))


@router.post("/collections/{collection_id}/items", response_model=FeedCollectionItem)
async def add_collection_item(
    collection_id: UUID,
    payload: AddCollectionItemRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> FeedCollectionItem:
    service = FeedService(db)
    return await service.add_collection_item(collection_id, payload, _normalize_user_payload(current_user))


@router.patch("/collections/{collection_id}/items/{item_id}", response_model=FeedCollectionItem)
async def update_collection_item(
    collection_id: UUID,
    item_id: UUID,
    payload: UpdateCollectionItemRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> FeedCollectionItem:
    service = FeedService(db)
    return await service.update_collection_item(collection_id, item_id, payload, _normalize_user_payload(current_user))


@router.delete("/collections/{collection_id}/items/{item_id}", response_model=DeleteCollectionResponse)
async def remove_collection_item(
    collection_id: UUID,
    item_id: UUID,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> DeleteCollectionResponse:
    service = FeedService(db)
    return await service.remove_collection_item(collection_id, item_id, _normalize_user_payload(current_user))


@router.post("/images", status_code=status.HTTP_201_CREATED)
async def upload_feed_image(
    request: Request,
    file: UploadFile = File(...),
    alt: Optional[str] = Form(default=None),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Upload an image for a post (PNG/JPEG/WebP/GIF, up to 10 MB). Stored in object storage,
    visible only to you until you publish the post that uses it."""
    from src.modules.feed.image_service import image_url, store_upload

    payload = _normalize_user_payload(current_user)
    service = FeedService(db)
    user_id = service.resolve_user_id(payload)
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in to upload images")
    org_id = request.headers.get("X-Organization-Id") or payload.get("organization_id") or payload.get("org_id")
    raw = await file.read()
    row = await store_upload(db, raw, file.content_type or "", user_id, org_id, alt_text=alt)
    await db.commit()
    return {"id": str(row.id), "url": image_url(row.id), "width": row.width, "height": row.height}


def _image_response(content: bytes) -> Response:
    # private: per-viewer authorisation, so shared caches must not keep it.
    return Response(content=content, media_type="image/webp",
                    headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"})


@router.get("/images/{image_id}")
async def get_feed_image(
    image_id: UUID,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Response:
    from src.modules.feed.image_service import read_image

    service = FeedService(db)
    viewer = service.resolve_user_id(_normalize_user_payload(current_user))
    return _image_response(await read_image(db, image_id, viewer, service._can_view_post))


@router.get("/public/images/{image_id}")
async def get_public_feed_image(image_id: UUID, db: AsyncSession = Depends(get_async_session)) -> Response:
    """Images of approved public posts, for signed-out readers (same rule as /public/{item_id})."""
    from src.modules.feed.image_service import read_image

    service = FeedService(db)
    return _image_response(await read_image(db, image_id, None, service._can_view_post))


@router.post("/publications", response_model=PublishAssetResponse, status_code=status.HTTP_201_CREATED)
async def publish_feed_asset(
    payload: PublishAssetRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> PublishAssetResponse:
    service = FeedService(db)
    return await service.publish_asset(payload, _normalize_user_payload(current_user))


@router.post("/publications/from-chat", response_model=PublishAssetResponse, status_code=status.HTTP_201_CREATED)
async def publish_feed_from_chat(
    payload: PublishFromChatRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> PublishAssetResponse:
    service = FeedService(db)
    return await service.publish_from_chat(payload, _normalize_user_payload(current_user))


@router.post("/publications/{post_id}/snapshots", response_model=PublishAssetResponse)
async def update_feed_publication_snapshot(
    post_id: UUID,
    payload: UpdateSnapshotRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> PublishAssetResponse:
    service = FeedService(db)
    return await service.update_publication_snapshot(post_id, payload, _normalize_user_payload(current_user))


@router.get("/publications/lookup", response_model=PublicationLookupResponse)
async def lookup_feed_publication(
    asset_type: AssetType = Query(..., alias="assetType"),
    asset_id: UUID = Query(..., alias="assetId"),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> PublicationLookupResponse:
    service = FeedService(db)
    return await service.lookup_publication_by_asset(asset_type, asset_id, _normalize_user_payload(current_user))


@router.put("/drafts/chat", response_model=ChatFeedDraftResponse)
async def save_chat_feed_draft(
    payload: ChatFeedDraftRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> ChatFeedDraftResponse:
    service = FeedService(db)
    return await service.save_chat_feed_draft(payload, _normalize_user_payload(current_user))


@router.get("/drafts/chat", response_model=ChatFeedDraftResponse)
async def get_chat_feed_draft(
    conversation_id: str = Query(..., alias="conversationId"),
    message_id: str = Query(..., alias="messageId"),
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> ChatFeedDraftResponse:
    service = FeedService(db)
    return await service.get_chat_feed_draft(conversation_id, message_id, _normalize_user_payload(current_user))


@router.post("/authors/{author_id}/follow", response_model=FollowAuthorResponse)
async def toggle_follow_author(
    author_id: UUID,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> FollowAuthorResponse:
    service = FeedService(db)
    return await service.toggle_follow_author(author_id, _normalize_user_payload(current_user))


@router.delete("/{item_id}", response_model=DeleteItemResponse)
async def delete_feed_item(
    item_id: UUID,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> DeleteItemResponse:
    service = FeedService(db)
    return await service.delete_item(item_id, _normalize_user_payload(current_user))


@router.patch("/{item_id}", response_model=UpdatePostResponse)
async def update_feed_post(
    item_id: UUID,
    payload: UpdatePostRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> UpdatePostResponse:
    service = FeedService(db)
    return await service.update_post(item_id, payload, _normalize_user_payload(current_user))


@router.post("/{item_id}/react", response_model=ReactResponse)
async def react_to_feed_item(
    item_id: UUID,
    payload: ReactRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> ReactResponse:
    service = FeedService(db)
    return await service.react_to_item(item_id, payload, _normalize_user_payload(current_user))


@router.post("/{item_id}/save", response_model=SaveResponse)
async def save_feed_item(
    item_id: UUID,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> SaveResponse:
    service = FeedService(db)
    return await service.toggle_save_item(item_id, _normalize_user_payload(current_user))


@router.post("/{item_id}/share", response_model=ShareResponse)
async def share_feed_item(
    item_id: UUID,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> ShareResponse:
    service = FeedService(db)
    return await service.share_item(item_id, _normalize_user_payload(current_user))


@router.post("/{item_id}/comments", response_model=AddCommentResponse)
async def add_feed_comment(
    item_id: UUID,
    payload: AddCommentRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> AddCommentResponse:
    service = FeedService(db)
    return await service.add_comment(item_id, payload, _normalize_user_payload(current_user))


@router.patch("/{item_id}/comments/{comment_id}", response_model=UpdateCommentResponse)
async def update_feed_comment(
    item_id: UUID,
    comment_id: UUID,
    payload: UpdateCommentRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> UpdateCommentResponse:
    service = FeedService(db)
    return await service.update_comment(item_id, comment_id, payload, _normalize_user_payload(current_user))


@router.delete("/{item_id}/comments/{comment_id}", response_model=DeleteCommentResponse)
async def delete_feed_comment(
    item_id: UUID,
    comment_id: UUID,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> DeleteCommentResponse:
    service = FeedService(db)
    return await service.delete_comment(item_id, comment_id, _normalize_user_payload(current_user))


@router.post("/{item_id}/comments/{comment_id}/react", response_model=ReactCommentResponse)
async def react_to_feed_comment(
    item_id: UUID,
    comment_id: UUID,
    payload: ReactCommentRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> ReactCommentResponse:
    service = FeedService(db)
    return await service.react_to_comment(item_id, comment_id, payload, _normalize_user_payload(current_user))


@router.post("/public/{item_id}/views", response_model=TrackViewResponse)
async def track_public_feed_item_view(
    item_id: UUID,
    payload: TrackViewRequest,
    request: Request,
    current_user: Optional[Dict[str, Any]] = Depends(JWTCookieBearer(auto_error=False)),
    db: AsyncSession = Depends(get_async_session),
) -> TrackViewResponse:
    service = FeedService(db)
    ip_address = request.client.host if request.client else None
    user_agent = request.headers.get("user-agent")
    referrer = request.headers.get("referer")
    user_payload = _normalize_user_payload(current_user) if current_user else None
    return await service.track_view(
        item_id,
        payload,
        user_payload,
        ip_address=ip_address,
        user_agent=user_agent,
        referrer=referrer,
    )


@router.post("/{item_id}/views", response_model=TrackViewResponse)
async def track_feed_item_view(
    item_id: UUID,
    payload: TrackViewRequest,
    request: Request,
    current_user: Optional[Dict[str, Any]] = Depends(JWTCookieBearer(auto_error=False)),
    db: AsyncSession = Depends(get_async_session),
) -> TrackViewResponse:
    service = FeedService(db)
    ip_address = request.client.host if request.client else None
    user_agent = request.headers.get("user-agent")
    referrer = request.headers.get("referer")
    user_payload = _normalize_user_payload(current_user) if current_user else None
    return await service.track_view(
        item_id,
        payload,
        user_payload,
        ip_address=ip_address,
        user_agent=user_agent,
        referrer=referrer,
    )


@router.get("/public/leaderboard", response_model=PublicLeaderboardResponse)
async def get_public_leaderboard(
    time_range: LeaderboardTimeRange = Query(default=LeaderboardTimeRange.week, alias="timeRange"),
    sort_by: LeaderboardSortBy = Query(default=LeaderboardSortBy.popular, alias="sortBy"),
    limit: int = Query(default=8, ge=3, le=20),
    db: AsyncSession = Depends(get_async_session),
) -> PublicLeaderboardResponse:
    service = FeedService(db)
    return await service.get_public_leaderboard(time_range=time_range, sort_by=sort_by, limit=limit)


@router.post("/public/{item_id}/remix", response_model=RemixFeedResponse)
async def remix_public_feed_item(
    item_id: UUID,
    payload: RemixFeedRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> RemixFeedResponse:
    service = FeedService(db)
    return await service.remix_feed_post(
        item_id,
        _normalize_user_payload(current_user),
        project_id=payload.project_id,
        referral_code=payload.referral_code,
    )


@router.post("/{item_id}/remix", response_model=RemixFeedResponse)
async def remix_feed_item(
    item_id: UUID,
    payload: RemixFeedRequest,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> RemixFeedResponse:
    service = FeedService(db)
    return await service.remix_feed_post(
        item_id,
        _normalize_user_payload(current_user),
        project_id=payload.project_id,
        referral_code=payload.referral_code,
    )


@router.get("/public/authors/{username}", response_model=PublicAuthorProfileResponse)
async def get_public_author_profile(
    username: str,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: Optional[Dict[str, Any]] = Depends(JWTCookieBearer(auto_error=False)),
    db: AsyncSession = Depends(get_async_session),
) -> PublicAuthorProfileResponse:
    service = FeedService(db)
    user_payload = _normalize_user_payload(current_user) if current_user else None
    return await service.get_public_author_profile(
        username, limit=limit, offset=offset, user_payload=user_payload
    )


@router.get("/public/digest/preview", response_model=DigestPreviewResponse)
async def get_public_digest_preview(
    period_days: int = Query(default=7, ge=1, le=30, alias="periodDays"),
    limit: int = Query(default=8, ge=1, le=20),
    db: AsyncSession = Depends(get_async_session),
) -> DigestPreviewResponse:
    service = FeedService(db)
    return await service.get_digest_preview(period_days=period_days, limit=limit)


@router.post("/public/digest/subscribe", response_model=DigestSubscribeResponse)
async def subscribe_public_digest(
    payload: DigestSubscribeRequest,
    current_user: Optional[Dict[str, Any]] = Depends(JWTCookieBearer(auto_error=False)),
    db: AsyncSession = Depends(get_async_session),
) -> DigestSubscribeResponse:
    service = FeedService(db)
    user_payload = _normalize_user_payload(current_user) if current_user else None
    return await service.subscribe_digest(payload.email, user_payload)


@router.post("/public/digest/unsubscribe", response_model=DigestSubscribeResponse)
async def unsubscribe_public_digest(
    token: str = Query(..., min_length=8),
    db: AsyncSession = Depends(get_async_session),
) -> DigestSubscribeResponse:
    service = FeedService(db)
    return await service.unsubscribe_digest(token)


@router.post("/public/digest/send", response_model=DigestSendResponse)
async def send_public_digest(
    cron_secret: Optional[str] = Query(default=None, alias="cronSecret"),
    x_cron_secret: Optional[str] = Header(default=None, alias="X-Cron-Secret"),
    db: AsyncSession = Depends(get_async_session),
) -> DigestSendResponse:
    """Cron hook: set FEED_DIGEST_CRON_SECRET and call weekly with the X-Cron-Secret header. ?cronSecret=… still works
    for existing jobs, but a query string ends up in access logs and proxies; the header doesn't."""
    service = FeedService(db)
    return await service.send_digest_emails(cron_secret=x_cron_secret or cron_secret)


@router.get("/public/{item_id}", response_model=FeedItemResponse)
async def get_public_feed_item_detail(
    item_id: UUID,
    db: AsyncSession = Depends(get_async_session),
) -> FeedItemResponse:
    """Anonymous-safe detail for approved public posts."""
    service = FeedService(db)
    item = await service.get_public_item_by_id(item_id)
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Feed item not found")
    return item


@router.get("/{item_id}", response_model=FeedItemResponse)
async def get_feed_item_detail(
    item_id: UUID,
    current_user: Dict[str, Any] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    service = FeedService(db)
    item = await service.get_item_by_id(item_id, _normalize_user_payload(current_user))
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Feed item not found")
    return item
