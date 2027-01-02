"""
User API
FastAPI router for user profile operations backed by the `users` table.
Mounted at /api/users in core/api.py.
"""

import json
import logging
import os
import uuid as _uuid
import base64
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Union

from fastapi import APIRouter, Depends, HTTPException, Query, Request, UploadFile, File, status
from pydantic import BaseModel, Field
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import async_session, get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.pricing.feature_gate import require_plan_feature
from src.modules.user.service import UserService
from src.modules.user.schemas import UserProfileUpdate, UserProfileResponse
from src.core.edition import is_ee_enabled
from src.modules.user.avatar_storage_service import (
    AvatarStorageService,
    S3AvatarStorageService,
    ALLOWED_CONTENT_TYPES,
    MAX_AVATAR_SIZE_BYTES,
    compress_image_to_webp,
    generate_avatar_s3_url,
    generate_avatar_sas_url,
    is_avatar_data_uri,
    resolve_storage_backend,
    display_url,
)
from src.modules.user.utils import mask_key
from src.modules.user.user_setting_repository import UserSettingRepository
from src.modules.notifications.preferences import (
    NotificationPreferencesPayload,
    load_notification_prefs_merged,
    load_notification_prefs_raw,
    save_notification_prefs,
)
from src.modules.data.utils.credentials import decrypt_credentials, encrypt_credentials

_user_settings_repo = UserSettingRepository()

logger = logging.getLogger(__name__)

router = APIRouter()


async def _resolve_avatar_display_url(avatar_url: str) -> str:
    return await display_url(avatar_url)


def _require_user_id(current_token: Union[str, dict]) -> str:
    token_dict = current_token if isinstance(current_token, dict) else {}
    uid = (
        token_dict.get("id")
        or token_dict.get("user_id")
        or token_dict.get("sub")
    )
    if not uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User ID not found in token",
        )
    return str(uid)


def _request_organization_id(request: Request) -> Optional[str]:
    org_id = (
        request.headers.get("X-Organization-Id")
        or request.headers.get("x-organization-id")
        or request.query_params.get("organization_id")
    )
    org_id = (org_id or "").strip()
    return org_id or None


async def _resolve_request_organization_id(request: Request, user_id: str) -> Optional[str]:
    explicit_id = _request_organization_id(request)
    if explicit_id:
        return explicit_id
    try:
        from src.modules.ai.services.user_byok_models import _resolve_user_organization_id

        return await _resolve_user_organization_id(user_id, None)
    except Exception:
        return None


async def _user_is_org_member(user_id: str, organization_id: str) -> bool:
    if not is_ee_enabled() or not organization_id:
        return False
    try:
        from src.modules.authentication.rbac.models import UserRole

        uid = _uuid.UUID(str(user_id))
        oid = _uuid.UUID(str(organization_id))
        async with async_session() as session:
            result = await session.execute(
                select(UserRole.id)
                .where(
                    and_(
                        UserRole.user_id == uid,
                        UserRole.organization_id == oid,
                        UserRole.project_id.is_(None),
                        UserRole.is_active == True,
                        UserRole.is_deleted == False,
                    )
                )
                .limit(1)
            )
            return result.scalar_one_or_none() is not None
    except Exception:
        return False


async def _require_org_provider_key_manager(user_id: str, organization_id: str) -> None:
    if not is_ee_enabled():
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Organization BYOK is enterprise-only")
    try:
        from src.modules.authentication.rbac.rbac_service import RBACService

        allowed = await RBACService.check_permission(
            user_id=user_id,
            permission_code="org:edit",
            organization_id=organization_id,
        )
    except Exception:
        allowed = False
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only organization owners and admins can manage shared AI provider keys",
        )


async def _get_org_ai_provider_settings(user_id: str, organization_id: Optional[str]) -> dict:
    if not organization_id or not await _user_is_org_member(user_id, organization_id):
        return {}
    try:
        from src.modules.organizations.models import Organization

        oid = _uuid.UUID(str(organization_id))
        async with async_session() as session:
            result = await session.execute(
                select(Organization.settings).where(
                    and_(
                        Organization.id == oid,
                        Organization.is_active == True,
                        Organization.is_deleted == False,
                    )
                )
            )
            settings = result.scalar_one_or_none() or {}
            if not isinstance(settings, dict):
                return {}
            keys = settings.get("ai_provider_keys") or {}
            return keys if isinstance(keys, dict) else {}
    except Exception:
        return {}


async def _save_org_ai_provider_setting(organization_id: str, provider: str, value: Optional[str]) -> None:
    from src.modules.organizations.models import Organization

    oid = _uuid.UUID(str(organization_id))
    async with async_session() as session:
        result = await session.execute(
            select(Organization).where(
                and_(
                    Organization.id == oid,
                    Organization.is_active == True,
                    Organization.is_deleted == False,
                )
            )
        )
        org = result.scalars().first()
        if org is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found")
        settings = dict(org.settings or {})
        keys = dict(settings.get("ai_provider_keys") or {})
        if value is None:
            keys.pop(provider, None)
        else:
            keys[provider] = value
        settings["ai_provider_keys"] = keys
        org.settings = settings
        await session.commit()


async def _store_avatar_as_data_uri(
    db: AsyncSession,
    user_id: str,
    file_content: bytes,
) -> dict:
    """Store a compressed avatar directly in users.avatar_url."""
    webp_bytes = compress_image_to_webp(file_content)
    data_uri = f"data:image/webp;base64,{base64.b64encode(webp_bytes).decode()}"
    logger.info(
        "Avatar compressed: %d bytes -> %d bytes (data URI)",
        len(file_content),
        len(webp_bytes),
    )
    svc = UserService(db)
    updated = await svc.update_profile(user_id=user_id, data={"avatar_url": data_uri})
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return updated


@router.get("/profile", response_model=UserProfileResponse)
async def get_profile(
    current_token: dict = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    """Return the current user's profile from the users table."""
    user_id = _require_user_id(current_token)
    svc = UserService(db)
    profile = await svc.get_profile(user_id)
    if profile is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    # Replace raw private object URLs with signed display URLs when needed.
    if profile.get("avatar_url"):
        profile["avatar_url"] = await _resolve_avatar_display_url(profile["avatar_url"])

    return profile


@router.get("/featurebase-token")
async def get_featurebase_token(
    current_token: dict = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    """Short-lived JWT that signs the user into the Featurebase portal (secure installation).

    The support portal is a cross-origin iframe, so the browser SDK's identify call can't sign
    the user in there (its own /api/v1/user calls answered 401). Featurebase accepts a JWT
    signed with the workspace's secret instead. Returns {"token": null} unless
    FEATUREBASE_JWT_SECRET is configured, so the portal keeps working anonymously.
    """
    secret = os.getenv("FEATUREBASE_JWT_SECRET", "").strip()
    if not secret:
        return {"token": None}
    user_id = _require_user_id(current_token)
    profile = await UserService(db).get_profile(user_id)
    if profile is None or not profile.get("email"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    import jwt as pyjwt

    name = " ".join(p for p in (profile.get("first_name"), profile.get("last_name")) if p) or profile.get("username")
    claims = {
        "email": profile["email"],
        "userId": str(profile.get("id") or user_id),
        # Epoch seconds from an aware clock: utcnow().timestamp() reads UTC wall time as local
        # time, so on a server outside UTC the token was born expired (or hours too long).
        "exp": int(datetime.now(timezone.utc).timestamp()) + 300,
    }
    if name:
        claims["name"] = name
    return {"token": pyjwt.encode(claims, secret, algorithm="HS256")}


@router.put("/profile", response_model=UserProfileResponse)
async def update_profile(
    payload: UserProfileUpdate,
    current_token: dict = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    """Update the current user's profile in the users table."""
    user_id = _require_user_id(current_token)
    svc = UserService(db)
    updated = await svc.update_profile(
        user_id=user_id,
        data=payload.model_dump(exclude_unset=True),
    )
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return updated


@router.post("/profile/avatar", response_model=UserProfileResponse)
async def upload_avatar(
    file: UploadFile = File(...),
    current_token: dict = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    """Upload a new profile avatar image and persist its URL on the user's profile."""
    user_id = _require_user_id(current_token)

    # Validate content type
    content_type = file.content_type or ""
    if content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported image type '{content_type}'. Allowed: {', '.join(sorted(ALLOWED_CONTENT_TYPES))}",
        )

    file_content = await file.read()

    # Validate size
    if len(file_content) > MAX_AVATAR_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"File too large ({len(file_content)} bytes). Maximum allowed is 5 MB.",
        )

    # CE: store avatar as a base64 WebP data URI directly in the database.
    if not is_ee_enabled():
        return await _store_avatar_as_data_uri(db, user_id, file_content)

    # EE: S3/Azure store a stable object URL in users.avatar_url and profile
    # reads return a signed display URL when needed. Self-host PostgreSQL keeps
    # the compressed data URI in the user row, same as CE.
    storage_backend, storage_config = await resolve_storage_backend()

    if storage_backend == "postgresql":
        return await _store_avatar_as_data_uri(db, user_id, file_content)

    # Look up the user's organization so we can place the avatar under orgs/{org_id}/.
    from sqlalchemy import text

    org_row = await db.execute(
        text(
            "SELECT organization_id FROM user_roles "
            "WHERE user_id = :uid AND is_active = true AND organization_id IS NOT NULL "
            "LIMIT 1"
        ),
        {"uid": user_id},
    )
    org_id_row = org_row.fetchone()
    org_id = str(org_id_row[0]) if org_id_row else user_id  # fallback to user_id if no org

    try:
        avatar_svc = (
            S3AvatarStorageService(config=storage_config)
            if storage_backend == "s3"
            else AvatarStorageService()
        )
    except ValueError as e:
        # RELIABILITY: a self-hosted EE deployment with neither STORAGE_BACKEND
        # nor Azure/S3 credentials set (all empty here) used to hard-fail the
        # entire upload with a 503, surfaced to the end user as a generic
        # "Failed to upload photo. Please try again." with no way to actually
        # succeed by retrying — the constructor fails identically every time.
        # sibling storage_backend == "postgresql" case above already proves
        # the compressed-data-URI path is safe for this deployment; use the
        # same one here instead of blocking the upload entirely, matching CE's
        # own default behavior for the exact same "no cloud storage" case.
        logger.warning(
            "Avatar cloud storage not configured (%s) — falling back to "
            "postgres data-URI storage for this upload",
            e,
        )
        return await _store_avatar_as_data_uri(db, user_id, file_content)

    # Upload (overwrite=True replaces the existing blob at the fixed path — no delete needed)
    avatar_url = await avatar_svc.upload_avatar(
        file_content=file_content,
        org_id=org_id,
        user_id=user_id,
        content_type=content_type,
    )

    svc = UserService(db)
    updated = await svc.update_profile(user_id=user_id, data={"avatar_url": avatar_url})
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    # Return a SAS URL so the frontend can immediately display the new avatar.
    if updated.get("avatar_url"):
        updated["avatar_url"] = await _resolve_avatar_display_url(updated["avatar_url"])

    return updated


class BulkProfileItem(BaseModel):
    user_id: str
    email: Optional[str] = None
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    avatar_url: Optional[str] = None


class UserSettingsUpdate(BaseModel):
    language: Optional[str] = None
    timezone: Optional[str] = None
    dateFormat: Optional[str] = None
    timeFormat: Optional[str] = None
    currency: Optional[str] = None
    theme: Optional[str] = None
    autoSave: Optional[bool] = None
    notifications: Optional[bool] = None
    emailUpdates: Optional[bool] = None
    marketingEmails: Optional[bool] = None
    dataSharing: Optional[bool] = None
    voiceReplies: Optional[bool] = None


class ApiKeyCreateRequest(BaseModel):
    name: str


class ProviderKeyPayload(BaseModel):
    api_key: Optional[str] = None
    model: Optional[str] = None
    endpoint: Optional[str] = None
    workspace_id: Optional[str] = None
    # Enabled model ids for the chat picker (multi-model BYOK). When omitted on
    # update, existing models are preserved; when [] the list is cleared.
    models: Optional[List[str]] = None
    # Local models: which server this is (ollama, lmstudio, llamacpp, mlx, vllm, sglang, openai) and how to run it.
    kind: Optional[str] = None
    options: Optional[Dict[str, Any]] = None
    # A server behind a company network: extra headers (a blank value keeps the saved one; values are never sent
    # back), the company's certificate authority (PEM; "" removes it) and a proxy address.
    headers: Optional[Dict[str, str]] = None
    ca_cert: Optional[str] = Field(default=None, max_length=20000)
    proxy: Optional[str] = Field(default=None, max_length=300)
    # Signing in by the company's identity (Bedrock, Vertex AI, Azure managed identity): see ai/services/cloud_auth.
    cloud: Optional[Dict[str, str]] = None


class AiModelPreferenceRequest(BaseModel):
    model_id: str


@router.get("/bulk-profiles", response_model=List[BulkProfileItem])
async def get_bulk_profiles(
    user_ids: str = Query(..., description="Comma-separated list of user UUIDs"),
    current_token: dict = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    """Return basic profile info (name, avatar) for multiple users by user_id.
    Useful for displaying the correct author avatar/name in multi-user conversations."""
    _require_user_id(current_token)  # caller must be authenticated
    ids = [uid.strip() for uid in user_ids.split(",") if uid.strip()]
    if not ids:
        return []
    # Cap to 100 to prevent abuse
    ids = ids[:100]
    svc = UserService(db)
    results = []
    for uid in ids:
        try:
            profile = await svc.get_profile(uid)
            if profile:
                avatar = profile.get("avatar_url")
                if avatar:
                    avatar = await _resolve_avatar_display_url(avatar)
                results.append(BulkProfileItem(
                    user_id=profile.get("user_id") or uid,
                    email=profile.get("email"),
                    first_name=profile.get("first_name"),
                    last_name=profile.get("last_name"),
                    avatar_url=avatar,
                ))
        except Exception:
            pass  # skip missing users silently
    return results


# ─── User settings (user_settings table) ────────────────────────────────────

@router.get("/settings")
async def get_user_settings(
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Get all general user settings (language, timezone, theme, etc.) for the current user."""
    user_id = None
    if isinstance(current_token, dict):
        user_id = current_token.get("id") or current_token.get("user_id") or current_token.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User ID not found in token")
    try:
        all_kv = await _user_settings_repo.get_all_settings(str(user_id))
        # Coerce booleans for known keys
        bool_keys = {"autoSave", "notifications", "emailUpdates", "marketingEmails", "dataSharing", "voiceReplies"}
        out = {}
        for k, v in all_kv.items():
            if k in bool_keys and v is not None:
                out[k] = str(v).lower() in ("true", "1", "yes")
            else:
                out[k] = v
        return {"success": True, "settings": out}
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(e))


@router.patch("/settings")
async def patch_user_settings(
    body: UserSettingsUpdate,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Partial update for General settings; keeps Activity bell in sync with notification preferences."""
    user_id = _require_user_id(current_token)
    data = body.model_dump(exclude_unset=True)
    for key, value in data.items():
        if value is None:
            continue
        if isinstance(value, bool):
            await _user_settings_repo.set_setting(user_id, key, "true" if value else "false")
        else:
            await _user_settings_repo.set_setting(user_id, key, str(value))
    if "notifications" in data and data["notifications"] is not None:
        prefs = await load_notification_prefs_raw(user_id)
        prefs["push_notifications"] = bool(data["notifications"])
        await save_notification_prefs(user_id, prefs)
    return await get_user_settings(current_token)


@router.get("/settings/notifications")
async def get_notification_preferences(
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    user_id = _require_user_id(current_token)
    return await load_notification_prefs_merged(user_id)


class AttentionPayload(BaseModel):
    """When and what is sent unasked: quiet hours [start, end] in the person's own timezone, and muted kinds."""
    quiet_hours: Optional[List[int]] = None
    muted: Optional[List[str]] = None


@router.get("/settings/notifications/attention")
async def get_attention_settings(current_token: Union[str, dict] = Depends(JWTCookieBearer())):
    from src.modules.notifications import attention as A

    return await A.get_settings(_require_user_id(current_token))


@router.put("/settings/notifications/attention")
async def put_attention_settings(body: AttentionPayload, current_token: Union[str, dict] = Depends(JWTCookieBearer())):
    from src.modules.notifications import attention as A

    if body.quiet_hours is not None and (len(body.quiet_hours) != 2 or any(not 0 <= h <= 23 for h in body.quiet_hours)):
        raise HTTPException(status_code=400, detail="Quiet hours are two hours of the day, from 0 to 23.")
    return await A.save_settings(_require_user_id(current_token), body.quiet_hours, body.muted)


@router.put("/settings/notifications")
async def put_notification_preferences(
    body: NotificationPreferencesPayload,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Replace provided notification fields; `push_notifications` syncs General → Notifications in-app toggle."""
    user_id = _require_user_id(current_token)
    payload = body.model_dump(exclude_unset=True)
    prefs = await load_notification_prefs_raw(user_id)
    for k, v in payload.items():
        prefs[k] = bool(v)
    await save_notification_prefs(user_id, prefs)
    if "push_notifications" in payload:
        await _user_settings_repo.set_setting(
            user_id,
            "notifications",
            "true" if payload["push_notifications"] else "false",
        )
    return await load_notification_prefs_merged(user_id)


# ─── Platform API keys & AI provider keys ───────────────────────────────────

_require_api_access = Depends(require_plan_feature("api_access"))


async def _legacy_api_keys(user_id: str) -> list:
    """Keys created before verifiable storage: stored masked only, so they can't authenticate."""
    try:
        raw = await _user_settings_repo.get_setting(user_id, "platform_api_keys")
        data = json.loads(raw.value) if raw and raw.value else []
        return [{**k, "status": "legacy"} for k in data if isinstance(k, dict)] if isinstance(data, list) else []
    except Exception:
        return []


@router.get("/api-keys", dependencies=[_require_api_access])
async def list_api_keys(
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """List the current user's platform API keys (never the secret). Legacy keys — created before
    keys were verifiable — are listed with status "legacy" and should be recreated."""
    from src.modules.user.api_keys import list_api_keys as _list

    user_id = _require_user_id(current_token)
    return await _list(user_id) + await _legacy_api_keys(user_id)


@router.post("/api-keys", dependencies=[_require_api_access])
async def create_api_key(
    payload: ApiKeyCreateRequest,
    request: Request,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Create a platform API key scoped to the current organization. The full key is returned once."""
    from src.modules.user.api_keys import create_api_key as _create

    user_id = _require_user_id(current_token)
    name = (payload.name or "").strip()
    if not name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="name is required")
    return await _create(user_id, _request_organization_id(request), name)


@router.delete("/api-keys/{key_id}", dependencies=[_require_api_access])
async def delete_api_key(
    key_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Revoke a platform API key (or remove a legacy entry)."""
    from src.modules.user.api_keys import revoke_api_key

    user_id = _require_user_id(current_token)
    if await revoke_api_key(user_id, key_id):
        return {"success": True}
    raw = await _user_settings_repo.get_setting(user_id, "platform_api_keys")
    keys_list = json.loads(raw.value) if raw and raw.value else []
    remaining = [k for k in keys_list if k.get("id") != key_id]
    if len(remaining) == len(keys_list):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="API key not found")
    await _user_settings_repo.set_setting(user_id, "platform_api_keys", json.dumps(remaining))
    return {"success": True}


def _cloud_field_names(provider: str) -> tuple:
    try:
        from src.modules.ai.services.cloud_auth import FIELDS
    except ImportError:  # Community: no cloud sign-in
        return ()
    return tuple(FIELDS.get(provider, ()))


_PROVIDER_SECRETS = ("secret_access_key", "service_account_json", "client_secret")


def _public_provider_store(data: dict) -> dict:
    """What the settings page may see of a provider's settings: secrets masked or reduced to "is set"."""
    from urllib.parse import urlsplit, urlunsplit

    from src.modules.ai.provider_key_store import stored_headers

    out = dict(data)
    if "api_key" in out:
        out["api_key"] = mask_key(out["api_key"])
    for name in _PROVIDER_SECRETS:  # not even partly: a key file's first characters are still the key file
        if name in out:
            out[f"has_{name}"] = bool(out.pop(name))
    if out.get("access_key_id"):
        v = str(out["access_key_id"])
        out["access_key_id"] = v[:4] + "••••" + v[-4:] if len(v) > 8 else "••••"
    if "headers_json" in out:
        out["headers"] = {k: "" for k in stored_headers(out)}  # names only: values are often a gateway's secret
        out.pop("headers_json", None)
    if "ca_cert" in out:
        out["has_ca_cert"] = bool(str(out.pop("ca_cert") or "").strip())
    if out.get("proxy"):
        parts = urlsplit(str(out["proxy"]))
        if parts.password:
            host = parts.hostname or ""
            out["proxy"] = urlunsplit((parts.scheme, f"{parts.username}:••••@{host}" + (f":{parts.port}" if parts.port else ""),
                                       parts.path, parts.query, parts.fragment))
    return {k: v for k, v in out.items() if not k.startswith("__enc_")}


@router.get("/ai-provider-keys")
async def get_ai_provider_keys(
    request: Request,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Return AI provider keys with api_key masked. Never returns raw keys."""
    user_id = _require_user_id(current_token)
    organization_id = await _resolve_request_organization_id(request, user_id)
    org_kv = await _get_org_ai_provider_settings(user_id, organization_id)
    all_kv = await _user_settings_repo.get_all_settings(user_id)
    result = {}
    for provider, v in org_kv.items():
        try:
            data = json.loads(v)
            data = decrypt_credentials(data)
            if isinstance(data, dict):
                data = _public_provider_store(data)
                data["scope"] = "organization"
            result[provider] = data
        except Exception:
            pass
    for k, v in all_kv.items():
        if not k.startswith("provider_key."):
            continue
        provider = k.split(".", 2)[1]
        try:
            data = json.loads(v)
            data = decrypt_credentials(data)
            if isinstance(data, dict):
                data = _public_provider_store(data)
                data["scope"] = "personal"
            result[provider] = data
        except Exception:
            pass
    return result


@router.put("/ai-provider-keys/{provider}")
async def save_ai_provider_key(
    provider: str,
    payload: ProviderKeyPayload,
    request: Request,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Save AI provider key. Raw key is stored server-side and never logged or returned."""
    user_id = _require_user_id(current_token)
    if not provider:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="provider is required")
    key_normalized = provider.strip().lower().replace(" ", "_")
    organization_id = await _resolve_request_organization_id(request, user_id)
    use_org_scope = False
    if organization_id:
        if await _user_is_org_member(user_id, organization_id):
            try:
                await _require_org_provider_key_manager(user_id, organization_id)
                use_org_scope = True
            except HTTPException:
                use_org_scope = False

    api_key_val = (payload.api_key or "").strip()
    endpoint_val = (payload.endpoint or "").strip()
    if endpoint_val:
        from src.shared.datasource_target import api_url_refusal

        refusal = await api_url_refusal(endpoint_val)
        if refusal:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=refusal)
    workspace_id_val = (payload.workspace_id or "").strip()
    # If client sends masked value (••••...), keep existing key and only update model/endpoint
    existing_raw_value = None
    # A personal key wins over the org key at runtime and in GET (it is what the
    # dialog shows), so an edit must land on it or it never takes effect.
    personal_entry = await _user_settings_repo.get_setting(user_id, f"provider_key.{key_normalized}")
    publish_personal_to_org = False
    if use_org_scope and organization_id:
        existing_org_keys = await _get_org_ai_provider_settings(user_id, organization_id)
        existing_raw_value = existing_org_keys.get(key_normalized)
        if existing_raw_value and personal_entry is not None:
            use_org_scope = False
            existing_raw_value = personal_entry.value
        elif not existing_raw_value and personal_entry is not None:
            # Backward compatibility: keys saved before org BYOK lived in the
            # owner's personal settings. Let an owner/admin publish that key to
            # the org without re-entering the raw secret, then drop the personal
            # copy so it stops shadowing the org key.
            existing_raw_value = personal_entry.value
            publish_personal_to_org = True
    else:
        existing_raw_value = personal_entry.value if personal_entry else None
    existing: dict = {}
    if existing_raw_value:
        try:
            existing = decrypt_credentials(json.loads(existing_raw_value))
        except Exception:
            pass
    cloud: Optional[dict] = None
    if payload.cloud is not None or key_normalized in ("bedrock", "vertex"):
        from src.modules.ai.services import cloud_auth

        given_cloud = dict(payload.cloud or {})
        if given_cloud.get("auth") == "google_signin" and given_cloud.get("signin"):
            from src.modules.ai.services.provider_signin import take_pending

            signed_in = await take_pending(user_id, str(given_cloud.pop("signin")))
            if not signed_in:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                    detail="The Google sign-in expired. Sign in with Google again.")
            given_cloud["service_account_json"] = signed_in
        try:
            cloud = cloud_auth.clean_cloud(key_normalized, given_cloud, existing)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    if api_key_val and not api_key_val.startswith("••••"):
        existing["api_key"] = api_key_val
    elif existing.get("api_key"):
        api_key_val = existing["api_key"]
    elif key_normalized != "ollama" and (cloud is None or cloud_auth.needs_key(key_normalized, cloud)):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="api_key is required for new provider key")
    if key_normalized == "ollama" and not (endpoint_val or existing.get("endpoint")):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="endpoint is required for Ollama")
    from src.modules.ai.provider_key_store import normalize_store_for_save

    resolved_key = None
    if api_key_val and not api_key_val.startswith("••••"):
        resolved_key = api_key_val
    elif existing.get("api_key"):
        resolved_key = existing["api_key"]

    from src.modules.local_models.checks import clean_headers, valid_ca_cert

    connection: dict = {}
    if payload.headers is not None:
        from src.modules.ai.provider_key_store import stored_headers

        saved = stored_headers(existing)
        try:
            given = clean_headers(payload.headers)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
        connection["headers"] = {k: (v or saved.get(k, "")) for k, v in given.items()}
        connection["headers"] = {k: v for k, v in connection["headers"].items() if v}
    if payload.ca_cert is not None:
        if not valid_ca_cert(payload.ca_cert):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                detail="The certificate couldn't be read. Paste the authority's certificate in PEM form.")
        connection["ca_cert"] = payload.ca_cert.strip()
    if payload.proxy is not None and "••••" not in payload.proxy:  # shown with its password hidden: unchanged
        proxy_val = payload.proxy.strip()
        if proxy_val and not proxy_val.startswith(("http://", "https://", "socks5://")):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                detail="The proxy address must start with http://, https:// or socks5://")
        connection["proxy"] = proxy_val
    from src.modules.local_models.engines import root as _server_root

    moved = bool(endpoint_val) and _server_root(endpoint_val) != _server_root(str(existing.get("endpoint") or ""))
    if moved or payload.models is not None:
        # Check results hold for the same server and model; a new address or a dropped model loses them.
        keep = set(payload.models if payload.models is not None else (existing.get("models") or []))
        connection["profiles"] = {} if moved else {m: p for m, p in (existing.get("profiles") or {}).items() if m in keep}
    store = normalize_store_for_save(
        api_key=resolved_key,
        endpoint=endpoint_val or None,
        model=(payload.model or "").strip() or None,
        models=payload.models,
        existing=existing,
        kind=payload.kind,
        options=payload.options,
        connection=connection,
        cloud=cloud,
        cloud_fields=_cloud_field_names(key_normalized),
    )
    workspace_id_resolved = workspace_id_val or existing.get("workspace_id")
    if workspace_id_resolved:
        store["workspace_id"] = workspace_id_resolved
    try:
        store = encrypt_credentials(store)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )
    if use_org_scope and organization_id:
        await _save_org_ai_provider_setting(organization_id, key_normalized, json.dumps(store))
        if publish_personal_to_org:
            await _user_settings_repo.delete_setting(user_id, f"provider_key.{key_normalized}")
        if key_normalized == "ollama":
            _check_local_models_later(user_id, organization_id)
        return {"success": True, "provider": key_normalized, "scope": "organization"}
    await _user_settings_repo.set_setting(user_id, f"provider_key.{key_normalized}", json.dumps(store))
    if key_normalized == "ollama":
        _check_local_models_later(user_id, None)
    return {"success": True, "provider": key_normalized, "scope": "personal"}


# ── Checks on the organization's own local server (context, speed, tools, images) ─────────────────────────────────

_local_checks: set = set()  # running check tasks (kept so they aren't collected mid-run)
_local_checks_lock = None  # one read-change-save of a provider setting at a time


async def _load_local_store(user_id: str, organization_id: Optional[str]) -> dict:
    if organization_id:
        raw = (await _get_org_ai_provider_settings(user_id, organization_id)).get("ollama")
    else:
        row = await _user_settings_repo.get_setting(user_id, "provider_key.ollama")
        raw = row.value if row else None
    if not raw:
        return {}
    try:
        return decrypt_credentials(json.loads(raw))
    except Exception:  # noqa: BLE001 - unreadable: nothing to check
        return {}


async def _check_local_models(user_id: str, organization_id: Optional[str], only: Optional[List[str]] = None) -> None:
    import asyncio

    from src.modules.ai.provider_key_store import stored_headers
    from src.modules.local_models.checks import Connection, run_checks

    global _local_checks_lock
    if _local_checks_lock is None:
        _local_checks_lock = asyncio.Lock()
    store = await _load_local_store(user_id, organization_id)
    endpoint = str(store.get("endpoint") or "")
    models = [m for m in (store.get("models") or ([store["model"]] if store.get("model") else [])) if m]
    done = store.get("profiles") or {}
    todo = [m for m in models if (m in (only or []) if only is not None else m not in done)]
    if not endpoint or not todo:
        return
    conn = Connection(endpoint=endpoint, api_key=str(store.get("api_key") or ""), headers=stored_headers(store),
                      ca_cert=str(store.get("ca_cert") or ""), proxy=str(store.get("proxy") or ""))
    for model in todo:
        try:
            profile = await run_checks(conn, str(store.get("kind") or "ollama"), model)
        except Exception as exc:  # noqa: BLE001 - run_checks reports; this is a last guard
            logger.warning("Local model check failed: %s", exc)
            continue
        async with _local_checks_lock:  # read again: the setting may have changed while the model was checked
            current = await _load_local_store(user_id, organization_id)
            if str(current.get("endpoint") or "") != endpoint or model not in (current.get("models") or [current.get("model")]):
                continue
            current["profiles"] = {**(current.get("profiles") or {}), model: profile}
            value = json.dumps(encrypt_credentials(current))
            if organization_id:
                await _save_org_ai_provider_setting(organization_id, "ollama", value)
            else:
                await _user_settings_repo.set_setting(user_id, "provider_key.ollama", value)


async def saved_local_store(request: Request, user_id: str) -> dict:
    """The local server setting in use for this person: their own wins over the organization's (as everywhere)."""
    if await _user_settings_repo.get_setting(user_id, "provider_key.ollama") is not None:
        return await _load_local_store(user_id, None)
    organization_id = await _resolve_request_organization_id(request, user_id)
    if not organization_id or not await _user_is_org_member(user_id, organization_id):
        return {}
    return await _load_local_store(user_id, organization_id)


def _check_local_models_later(user_id: str, organization_id: Optional[str], only: Optional[List[str]] = None) -> None:
    """In the background: a check can take minutes on a slow machine; the results show when the page reloads."""
    import asyncio

    try:
        task = asyncio.get_running_loop().create_task(_check_local_models(user_id, organization_id, only))
    except RuntimeError:
        return
    _local_checks.add(task)
    task.add_done_callback(_local_checks.discard)


@router.delete("/ai-provider-keys/{provider}")
async def delete_ai_provider_key(
    provider: str,
    request: Request,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Remove a BYOK provider configuration (personal or org-scoped)."""
    user_id = _require_user_id(current_token)
    if not provider:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="provider is required")
    key_normalized = provider.strip().lower().replace(" ", "_")
    organization_id = await _resolve_request_organization_id(request, user_id)
    deleted_org = False
    if organization_id and await _user_is_org_member(user_id, organization_id):
        try:
            await _require_org_provider_key_manager(user_id, organization_id)
            await _save_org_ai_provider_setting(organization_id, key_normalized, None)
            deleted_org = True
        except HTTPException:
            pass
    await _user_settings_repo.delete_setting(user_id, f"provider_key.{key_normalized}")
    return {
        "success": True,
        "provider": key_normalized,
        "scope": "organization" if deleted_org else "personal",
        "deleted": True,
    }


class LocalModelCheckPayload(BaseModel):
    models: Optional[List[str]] = Field(default=None, max_length=40)  # none: every model of the server


@router.post("/ai-provider-keys/ollama/check")
async def check_local_models(
    payload: LocalModelCheckPayload,
    request: Request,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Check the local server's models again (context, speed, tools, images) after the server or a model changed."""
    user_id = _require_user_id(current_token)
    # The setting in use, as everywhere else: a personal one wins over the organization's.
    if await _user_settings_repo.get_setting(user_id, "provider_key.ollama") is not None:
        organization_id = None
    else:
        organization_id = await _resolve_request_organization_id(request, user_id)
        if not organization_id or not await _user_is_org_member(user_id, organization_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No local model server is set up")
        await _require_org_provider_key_manager(user_id, organization_id)
    store = await _load_local_store(user_id, organization_id)
    models = list(store.get("models") or ([store["model"]] if store.get("model") else []))
    if not store.get("endpoint") or not models:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No local model server is set up")
    chosen = [m for m in (payload.models or models) if m in models]
    _check_local_models_later(user_id, organization_id, chosen)
    return {"checking": chosen}


@router.get("/ai-provider-keys/ollama/tags")
async def list_ollama_tags(
    endpoint: str = Query(..., description="Ollama base URL, e.g. http://localhost:11434"),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Proxy Ollama /api/tags so the browser can discover local models without CORS issues."""
    _require_user_id(current_token)
    base = (endpoint or "").strip().rstrip("/")
    if not base.startswith("http://") and not base.startswith("https://"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="endpoint must be an http(s) URL")
    # Block obvious SSRF to cloud metadata; allow private LAN for self-hosted Ollama.
    low = base.lower()
    if "169.254.169.254" in low or "metadata.google" in low:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="endpoint not allowed")
    # On SaaS this server shares a private network with the platform's own services: public only.
    from src.shared.datasource_target import api_url_refusal

    refusal = await api_url_refusal(base)
    if refusal:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=refusal)
    import httpx

    url = f"{base}/api/tags"
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(url)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not reach Ollama at {base}: {exc}",
        ) from exc
    if resp.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Ollama returned HTTP {resp.status_code}",
        )
    try:
        payload = resp.json()
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Invalid JSON from Ollama") from exc
    models = []
    for item in payload.get("models") or []:
        if not isinstance(item, dict):
            continue
        name = (item.get("name") or item.get("model") or "").strip()
        if name:
            models.append({"id": name, "name": name})
    return {"success": True, "endpoint": base, "models": models}


# ─── AI model preference ─────────────────────────────────────────────────────

@router.put("/preferences/ai-model")
async def set_ai_model_preference(
    payload: AiModelPreferenceRequest,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """
    Save user's preferred AI model.
    Compatibility endpoint used by frontend proxy: PUT /api/users/preferences/ai-model
    Falls back to Redis cache when DB write fails.
    """
    import logging as _logging
    _log = _logging.getLogger(__name__)
    user_id = None
    if isinstance(current_token, dict):
        user_id = current_token.get("id") or current_token.get("user_id") or current_token.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User ID not found in token")
    if not payload.model_id or not payload.model_id.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="model_id is required")

    model_id = payload.model_id.strip()
    # Primary: DB-backed setting
    try:
        saved = await _user_settings_repo.set_setting(str(user_id), "preferred_ai_model", model_id)
        return {"success": True, "preference": {"key": saved.key, "value": saved.value}}
    except Exception as db_err:
        _log.warning("DB setting save failed (using Redis fallback): %s", db_err)
    # Fallback: Redis cache (90-day TTL)
    try:
        from src.core.cache import cache as _cache
        if _cache:
            await _cache.set(f"model_pref:{user_id}", model_id, ttl=86400 * 90)
    except Exception:
        pass
    return {"success": True, "preference": {"key": "preferred_ai_model", "value": model_id}}


@router.get("/preferences/ai-model")
async def get_ai_model_preference(
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """
    Get user's preferred AI model.
    Compatibility endpoint for frontend reads — DB primary, Redis fallback.
    """
    user_id = None
    if isinstance(current_token, dict):
        user_id = current_token.get("id") or current_token.get("user_id") or current_token.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User ID not found in token")

    found = await _user_settings_repo.get_setting(str(user_id), "preferred_ai_model")
    return {
        "success": True,
        "model_id": found.value if found else None,
    }


# ─── Team members ────────────────────────────────────────────────────────────

@router.get("/team-members")
async def get_team_members(
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Return team members for the current user's organization(s). Used by settings overview and Team tab."""
    user_id = _require_user_id(current_token)
    try:
        from src.db.session import async_session
        from src.modules.authentication.rbac.models import UserRole
        from sqlalchemy import select, and_
        from src.modules.authentication.rbac.database import get_organization_members

        try:
            user_uuid = _uuid.UUID(user_id)
        except (ValueError, TypeError, AttributeError):
            return {"members": []}

        async with async_session() as session:
            org_query = select(UserRole.organization_id).where(
                and_(
                    UserRole.user_id == user_uuid,
                    UserRole.is_active == True,
                    UserRole.is_deleted == False,
                    UserRole.organization_id.isnot(None),
                )
            ).distinct()
            result = await session.execute(org_query)
            org_ids = [str(row[0]) for row in result.fetchall() if row[0]]
            if not org_ids:
                return {"members": []}
            members_list = await get_organization_members(org_ids[0], session)
            out = []
            for m in members_list or []:
                out.append({
                    "id": m.get("user_id"),
                    "user_id": m.get("user_id"),
                    "name": m.get("username") or m.get("email") or "—",
                    "email": m.get("email") or "",
                    "role": m.get("role") or "member",
                    "status": "active",
                    "joined_at": m.get("joined_at") or "",
                })
            return {"members": out}
    except Exception as e:
        logger.exception("get_team_members failed")
        return {"members": []}


# ─── Brand Config (user/org branding for PPTX, dashboards, reports) ───────────

@router.get("/settings/brand")
async def get_brand_config(
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Get the user's brand configuration (colors, fonts, logo, PPTX template)."""
    user_id = _require_user_id(current_token)
    try:
        from src.modules.ai.services.brand_config_service import BrandConfig
        org_id = None
        if isinstance(current_token, dict):
            org_id = current_token.get("organization_id") or current_token.get("org_id")
        brand = await BrandConfig.load(user_id=user_id, org_id=org_id)
        return {"success": True, "brand": brand.to_dict()}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.put("/settings/brand")
async def save_brand_config(
    body: dict,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Save user brand configuration."""
    user_id = _require_user_id(current_token)
    try:
        from src.modules.ai.services.brand_config_service import save_brand_config as _save
        await _save(user_id, body)
        return {"success": True, "message": "Brand configuration saved."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
