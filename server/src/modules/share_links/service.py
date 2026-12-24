"""Short links: who may open them, what they show, and keeping saved data fresh without live queries.

A link is a random slug held here, so it says nothing about what it opens and can be turned off,
limited or changed without replacing what people already have. Public links go through the same
policy, approval and audit as anything else leaving the organization.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
import secrets
import string
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import urlsplit

from fastapi import HTTPException, status
from passlib.context import CryptContext
from sqlalchemy import desc, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.edition import is_ee_enabled
from src.core.redaction import scrub_text
from src.db.session import async_session
from src.modules.feed import publish_policy as policy
from src.modules.share_links.models import ReferralAttribution, ShareLink

logger = logging.getLogger(__name__)

SLUG_ALPHABET = string.ascii_letters + string.digits
SLUG_LENGTH = 10  # about 59 bits: unguessable, and short enough to read out
SAVED_DATA_MAX_AGE = timedelta(hours=1)
LIVE_SESSION_MINUTES = 60
KINDS = ("chart", "dashboard", "session", "doc", "slides", "video", "picture", "app", "skill")
LIVE_EMBED_KINDS = ("chart", "dashboard")
# Data a viewer sees is kept; how it was fetched stays inside the organization.
PRIVATE_WIDGET_FIELDS = ("chartQuery", "dataSourceId", "query", "sql", "connection_config")
# Widgets that show without data.
STATIC_WIDGETS = ("text", "image", "divider", "heading", "spacer")
_SECRET_KEY_RE = re.compile(r"(pass(word)?|secret|token|api[_-]?key|authorization|cookie|credential|dsn)", re.I)
_INTERNAL_NOTE_PREFIXES = ("[Note from Aicser]", "[Notes on the work so far]")
REFERRAL_REWARD_CREDITS = 25.0
# A referral is claimed by the sign-up flow: an account older than this wasn't brought in by the link.
REFERRAL_CLAIM_WINDOW = timedelta(days=7)

_KIND_CTA: Dict[str, Dict[str, str]] = {
    "session": {"label": "Run a similar analysis on your data", "action": "try_session"},
    "skill": {"label": "Clone this Skill in Aicser", "action": "clone_skill"},
    "doc": {"label": "Create your own report with Aicser", "action": "create_doc"},
    "slides": {"label": "Build a deck like this with Aicser", "action": "create_slides"},
    "video": {"label": "Make an AI video like this", "action": "create_video"},
    "picture": {"label": "Create visuals with Aicser", "action": "create_picture"},
    "app": {"label": "Launch an interactive app in Aicser", "action": "create_app"},
    "chart": {"label": "Explore & build charts with Aicser", "action": "create_chart"},
    "dashboard": {"label": "Build live dashboards with Aicser", "action": "create_dashboard"},
}

_passwords = CryptContext(schemes=["bcrypt"], deprecated="auto")
_refreshing: set = set()
# Password brute-force limiter. Per address and link, so one machine can't guess quickly; and per link from
# everywhere, so many machines can't guess one link slowly. Counters live in Redis (shared by every server, expiring
# by themselves); without Redis, in this process only: (key) -> [epoch_seconds, ...], pruned as it grows.
_PASSWORD_FAILS: Dict[str, List[float]] = {}
_PASSWORD_FAILS_MAX_KEYS = 10_000
PASSWORD_MAX_ATTEMPTS = 8
PASSWORD_MAX_ATTEMPTS_PER_LINK = 50
PASSWORD_WINDOW_SECONDS = 900


def _password_keys(client_ip: str, slug: str) -> List[tuple]:
    keys = [(f"share_link_pw:{slug}", PASSWORD_MAX_ATTEMPTS_PER_LINK)]
    if client_ip:
        keys.append((f"share_link_pw:{slug}|{client_ip}", PASSWORD_MAX_ATTEMPTS))
    return keys


def _redis():
    from src.shared.middleware.rate_limiter import _get_redis

    return _get_redis()


def _local_recent(key: str, now: float) -> List[float]:
    recent = [t for t in _PASSWORD_FAILS.get(key, ()) if now - t < PASSWORD_WINDOW_SECONDS]
    if recent:
        _PASSWORD_FAILS[key] = recent
    else:
        _PASSWORD_FAILS.pop(key, None)
    return recent


def _prune_local(now: float) -> None:
    if len(_PASSWORD_FAILS) < _PASSWORD_FAILS_MAX_KEYS:
        return
    for key in list(_PASSWORD_FAILS):
        _local_recent(key, now)
    # Still full of recent failures: forget the ones that stopped longest ago.
    overflow = len(_PASSWORD_FAILS) - _PASSWORD_FAILS_MAX_KEYS + 1
    if overflow > 0:
        for key in sorted(_PASSWORD_FAILS, key=lambda k: _PASSWORD_FAILS[k][-1])[:overflow]:
            _PASSWORD_FAILS.pop(key, None)


async def _failures(key: str) -> int:
    r = _redis()
    if r is not None:
        try:
            return int(await r.get(key) or 0)
        except Exception:  # noqa: BLE001 - fall back to this process
            pass
    return len(_local_recent(key, _now().timestamp()))


async def _check_password_rate_limit(client_ip: str, slug: str) -> None:
    for key, limit in _password_keys(client_ip, slug):
        if await _failures(key) >= limit:
            raise _refuse("Too many password attempts. Please try again later.", status.HTTP_429_TOO_MANY_REQUESTS)


async def _record_password_failure(client_ip: str, slug: str) -> None:
    r = _redis()
    for key, _ in _password_keys(client_ip, slug):
        if r is not None:
            try:
                if await r.incr(key) == 1:
                    await r.expire(key, PASSWORD_WINDOW_SECONDS)
                continue
            except Exception:  # noqa: BLE001
                pass
        now = _now().timestamp()
        _prune_local(now)
        _PASSWORD_FAILS.setdefault(key, []).append(now)


async def _clear_password_failures(client_ip: str, slug: str) -> None:
    """The right password clears this address's count. The link's own count stays: whoever knows the password
    opening it must not reset the guesses everyone else has made."""
    if not client_ip:
        return
    key = f"share_link_pw:{slug}|{client_ip}"
    r = _redis()
    if r is not None:
        try:
            await r.delete(key)
            return
        except Exception:  # noqa: BLE001
            pass
    _PASSWORD_FAILS.pop(key, None)


def frame_ancestors_header(allowed_domains: List[str]) -> Optional[str]:
    """Build a strict Content-Security-Policy frame-ancestors header for allowed embed domains."""
    cleaned = [d.strip().lower() for d in (allowed_domains or []) if d and d.strip()]
    if not cleaned:
        return None
    origins = ["'self'"]
    for d in cleaned:
        if d.startswith(("http://", "https://")):
            origins.append(d)
        else:
            origins.append(f"https://{d}")
    return f"frame-ancestors {' '.join(dict.fromkeys(origins))}"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def new_slug() -> str:
    return "".join(secrets.choice(SLUG_ALPHABET) for _ in range(SLUG_LENGTH))


def _close_empty_rows(layout: List[Dict[str, Any]]) -> Dict[str, int]:
    """New top row per widget id, with rows nothing occupies removed."""
    used = sorted({row for item in layout for row in range(int(item.get("y") or 0),
                                                           int(item.get("y") or 0) + int(item.get("h") or 1))})
    new_row = {row: i for i, row in enumerate(used)}
    return {str(item.get("i")): new_row[int(item.get("y") or 0)] for item in layout}


def same_site_path(url: Optional[str]) -> Optional[str]:
    """The viewer is already on the app, whatever address it was reached by: no host to get wrong."""
    if not url:
        return None
    parts = urlsplit(url)
    return f"{parts.path}?{parts.query}" if parts.query else parts.path


def referral_code_for_user(user_id: Any) -> str:
    """Deterministic, privacy-safe personal referral code (never exposes raw user UUID)."""
    digest = hashlib.sha256(f"aicser-ref:{user_id}".encode("utf-8")).hexdigest()[:10]
    return f"r_{digest}"


def cta_for_kind(kind: str) -> Dict[str, str]:
    return dict(_KIND_CTA.get(kind, _KIND_CTA["dashboard"]))


def _strip_private(value: Any, depth: int = 0) -> Any:
    """Recursively strip secrets, raw SQL, internal query fields, and literal secrets/PII from public snapshots."""
    if depth > 6:
        return None
    if isinstance(value, dict):
        out: Dict[str, Any] = {}
        for k, v in value.items():
            key = str(k)
            if key in PRIVATE_WIDGET_FIELDS or _SECRET_KEY_RE.search(key):
                continue
            out[key] = _strip_private(v, depth + 1)
        return out
    if isinstance(value, list):
        return [_strip_private(item, depth + 1) for item in value[:200]]
    if isinstance(value, str):
        return scrub_text(value, scrub_pii=True)
    return value


def redact_session_snapshot(payload: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Public-safe snapshot of an Ask conversation or Agent run.

    Strips internal Aicser system notes, raw SQL/tool traces, secrets, PII, and raw internal IDs, keeping
    only clean user prompts, verified assistant answers, and high-level artifact summaries.
    """
    if not isinstance(payload, dict):
        return None
    raw_messages = payload.get("messages") or []
    clean_messages: List[Dict[str, Any]] = []
    for msg in raw_messages:
        if not isinstance(msg, dict):
            continue
        role = str(msg.get("role") or "").lower()
        if role not in ("user", "assistant"):
            continue
        text = str(msg.get("content") or "").strip()
        if not text or text.startswith(_INTERNAL_NOTE_PREFIXES):
            continue
        clean_messages.append({"role": role, "content": scrub_text(text[:8000], scrub_pii=True)})
    artifacts = []
    for art in (payload.get("artifacts") or [])[:20]:
        if isinstance(art, dict):
            artifacts.append({
                k: v for k, v in _strip_private(art).items()
                if k in ("title", "kind", "type", "summary", "chartType", "chartData")
            })
    goal_raw = str(payload.get("goal") or "")[:1000]
    summary_raw = str(payload.get("summary") or "")[:4000]
    return {
        "kind": "session",
        "goal": scrub_text(goal_raw, scrub_pii=True) or None,
        "summary": scrub_text(summary_raw, scrub_pii=True) or None,
        "messages": clean_messages[-40:],
        "artifacts": artifacts,
    }


def public_snapshot(payload: Optional[Dict[str, Any]], *, kind: str = "dashboard") -> Optional[Dict[str, Any]]:
    """A saved snapshot as it may leave the organization: numbers/content without internal queries or secrets."""
    if not payload:
        return None
    if kind == "session":
        return redact_session_snapshot(payload)
    if kind not in LIVE_EMBED_KINDS:
        return _strip_private(payload)
    visuals = payload.get("visuals") or {}
    widgets = [{k: v for k, v in w.items() if k not in PRIVATE_WIDGET_FIELDS}
               for w in visuals.get("widgets") or []
               if isinstance(w, dict) and (w.get("chartData") or w.get("chartType") in STATIC_WIDGETS)]
    kept = {str(w.get("id")) for w in widgets}
    layout = [item for item in visuals.get("layout") or [] if str(item.get("i")) in kept]
    rows = _close_empty_rows(layout)
    layout = [{**item, "y": rows[str(item.get("i"))]} for item in layout]
    widgets = [{**w, "layout": {**w["layout"], "y": rows[str(w.get("id"))]}}
               if isinstance(w.get("layout"), dict) and str(w.get("id")) in rows else w for w in widgets]
    return {**payload, "visuals": {**visuals, "widgets": widgets, "layout": layout}, "provenance": {}}


def to_dict(link: ShareLink) -> Dict[str, Any]:
    ref = link.referral_code or referral_code_for_user(link.created_by)
    share_path = f"/s/{link.slug}?ref={ref}" if link.access == "public" else f"/s/{link.slug}"
    embed_path = f"/s/{link.slug}?embed=1"
    return {
        "id": str(link.id), "slug": link.slug, "kind": link.kind, "resource_id": str(link.resource_id),
        "title": link.title, "access": link.access, "status": link.status, "live_data": bool(link.live_data),
        "discoverable": bool(getattr(link, "discoverable", False)),
        "referral_code": ref if link.access == "public" else None,
        "share_path": share_path,
        "embed_html": f'<iframe src="{embed_path}" title="{(link.title or "Aicser").replace(chr(34), "")}" style="border:0;width:100%;height:600px" loading="lazy"></iframe>',
        "cta": cta_for_kind(link.kind),
        "expires_at": link.expires_at.isoformat() if link.expires_at else None,
        "has_password": bool(link.password_hash), "allowed_domains": list(link.allowed_domains or []),
        "view_count": int(link.view_count or 0),
        "last_viewed_at": link.last_viewed_at.isoformat() if link.last_viewed_at else None,
        "snapshot_at": link.snapshot_at.isoformat() if link.snapshot_at else None,
    }


async def find(db: AsyncSession, kind: str, resource_id: str) -> Optional[ShareLink]:
    return (await db.execute(select(ShareLink).where(
        ShareLink.kind == kind, ShareLink.resource_id == uuid.UUID(str(resource_id))))).scalars().first()


async def _public_state(db: AsyncSession, org_id: Optional[str], user_id: str, title: str) -> str:
    """What the organization's rules make of a public link: active, pending, or refused."""
    await policy.require_outside_sharing(db, org_id)
    rules = await policy.get_policy(db, org_id) if org_id else {}
    ids = await policy.approvers(db, org_id) if org_id else []
    decision, _ = policy.public_decision(
        mode=rules.get("public") or "approval", is_approver=str(user_id) in {str(i) for i in ids},
        other_approvers=policy.approvers_other_than(ids, user_id), has_org=bool(org_id),
        personal_data=policy.personal_data_found(title), second_approver=bool(rules.get("second_approver")))
    if decision == "refused":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=policy.OUTSIDE_SHARING_OFF)
    return "active" if decision == "approved" else "pending"


async def save(db: AsyncSession, *, kind: str, resource_id: str, org_id: Optional[str], user_id: str, title: str,
               access: str, live_data: bool, expires_in_days: Optional[int], password: Optional[str],
               clear_password: bool, allowed_domains: List[str], discoverable: bool = False,
               snapshot: Optional[Dict[str, Any]] = None) -> ShareLink:
    """Creates the link, or changes it: the address stays the same however it is set."""
    link = await find(db, kind, resource_id)
    if link is not None and str(link.created_by) != str(user_id):
        # Someone else's link: only an owner or admin of its organization may change it.
        approver = bool(org_id) and str(link.organization_id or "") == str(org_id) and \
            str(user_id) in {str(i) for i in await policy.approvers(db, org_id)}
        if not approver:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                                detail="Someone else set up this link. Ask them, or an organization owner or admin, to change it.")
    if link is None:
        link = ShareLink(slug=new_slug(), kind=kind, resource_id=uuid.UUID(str(resource_id)),
                         organization_id=uuid.UUID(str(org_id)) if org_id else None,
                         created_by=uuid.UUID(str(user_id)),
                         referral_code=referral_code_for_user(user_id))
        db.add(link)
    link.title = title[:300]
    link.access = access
    link.live_data = bool(live_data) if kind in LIVE_EMBED_KINDS else False
    link.discoverable = bool(discoverable) and access == "public" and not password
    if not link.referral_code:
        link.referral_code = referral_code_for_user(user_id)
    link.allowed_domains = [d.strip().lower() for d in allowed_domains if d.strip()]
    link.expires_at = _now() + timedelta(days=expires_in_days) if expires_in_days else None
    if clear_password:
        link.password_hash = None
    elif password:
        link.password_hash = await asyncio.to_thread(_passwords.hash, password)
        link.discoverable = False
    if snapshot is not None:
        link.snapshot = public_snapshot(snapshot, kind=kind)
        link.snapshot_at = _now()
    link.status = "active" if access == "organization" else await _public_state(db, org_id, user_id, title)
    await db.commit()
    await db.refresh(link)
    await policy.audit("share_link_saved", user_id=user_id, org_id=org_id, resource_type=kind, resource_id=resource_id,
                       metadata={"access": access, "status": link.status, "live_data": link.live_data,
                                 "discoverable": link.discoverable})
    if link.status == "pending" and org_id:
        await ask_approvers(db, link, user_id)
    return link


REVIEW_PATH = "/settings?tab=publishing"


def _notice(link: ShareLink, state: str) -> Dict[str, Any]:
    return {"kind": "share_link", "state": state, "link_id": str(link.id), "title": link.title or "A shared link",
            "href": REVIEW_PATH if state == "waiting" else f"/s/{link.slug}"}


async def ask_approvers(db: AsyncSession, link: ShareLink, requester_id: Any, *, reminder: bool = False) -> None:
    """Tell the people who can act, in the app and by email, with a link that goes straight there."""
    from src.core.config import settings as app_settings

    others = [i for i in await policy.approvers(db, link.organization_id) if str(i) != str(requester_id)]
    if not reminder:
        await policy.notify_people(db, others, actor_id=requester_id, metadata=_notice(link, "waiting"))
        await db.commit()
    await policy.email_approvers(db, others, link.title or "A shared link",
                                 f"{app_settings.FRONTEND_URL}{REVIEW_PATH}", reminder=reminder)


async def review_of(db: AsyncSession, link: ShareLink, user_id: str) -> Optional[Dict[str, Any]]:
    """For a waiting link: can this person act, and if not, who can."""
    if link.status != "pending" or not link.organization_id:
        return None
    ids = await policy.approvers(db, link.organization_id)
    rules = await policy.get_policy(db, link.organization_id)
    allowed, reason = policy.may_review(user_id=user_id, requester_id=link.created_by, approver_ids=ids,
                                        second_approver=bool(rules.get("second_approver")))
    return {"can_approve": allowed, "blocked_reason": reason,
            "approvers": await policy.approver_names(db, ids, leave_out=link.created_by)}


async def decide(db: AsyncSession, link: ShareLink, user_id: str, *, approved: bool, note: str = "") -> None:
    """Approve or decline a waiting link, and tell whoever asked."""
    org_id = str(link.organization_id)
    review = await review_of(db, link, user_id)
    if review is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This link is no longer waiting for approval.")
    if not review["can_approve"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail=("Your organization asks someone else to approve your own links."
                                    if review["blocked_reason"] == "own_work" else "Only organization owners and admins can do this."))
    if approved:
        await policy.require_outside_sharing(db, org_id)
    link.status = "active" if approved else "off"
    await policy.notify_people(db, [link.created_by], actor_id=user_id,
                               metadata={**_notice(link, "approved" if approved else "declined"), "note": note[:300]})
    await db.commit()
    await policy.audit("share_link_approved" if approved else "share_link_declined", user_id=user_id, org_id=org_id,
                       resource_type=link.kind, resource_id=str(link.resource_id), metadata={"note": note[:300]})


async def remind_waiting(db: AsyncSession) -> int:
    """Cron: a link waiting a day gets one reminder."""
    rows = (await db.execute(select(ShareLink).where(
        ShareLink.status == "pending", ShareLink.reminded_at.is_(None),
        ShareLink.updated_at <= _now() - timedelta(hours=24)))).scalars().all()
    for link in rows:
        link.reminded_at = _now()
        await ask_approvers(db, link, link.created_by, reminder=True)
    await db.commit()
    return len(rows)


async def _build_snapshot(db: AsyncSession, link: ShareLink) -> Optional[Dict[str, Any]]:
    if link.kind in LIVE_EMBED_KINDS:
        from src.modules.feed.snapshot_utils import build_snapshot_payload_from_live_asset

        return await build_snapshot_payload_from_live_asset(
            db, link.kind, link.resource_id, link.created_by, title=link.title or "")

    if link.kind in ("doc", "slides", "video", "picture"):
        from src.modules.office_files.models import OfficeFile

        item = await db.get(OfficeFile, link.resource_id)
        if item is None:
            return None
        return {
            "kind": link.kind,
            "title": link.title or getattr(item, "title", None) or getattr(item, "name", ""),
            "file_type": getattr(item, "file_type", link.kind),
            "mime_type": getattr(item, "mime_type", None),
            "summary": getattr(item, "description", None) or getattr(item, "summary", None),
            "preview_url": getattr(item, "preview_url", None),
        }

    if link.kind == "session" and is_ee_enabled():
        from src.modules.agent.models import AgentRun

        run = await db.get(AgentRun, link.resource_id)
        if run is None:
            return None
        return redact_session_snapshot({
            "goal": getattr(run, "goal", ""),
            "summary": (getattr(run, "result", None) or {}).get("answer") if isinstance(getattr(run, "result", None), dict) else None,
            "messages": getattr(run, "messages", None) or [],
        })

    if link.kind == "skill" and is_ee_enabled():
        from src.modules.agent.models import AgentSkill

        skill = await db.get(AgentSkill, link.resource_id)
        if skill is None:
            return None
        return {
            "kind": "skill",
            "name": skill.name,
            "description": skill.description,
            "pack": skill.pack,
            "playbook": skill.playbook,
            "inputs": list(skill.inputs or []),
            "instructions": skill.instructions,
            "version": skill.version,
        }

    return link.snapshot


async def _refresh_in_background(link_id: uuid.UUID) -> None:
    """The viewer already has the saved data; the next one gets the fresher copy."""
    if link_id in _refreshing:
        return
    _refreshing.add(link_id)
    try:
        async with async_session() as db:
            link = await db.get(ShareLink, link_id)
            payload = await _build_snapshot(db, link) if link else None
            if payload:
                link.snapshot, link.snapshot_at = payload, _now()
                await db.commit()
    except Exception as exc:  # noqa: BLE001 - the saved copy keeps showing
        logger.warning("Share link %s not refreshed: %s", link_id, exc)
    finally:
        _refreshing.discard(link_id)


def _refuse(detail: str, code: int = status.HTTP_404_NOT_FOUND) -> HTTPException:
    return HTTPException(status_code=code, detail=detail)


async def open_link(db: AsyncSession, slug: str, *, password: Optional[str], parent_origin: str,
                    viewer: Optional[Dict[str, Any]], client_ip: str = "") -> Dict[str, Any]:
    """What a person opening this link gets, or why not. Nothing about the item shows until allowed."""
    from src.modules.embed import service as embed_service

    link = (await db.execute(select(ShareLink).where(ShareLink.slug == slug))).scalars().first()
    if link is None or link.status == "off":
        raise _refuse("This link isn't available.")
    if link.status == "pending":
        raise _refuse("This link is waiting for approval.", status.HTTP_403_FORBIDDEN)
    if link.expires_at and link.expires_at < _now():
        raise _refuse("This link has expired.", status.HTTP_410_GONE)
    org_id = str(link.organization_id) if link.organization_id else None
    if link.access == "public":
        await policy.require_outside_sharing(db, org_id)
    else:
        if not viewer:
            raise _refuse("sign_in_required", status.HTTP_401_UNAUTHORIZED)
        from src.modules.pricing.feature_gate import get_user_organization_id

        viewer_org = await get_user_organization_id(str(viewer.get("id") or viewer.get("sub")), db)
        if not org_id or str(viewer_org) != org_id:
            raise _refuse("This link is only for people in the organization.", status.HTTP_403_FORBIDDEN)
    if link.allowed_domains and parent_origin and not embed_service.origin_allowed(parent_origin, link.allowed_domains):
        raise _refuse("This link can't be shown on this site.", status.HTTP_403_FORBIDDEN)
    if link.password_hash:
        await _check_password_rate_limit(client_ip, slug)
        if not password:
            raise _refuse("password_required", status.HTTP_401_UNAUTHORIZED)
        if not await asyncio.to_thread(_passwords.verify, password, link.password_hash):
            await _record_password_failure(client_ip, slug)
            raise _refuse("wrong_password", status.HTTP_401_UNAUTHORIZED)
        await _clear_password_failures(client_ip, slug)

    await db.execute(update(ShareLink).where(ShareLink.id == link.id).values(
        view_count=ShareLink.view_count + 1, last_viewed_at=_now()))
    await db.commit()
    await db.refresh(link)
    ref = getattr(link, "referral_code", None) or (referral_code_for_user(link.created_by) if getattr(link, "created_by", None) else None)
    base = {
        "kind": link.kind, "title": link.title, "access": link.access,
        "referral_code": ref if link.access == "public" else None,
        "cta": cta_for_kind(link.kind),
        "allowed_domains": list(link.allowed_domains or []),
    }
    if link.live_data and link.kind in LIVE_EMBED_KINDS:
        created = await embed_service.create_embed_token(
            user_id=str(link.created_by), org_id=org_id, name=f"Share link {link.slug}", scopes=[link.kind],
            resource_id=str(link.resource_id), expires_in_minutes=LIVE_SESSION_MINUTES, kind="signed")
        return {**base, "live_url": same_site_path(created["embed_urls"].get(link.kind))}
    if not link.snapshot:
        link.snapshot = await _build_snapshot(db, link)
        link.snapshot_at = _now()
        await db.commit()
    elif link.kind in LIVE_EMBED_KINDS and link.snapshot_at and _now() - link.snapshot_at > SAVED_DATA_MAX_AGE:
        asyncio.create_task(_refresh_in_background(link.id))
    if not link.snapshot:
        raise _refuse("This item has nothing to show yet.")
    return {**base, "snapshot": public_snapshot(link.snapshot, kind=link.kind),
            "updated_at": link.snapshot_at.isoformat() if link.snapshot_at else None}


async def discover_links(db: AsyncSession, *, kind: Optional[str] = None, limit: int = 24) -> List[Dict[str, Any]]:
    """Opt-in public gallery of active, approved, non-expired, non-password share links."""
    now = _now()
    q = select(ShareLink).where(
        ShareLink.discoverable.is_(True),
        ShareLink.access == "public",
        ShareLink.status == "active",
        ShareLink.password_hash.is_(None),
        or_(ShareLink.expires_at.is_(None), ShareLink.expires_at > now),
    )
    if kind and kind in KINDS:
        q = q.where(ShareLink.kind == kind)
    rows = (await db.execute(q.order_by(desc(ShareLink.view_count), desc(ShareLink.created_at)).limit(max(1, min(limit, 60))))).scalars().all()
    return [
        {
            "slug": r.slug,
            "kind": r.kind,
            "title": r.title,
            "view_count": int(r.view_count or 0),
            "referral_code": r.referral_code or referral_code_for_user(r.created_by),
            "share_path": f"/s/{r.slug}?ref={r.referral_code or referral_code_for_user(r.created_by)}",
            "cta": cta_for_kind(r.kind),
            "updated_at": r.snapshot_at.isoformat() if r.snapshot_at else None,
        }
        for r in rows
    ]


async def _signed_up_at(db: AsyncSession, user_id: uuid.UUID) -> Optional[datetime]:
    """When the person's account was made (the sign-in id is users.id or users.user_id)."""
    from src.modules.user.models import User

    return (await db.execute(select(User.created_at).where(
        or_(User.id == user_id, User.user_id == user_id)).limit(1))).scalars().first()


async def _existing_referral(db: AsyncSession, referred_uuid: uuid.UUID) -> Optional[Dict[str, Any]]:
    existing = (await db.execute(
        select(ReferralAttribution).where(ReferralAttribution.referred_user_id == referred_uuid)
    )).scalars().first()
    if existing is None:
        return None
    return {"attributed": True, "already_recorded": True, "referral_code": existing.referral_code, "status": existing.status}


async def record_referral_signup(
    db: AsyncSession,
    *,
    referral_code: str,
    referred_user_id: str,
    source_slug: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Attribute a new user signup to a personal referral code (idempotent; blocks self-referral). Only a new
    account may claim, the code must be a real link's, and the link named by ``source_slug`` must carry it."""
    code = (referral_code or "").strip()[:24]
    if not code:
        return None
    referred_uuid = uuid.UUID(str(referred_user_id))
    existing = await _existing_referral(db, referred_uuid)
    if existing is not None:
        return existing

    signed_up = await _signed_up_at(db, referred_uuid)
    if signed_up is None:
        return {"attributed": False, "reason": "unknown_user"}
    if signed_up.tzinfo is None:
        signed_up = signed_up.replace(tzinfo=timezone.utc)
    if _now() - signed_up > REFERRAL_CLAIM_WINDOW:
        return {"attributed": False, "reason": "claim_window_closed"}

    if source_slug:
        link = (await db.execute(select(ShareLink).where(ShareLink.slug == source_slug))).scalars().first()
        if link is not None and (link.referral_code or referral_code_for_user(link.created_by)) != code:
            link = None
    else:
        link = (await db.execute(
            select(ShareLink).where(ShareLink.referral_code == code).order_by(desc(ShareLink.created_at)).limit(1)
        )).scalars().first()
    if link is None:
        return {"attributed": False, "reason": "unknown_code"}
    if str(link.created_by) == str(referred_uuid):
        return {"attributed": False, "reason": "self_referral_not_allowed"}

    row = ReferralAttribution(
        referral_code=code,
        referrer_user_id=link.created_by,
        referred_user_id=referred_uuid,
        source_slug=(source_slug or link.slug)[:16],
        source_kind=link.kind,
        status="signed_up",
        reward_credits=REFERRAL_REWARD_CREDITS,
    )
    db.add(row)
    try:
        await db.commit()
    except IntegrityError:
        # A claim for the same person landed first (referred_user_id is unique): that one stands.
        await db.rollback()
        return await _existing_referral(db, referred_uuid) or {"attributed": False, "reason": "already_claimed"}
    return {"attributed": True, "already_recorded": False, "referral_code": code, "status": row.status,
            "reward_credits": float(REFERRAL_REWARD_CREDITS)}


async def referral_summary(db: AsyncSession, user_id: str) -> Dict[str, Any]:
    """Personal referral code, invite link, and attribution stats for any signed-in user."""
    code = referral_code_for_user(user_id)
    uid = uuid.UUID(str(user_id))
    rows = (await db.execute(
        select(ReferralAttribution.status, func.count(), func.coalesce(func.sum(ReferralAttribution.reward_credits), 0))
        .where(ReferralAttribution.referrer_user_id == uid)
        .group_by(ReferralAttribution.status)
    )).all()
    counts = {str(status_val): int(cnt) for status_val, cnt, _ in rows}
    credits = sum(float(c or 0) for st, _, c in rows if st in ("activated", "rewarded"))
    return {
        "referral_code": code,
        "invite_path": f"/login?mode=signup&ref={code}",
        "signed_up": sum(counts.values()),
        "activated": counts.get("activated", 0) + counts.get("rewarded", 0),
        "reward_credits_earned": credits,
        "reward_per_activation": REFERRAL_REWARD_CREDITS,
    }


async def activate_referral(db: AsyncSession, referred_user_id: str) -> Optional[Dict[str, Any]]:
    """Mark a referred user's pending attribution as activated once they complete their first real run."""
    uid = uuid.UUID(str(referred_user_id))
    row = (await db.execute(
        select(ReferralAttribution).where(
            ReferralAttribution.referred_user_id == uid,
            ReferralAttribution.status == "signed_up",
        )
    )).scalars().first()
    if row is None:
        return None
    row.status = "activated"
    row.activated_at = _now()
    await db.commit()
    return {
        "referral_code": row.referral_code,
        "referrer_user_id": str(row.referrer_user_id),
        "reward_credits": float(row.reward_credits or REFERRAL_REWARD_CREDITS),
        "status": row.status,
    }


async def take_down(db: AsyncSession, org_id: Any) -> List[str]:
    """Public links stop with everything else public. Returns them for Undo."""
    rows = (await db.execute(select(ShareLink).where(
        ShareLink.organization_id == org_id, ShareLink.access == "public", ShareLink.status == "active"))).scalars().all()
    for link in rows:
        link.status = "off"
    return [str(link.id) for link in rows]


async def restore(db: AsyncSession, org_id: Any, ids: List[str]) -> None:
    if ids:
        await db.execute(update(ShareLink).where(
            ShareLink.organization_id == org_id, ShareLink.id.in_([uuid.UUID(i) for i in ids])).values(status="active"))
