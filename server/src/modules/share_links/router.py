"""Share links: set one up from the app, and open one from anywhere."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional, Union
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer, get_current_user
from src.modules.feed import publish_policy as policy
from src.modules.pricing.feature_gate import get_user_organization_id
from src.modules.share_links import service as S
from src.modules.share_links.models import ShareLink

router = APIRouter()


class LinkBody(BaseModel):
    kind: Literal["chart", "dashboard", "session", "doc", "slides", "video", "picture", "app", "skill"]
    resource_id: UUID
    title: str = Field(default="", max_length=300)
    access: Literal["organization", "public"]
    live_data: bool = False
    discoverable: bool = False
    expires_in_days: Optional[int] = Field(default=None, ge=1, le=3650)
    password: Optional[str] = Field(default=None, min_length=4, max_length=72)
    clear_password: bool = False
    allowed_domains: List[str] = Field(default_factory=list, max_length=50)
    snapshot: Optional[Dict[str, Any]] = None


class OpenBody(BaseModel):
    password: Optional[str] = Field(default=None, max_length=72)
    parent_origin: str = ""


class ClaimReferralBody(BaseModel):
    referral_code: str = Field(..., min_length=3, max_length=24)
    source_slug: Optional[str] = Field(default=None, max_length=16)


def _user_id(token: Union[str, dict]) -> str:
    payload = token if isinstance(token, dict) else {}
    user_id = payload.get("id") or payload.get("sub") or payload.get("user_id")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in to do this.")
    return str(user_id)


async def _may_share(db: AsyncSession, kind: str, resource_id: str, user_id: str, token: Any) -> None:
    if kind not in S.KINDS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unsupported share kind: {kind}")
    if kind in ("chart", "dashboard"):
        from src.modules.embed.router import _require_resource_access

        await _require_resource_access(db, resource_id, [kind], user_id)
        if kind == "dashboard":
            from src.modules.dashboards.permissions import enforce_publish_owner_edit

            await enforce_publish_owner_edit(db, UUID(resource_id), token)
        return
    org_id = await get_user_organization_id(user_id, db)
    if kind in ("doc", "slides", "video", "picture"):
        from src.modules.office_files.models import OfficeFile

        item = await db.get(OfficeFile, UUID(resource_id))
        if item is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")
        owner_id = str(getattr(item, "owner_id", None) or getattr(item, "user_id", None) or "")
        item_org = str(getattr(item, "organization_id", None) or "")
        if owner_id != user_id and (not org_id or item_org != str(org_id)):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You cannot share this file.")
        return
    if kind == "session":
        from src.core.edition import is_ee_enabled

        if is_ee_enabled():
            from src.modules.agent.models import AgentRun

            run = await db.get(AgentRun, UUID(resource_id))
            if run is not None and str(getattr(run, "user_id", "")) != user_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only share your own sessions.")
        return
    if kind == "skill":
        from src.core.edition import is_ee_enabled

        if is_ee_enabled():
            from src.modules.agent.models import AgentSkill

            skill = await db.get(AgentSkill, UUID(resource_id))
            if skill is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Skill not found")
            if str(skill.owner_id) != user_id and (not org_id or str(getattr(skill, "organization_id", "") or "") != str(org_id)):
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You cannot share this skill.")
        return


async def _link_for_owner(db: AsyncSession, link_id: str, user_id: str, org_id: Optional[str]) -> ShareLink:
    link = await db.get(ShareLink, UUID(link_id))
    approver = bool(org_id) and user_id in {str(i) for i in await policy.approvers(db, org_id)}
    if link is None or (str(link.created_by) != user_id and not approver):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Link not found")
    return link


@router.get("")
async def get_link(kind: str, resource_id: UUID, token: Union[str, dict] = Depends(JWTCookieBearer()),
                   db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    user_id = _user_id(token)
    await _may_share(db, kind, str(resource_id), user_id, token)
    link = await S.find(db, kind, str(resource_id))
    return {"link": await _with_review(db, link, user_id) if link else None}


@router.put("")
async def save_link(body: LinkBody, token: Union[str, dict] = Depends(JWTCookieBearer()),
                    db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    user_id = _user_id(token)
    await _may_share(db, body.kind, str(body.resource_id), user_id, token)
    org_id = await get_user_organization_id(user_id, db)
    link = await S.save(db, kind=body.kind, resource_id=str(body.resource_id), org_id=str(org_id) if org_id else None,
                        user_id=user_id, title=body.title, access=body.access, live_data=body.live_data,
                        expires_in_days=body.expires_in_days, password=body.password,
                        clear_password=body.clear_password, allowed_domains=body.allowed_domains,
                        discoverable=body.discoverable, snapshot=body.snapshot)
    return {"link": await _with_review(db, link, user_id)}


@router.post("/{link_id}/off")
async def turn_off(link_id: str, token: Union[str, dict] = Depends(JWTCookieBearer()),
                   db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    user_id = _user_id(token)
    org_id = await get_user_organization_id(user_id, db)
    link = await _link_for_owner(db, link_id, user_id, str(org_id) if org_id else None)
    link.status = "off"
    await db.commit()
    await policy.audit("share_link_off", user_id=user_id, org_id=org_id, resource_type=link.kind, resource_id=str(link.resource_id))
    return {"link": S.to_dict(link)}


@router.post("/{link_id}/on")
async def turn_on(link_id: str, token: Union[str, dict] = Depends(JWTCookieBearer()),
                  db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Undo for turning a link off: it goes through the rules again, as it would if new."""
    user_id = _user_id(token)
    org_id = await get_user_organization_id(user_id, db)
    link = await _link_for_owner(db, link_id, user_id, str(org_id) if org_id else None)
    link.status = "active" if link.access == "organization" else await S._public_state(
        db, str(org_id) if org_id else None, user_id, link.title or "")
    await db.commit()
    return {"link": S.to_dict(link)}


async def _approver_org(token: Union[str, dict], db: AsyncSession) -> tuple:
    user_id = _user_id(token)
    org_id = await get_user_organization_id(user_id, db)
    if not org_id or user_id not in {str(i) for i in await policy.approvers(db, org_id)}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only organization owners and admins can do this.")
    return str(org_id), user_id


@router.get("/organization")
async def organization_links(token: Union[str, dict] = Depends(JWTCookieBearer()),
                             db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Every link that is on or waiting, for owners and admins (Settings › Publishing)."""
    org_id, user_id = await _approver_org(token, db)
    rows = (await db.execute(select(ShareLink).where(
        ShareLink.organization_id == UUID(org_id), ShareLink.status != "off",
    ).order_by((ShareLink.status == "pending").desc(), ShareLink.updated_at.desc()).limit(200))).scalars().all()
    return {"links": [await _with_review(db, r, user_id) for r in rows]}


async def _with_review(db: AsyncSession, link: ShareLink, user_id: str) -> Dict[str, Any]:
    return {**S.to_dict(link), "review": await S.review_of(db, link, user_id)}


class Decision(BaseModel):
    note: str = Field(default="", max_length=300)


async def _decide(link_id: str, token: Union[str, dict], db: AsyncSession, *, approved: bool, note: str = "") -> Dict[str, Any]:
    org_id, user_id = await _approver_org(token, db)
    link = await db.get(ShareLink, UUID(link_id))
    if link is None or str(link.organization_id) != org_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Link not found")
    await S.decide(db, link, user_id, approved=approved, note=note)
    return {"link": S.to_dict(link)}


@router.post("/{link_id}/approve")
async def approve(link_id: str, token: Union[str, dict] = Depends(JWTCookieBearer()),
                  db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    return await _decide(link_id, token, db, approved=True)


@router.post("/{link_id}/decline")
async def decline(link_id: str, body: Decision, token: Union[str, dict] = Depends(JWTCookieBearer()),
                  db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    return await _decide(link_id, token, db, approved=False, note=body.note)


@router.post("/open/{slug}")
async def open_link(slug: str, body: OpenBody, request: Request, response: Response,
                    db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """No sign-in needed for public links; organization links check who is asking."""
    try:
        viewer: Optional[Dict[str, Any]] = await get_current_user(request)
    except HTTPException:
        viewer = None
    from src.core import tenant_scope

    # The link decides who may open it (public, or the organization's own people: checked in open_link), not the
    # viewer's organizations: a signed-in person from elsewhere opening a public link must see what it shares.
    tenant_scope.elevate("share link")
    client_ip = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip() or (request.client.host if request.client else "")
    result = await S.open_link(
        db, slug, password=body.password, parent_origin=body.parent_origin.strip(), viewer=viewer, client_ip=client_ip)
    csp = S.frame_ancestors_header(result.get("allowed_domains") or [])
    if csp:
        response.headers["Content-Security-Policy"] = csp
    return result


@router.get("/discover")
async def discover(kind: Optional[str] = None, limit: int = 24,
                   db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Opt-in public gallery of approved, discoverable shared artifacts (dashboards, sessions, skills, media)."""
    from src.core import tenant_scope

    tenant_scope.elevate("discover share links")
    return {"items": await S.discover_links(db, kind=kind, limit=limit)}


@router.get("/referral/me")
async def my_referral(token: Union[str, dict] = Depends(JWTCookieBearer()),
                      db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Current user's personal referral code, shareable invite path, and referral stats."""
    return await S.referral_summary(db, _user_id(token))


@router.post("/referral/claim")
async def claim_referral(body: ClaimReferralBody, token: Union[str, dict] = Depends(JWTCookieBearer()),
                         db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Attribute the signed-in user's signup to a personal referral code (idempotent; blocks self-referral)."""
    from src.core import tenant_scope

    tenant_scope.elevate("claim referral")
    result = await S.record_referral_signup(
        db, referral_code=body.referral_code, referred_user_id=_user_id(token), source_slug=body.source_slug)
    return result or {"attributed": False}
