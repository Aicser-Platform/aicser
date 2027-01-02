import os
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException, Response, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession
import logging

from src.shared import abuse
from src.db.session import get_async_session
from src.modules.authentication.schemas import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    LoginResponse,
    MarketingSessionResponse,
    PasswordResetMessageResponse,
    RegisterRequest,
    ResetPasswordRequest,
    TwoFactorDisableRequest,
    TwoFactorEnrollConfirmRequest,
    TwoFactorEnrollConfirmResponse,
    TwoFactorEnrollStartResponse,
    TwoFactorStatusResponse,
    TwoFactorVerifyLoginRequest,
    UserResponse,
)
from src.modules.authentication.service import (
    PASSWORD_RESET_PUBLIC_MESSAGE,
    create_access_token,
    change_user_password,
    confirm_totp_enrollment,
    create_pending_two_factor_login,
    disable_totp,
    get_user_by_id,
    get_totp_status,
    request_password_reset,
    reset_password_with_token_or_code,
    resolve_pending_two_factor_login,
    revoke_access_token,
    revoke_all_sessions_for_user,
    start_totp_enrollment,
)
from src.modules.authentication.cookies import clear_auth_token_cookie, set_auth_token_cookie
from src.core.production import is_production

router = APIRouter()
logger = logging.getLogger(__name__)

COOKIE_NAME = "auth_token"


def _set_auth_cookie(response: Response, token: str) -> None:
    set_auth_token_cookie(response, token)


async def _authenticate(db: AsyncSession, email: str, password: str):
    """Credential check via the active auth provider (CE by default, EE when registered)."""
    from src.modules.authentication.provider import get_auth_provider

    return await get_auth_provider().authenticate(db, email, password)


async def _register(db: AsyncSession, email: str, username: str, password: str):
    """Registration via the active auth provider (CE by default, EE when registered)."""
    from src.modules.authentication.provider import get_auth_provider

    return await get_auth_provider().register(db, email, username, password)


def _email_hash(email: str) -> str:
    """Failed sign-ins are audited by a hash of the email, never the email itself (it may not be anyone's account)."""
    import hashlib

    return hashlib.sha256((email or "").strip().lower().encode()).hexdigest()[:16]


def _reject_if_sso_only() -> None:
    """Block local email/password login and registration on an EE deployment
    that has been explicitly pointed at an external identity provider.

    An EE org with AUTH_PROVIDER set to anything other than 'local' (unset
    also means local) has delegated identity to that provider - letting
    /auth/login or /auth/register silently create or authenticate a local
    password account would bypass whatever access policy the org enforces
    there (SSO-required MFA, deprovisioning on offboarding, etc.). Checks the
    raw env var directly rather than src.core.edition.get_auth_provider()
    (which normalizes an unsupported form-auth value like 'keycloak' back to
    'local' for the *form-auth strategy selector* - a different concern from
    this "is an external provider configured at all" gate). CE has no such
    org-level SSO policy to enforce, so it is never gated here regardless of
    AUTH_PROVIDER.
    """
    from src.core.edition import is_ee_enabled

    if not is_ee_enabled():
        return
    provider = os.getenv("AUTH_PROVIDER", "local").strip().lower()
    if provider and provider != "local":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Local email/password sign-in is disabled for this organization. Please sign in through your identity provider.",
        )


@router.post("/auth/login", response_model=LoginResponse)
async def login(body: LoginRequest, request: Request, response: Response, db: AsyncSession = Depends(get_async_session)):
    _reject_if_sso_only()
    from src.shared import login_guard
    from src.shared.middleware.audit_logger import log_audit_event

    ip = abuse.address(request) or None
    wait = await login_guard.locked_for(body.email, ip)
    if wait:
        await log_audit_event("login_blocked", category="security", action="login", ip_address=ip,
                              metadata={"reason": "account_locked", "email_hash": _email_hash(body.email)})
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail=f"Too many failed sign-ins. Try again in {max(1, wait // 60)} minutes.")
    from src.shared import captcha

    if captcha.enabled() and await login_guard.recent(body.email, ip) >= captcha.LOGIN_FAILURES_BEFORE_CHECK:
        await captcha.require(body.captcha_token, ip)
    user = await _authenticate(db, body.email, body.password)
    if not user:
        locked = await login_guard.record_failure(body.email, ip)
        await log_audit_event("account_locked" if locked else "login_failed", category="security", action="login",
                              ip_address=ip, metadata={"email_hash": _email_hash(body.email)})
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED,
                            detail="Invalid email or password")
    await login_guard.clear(body.email, ip)
    from src.modules.authentication.account_links import follow_merged
    from src.shared.security_policy import account_off

    user = await follow_merged(db, user)  # a password account brought into another one opens that one

    if account_off(getattr(user, "is_active", None), getattr(user, "status", None)):
        await log_audit_event("login_blocked", category="security", user_id=str(user.id), action="login", ip_address=ip,
                              metadata={"reason": "account_disabled"})
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="This account is switched off. Contact your administrator or Aicser support.")

    # 2FA accounts: password alone isn't enough yet. Don't issue a session token
    # or set the auth cookie -- hand back a short-lived pending-login token the
    # client must redeem via /auth/2fa/verify-login with a TOTP/backup code.
    # Accounts without 2FA (the vast majority) fall straight through exactly as
    # before this existed.
    if getattr(user, "totp_enabled", False):
        login_token = await create_pending_two_factor_login(db, user)
        base = LoginResponse.model_validate(user, from_attributes=True)
        return base.model_copy(update={"two_factor_required": True, "login_token": login_token})

    token = create_access_token(str(user.id), user.email)
    _set_auth_cookie(response, token)
    return LoginResponse.model_validate(user, from_attributes=True).model_copy(update={"access_token": token})


@router.post("/auth/register", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
async def register(body: RegisterRequest, request: Request, response: Response, db: AsyncSession = Depends(get_async_session)):
    _reject_if_sso_only()
    from src.shared import captcha

    await captcha.require(body.captcha_token, abuse.address(request) or None)
    from src.shared.leaked_passwords import MESSAGE, leaked

    if await leaked(body.password):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=MESSAGE)
    try:
        user = await _register(db, body.email, body.username, body.password)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    if not user:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Registration is not available. Contact your administrator.",
        )
    if not user.is_verified:
        return UserResponse.model_validate(user, from_attributes=True)

    token = create_access_token(str(user.id), user.email)
    _set_auth_cookie(response, token)
    return UserResponse.model_validate(user, from_attributes=True).model_copy(update={"access_token": token})


@router.post("/auth/logout")
async def logout(request: Request, response: Response):
    token = None
    auth_h = (request.headers.get("Authorization") or request.headers.get("authorization") or "").strip()
    if auth_h.lower().startswith("bearer "):
        parts = auth_h.split(None, 1)
        if len(parts) > 1 and parts[1].strip() and parts[1].strip() != "null":
            token = parts[1].strip()
    if not token:
        token = request.cookies.get(COOKIE_NAME)
    # Revoking is best-effort and never blocks logout: an already-expired,
    # malformed, or missing token just means there's nothing to revoke.
    if token:
        revoke_access_token(token)
    clear_auth_token_cookie(response)
    return {"message": "Logged out"}


@router.post("/auth/logout-all")
async def logout_all_sessions(request: Request, response: Response):
    """Invalidate every session for the current user, including this one --
    for a lost/stolen device, or after noticing account activity that wasn't
    yours. Every other browser/tab is signed out on its next request."""
    from src.modules.authentication.deps.auth_bearer import get_current_user

    payload = await get_current_user(request)
    revoke_all_sessions_for_user(str(payload["sub"]))
    clear_auth_token_cookie(response)
    return {"message": "Logged out of all sessions"}


API_KEY_TOKEN_TTL_SECONDS = 15 * 60


@router.post("/auth/token/api-key")
async def exchange_api_key(request: Request, db: AsyncSession = Depends(get_async_session)):
    """Swap a platform API key for a short session token (the CLI, scripts, CI).

    The key goes in ``Authorization: Bearer aicser_…`` only — never in a body or URL, which end
    up in logs. The token acts as the key's owner in the key's organization, lasts 15 minutes,
    and records how it was obtained (``amr``); revoking the key stops new tokens at once.
    """
    from src.modules.pricing.feature_gate import get_user_organization_id, org_entitlement
    from src.modules.user.api_keys import verify_api_key

    auth_h = (request.headers.get("authorization") or "").strip()
    raw = auth_h.split(None, 1)[1].strip() if auth_h.lower().startswith("bearer ") and len(auth_h.split(None, 1)) > 1 else ""
    if not raw.startswith("aicser_"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED,
                            detail="Send the API key as Authorization: Bearer aicser_…")
    ident = await verify_api_key(raw)
    if ident is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="This API key is invalid or revoked.")
    org_id = await get_user_organization_id(ident.user_id, db, ident.organization_id)
    if ident.organization_id and str(org_id) != str(ident.organization_id):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED,
                            detail="The key's owner is no longer a member of its organization.")
    allowed, reason = await org_entitlement(org_id, db, "api_access")
    if not allowed:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=reason or "API access isn't on this plan.")

    email = None
    try:
        import uuid as _uuid

        from sqlalchemy import select

        from src.modules.user.models import User

        row = (await db.execute(select(User.email).where(User.id == _uuid.UUID(ident.user_id)))).first()
        email = row[0] if row else None
    except Exception:
        email = None
    token = create_access_token(
        ident.user_id, email, ttl_seconds=API_KEY_TOKEN_TTL_SECONDS,
        extra_claims={"amr": ["api_key"], "key_id": ident.key_id, **({"key_org": str(org_id)} if org_id else {})},
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": API_KEY_TOKEN_TTL_SECONDS,
        "organization_id": str(org_id) if org_id else None,
    }


class HandoffRequest(BaseModel):
    code_challenge: str = Field(min_length=43, max_length=43)
    redirect_uri: str = Field(max_length=200)


class HandoffRedeemRequest(BaseModel):
    code: str = Field(min_length=20, max_length=4096)
    code_verifier: str = Field(min_length=43, max_length=128)


@router.post("/auth/desktop-handoff")
async def desktop_handoff(body: HandoffRequest, request: Request) -> Dict[str, Any]:
    """The signed-in web page hands this sign-in to the desktop app that opened it: where to send the browser next
    (the app's own loopback address, with a one-time code only that app can redeem)."""
    from src.modules.authentication import desktop_handoff as H
    from src.modules.authentication.deps.auth_bearer import get_current_user

    if not H.valid_redirect(body.redirect_uri):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail="This sign-in didn't come from the Aicser app. Start signing in from the app again.")
    payload = await get_current_user(request)
    if "api_key" in (payload.get("amr") or []):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Sign in as a person to continue.")
    try:
        code = H.issue(str(payload["sub"]), str(payload.get("email") or ""), body.code_challenge,
                       [a for a in (payload.get("amr") or ["pwd"]) if isinstance(a, str)][:4])
    except H.HandoffError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return {"redirect": f"{body.redirect_uri}?code={code}"}


@router.post("/auth/desktop-handoff/redeem", response_model=LoginResponse)
async def desktop_handoff_redeem(body: HandoffRedeemRequest, request: Request,
                                 db: AsyncSession = Depends(get_async_session)):
    """The desktop app's side: the code from its loopback address and the verifier only it holds, for a session."""
    import time as _time

    from src.modules.authentication import desktop_handoff as H
    from src.shared.middleware.audit_logger import log_audit_event
    from src.shared.security_policy import account_off

    try:
        claims = H.redeem(body.code, body.code_verifier)
    except H.HandoffError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    user = await get_user_by_id(db, str(claims["sub"]))
    if not user or account_off(getattr(user, "is_active", None), getattr(user, "status", None)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="This account is switched off. Contact your administrator or Aicser support.")
    token = create_access_token(str(user.id), user.email,
                                extra_claims={"amr": claims.get("amr") or ["pwd"], "auth_time": int(_time.time())})
    await log_audit_event("login", category="security", user_id=str(user.id), action="desktop_sign_in",
                          ip_address=abuse.address(request) or None)
    return LoginResponse.model_validate(user, from_attributes=True).model_copy(update={"access_token": token})


class PasskeyVerifyRequest(BaseModel):
    challenge_id: str = Field(min_length=10, max_length=64)
    credential: Dict[str, Any]
    name: str | None = Field(default=None, max_length=80)


class PasskeyRenameRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)


def _reject_if_passkeys_off() -> None:
    """Passkeys sign people in to this server's own accounts and to Supabase ones (the usual cloud). An organization
    that sends everyone through its own identity provider (Keycloak, Entra) keeps that as the only way in."""
    from src.core.edition import is_ee_enabled

    provider = os.getenv("AUTH_PROVIDER", "local").strip().lower()
    if is_ee_enabled() and provider not in ("", "local", "supabase", "supbase"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Sign in through your organization's identity provider.")


def _passkey_error(exc: Exception) -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


async def _person(request: Request) -> Dict[str, Any]:
    from src.modules.authentication.deps.auth_bearer import get_current_user

    payload = await get_current_user(request)
    if "api_key" in (payload.get("amr") or []):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Sign in as a person to continue.")
    return payload


@router.get("/auth/passkeys")
async def passkeys_list(request: Request, db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    from src.modules.authentication import passkeys as P

    payload = await _person(request)
    return {"passkeys": await P.list_for(db, str(payload["sub"]))}


@router.post("/auth/passkeys/register/options")
async def passkeys_register_options(request: Request, db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    from src.modules.authentication import passkeys as P

    payload = await _person(request)
    user = await get_user_by_id(db, str(payload["sub"]))
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Please sign in again.")
    try:
        return await P.registration_options(db, user)
    except P.PasskeyError as exc:
        raise _passkey_error(exc) from exc


@router.post("/auth/passkeys/register/verify")
async def passkeys_register_verify(body: PasskeyVerifyRequest, request: Request,
                                   db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    from src.modules.authentication import passkeys as P
    from src.shared.middleware.audit_logger import log_audit_event

    payload = await _person(request)
    try:
        added = await P.register(db, str(payload["sub"]), body.challenge_id, body.credential, body.name)
    except P.PasskeyError as exc:
        raise _passkey_error(exc) from exc
    await log_audit_event("passkey_added", category="security", user_id=str(payload["sub"]), action="passkey_add",
                          ip_address=abuse.address(request) or None)
    return added


@router.patch("/auth/passkeys/{passkey_id}")
async def passkeys_rename(passkey_id: str, body: PasskeyRenameRequest, request: Request,
                          db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    from src.modules.authentication import passkeys as P

    payload = await _person(request)
    if not await P.rename(db, str(payload["sub"]), _uuid_or_404(passkey_id), body.name):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This passkey is no longer here.")
    return {"ok": True}


@router.delete("/auth/passkeys/{passkey_id}")
async def passkeys_remove(passkey_id: str, request: Request, db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    from src.modules.authentication import passkeys as P
    from src.shared.middleware.audit_logger import log_audit_event

    from src.modules.authentication import account_links as L

    payload, user = await _me(request, db)
    try:
        await L.ensure_not_last(db, user, "passkey")
    except L.LastWayIn as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    if not await P.remove(db, str(payload["sub"]), _uuid_or_404(passkey_id)):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This passkey is no longer here.")
    await log_audit_event("passkey_removed", category="security", user_id=str(payload["sub"]), action="passkey_remove",
                          ip_address=abuse.address(request) or None)
    return {"ok": True}


def _uuid_or_404(value: str) -> str:
    import uuid

    try:
        return str(uuid.UUID(value))
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This passkey is no longer here.")


@router.post("/auth/passkeys/login/options")
async def passkeys_login_options() -> Dict[str, Any]:
    from src.modules.authentication import passkeys as P

    _reject_if_passkeys_off()
    return P.login_options()


@router.post("/auth/passkeys/login/verify")
async def passkeys_login_verify(body: PasskeyVerifyRequest, request: Request, response: Response,
                                db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Sign in with a passkey. Accounts that sign in through Supabase get a one-time token the page turns into a
    Supabase session; others get this server's session, marked as a passkey sign-in."""
    import time as _time

    from src.modules.authentication import passkeys as P
    from src.shared.middleware.audit_logger import log_audit_event
    from src.shared.security_policy import account_off

    _reject_if_passkeys_off()
    ip = abuse.address(request) or None
    try:
        user_id = await P.login(db, body.challenge_id, body.credential)
    except P.PasskeyError as exc:
        await log_audit_event("login_failed", category="security", action="passkey_login", ip_address=ip)
        raise _passkey_error(exc) from exc
    user = await get_user_by_id(db, user_id)
    if not user or account_off(getattr(user, "is_active", None), getattr(user, "status", None)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="This account is switched off. Contact your administrator or Aicser support.")
    await log_audit_event("login", category="security", user_id=str(user.id), action="passkey_login", ip_address=ip)
    if str(getattr(user, "provider", "") or "") == "supabase":
        try:
            hashed = await P.supabase_session_hint(user.email)
        except P.PasskeyError as exc:
            raise _passkey_error(exc) from exc
        if hashed:
            return {"supabase": {"token_hash": hashed, "email": user.email}}
    token = create_access_token(str(user.id), user.email,
                                extra_claims={"amr": ["webauthn"], "auth_time": int(_time.time())})
    _set_auth_cookie(response, token)
    base = LoginResponse.model_validate(user, from_attributes=True).model_copy(update={"access_token": token})
    return base.model_dump(mode="json")


# ── ways to sign in, and bringing in another account ─────────────────────────────────────────────────────────────

MERGE_FRESH_S = 15 * 60


class MergeTicketRequest(BaseModel):
    ticket: str = Field(min_length=20, max_length=2048)


async def _me(request: Request, db: AsyncSession):
    payload = await _person(request)
    user = await get_user_by_id(db, str(payload["sub"]))
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Please sign in again.")
    return payload, user


@router.get("/auth/sign-in-methods")
async def sign_in_methods(request: Request, db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    from src.modules.authentication import account_links as L

    _, user = await _me(request, db)
    return await L.ways_in(db, user)


@router.delete("/auth/sign-in-methods/telegram")
async def sign_in_methods_drop_telegram(request: Request, db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    from src.modules.authentication import account_links as L
    from src.shared.middleware.audit_logger import log_audit_event

    _, user = await _me(request, db)
    if not user.telegram_chat_id:
        return {"ok": True}
    try:
        await L.unlink_telegram(db, user)
    except L.LastWayIn as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    await log_audit_event("telegram_unlinked", category="security", user_id=str(user.id), action="telegram_unlink",
                          ip_address=abuse.address(request) or None)
    return {"ok": True}


@router.delete("/auth/sign-in-methods/linked/{linked_id}")
async def sign_in_methods_unlink(linked_id: str, request: Request,
                                 db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    from src.modules.authentication import account_links as L
    from src.shared.middleware.audit_logger import log_audit_event

    _, user = await _me(request, db)
    try:
        done = await L.unlink_account(db, user, linked_id)
    except L.LastWayIn as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    if not done:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This sign-in is no longer linked.")
    await log_audit_event("account_unlinked", category="security", user_id=str(user.id), action="account_unlink",
                          resource_type="user", resource_id=linked_id, ip_address=abuse.address(request) or None)
    return {"ok": True}


@router.post("/auth/merge/start")
async def merge_start(request: Request, db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """A ticket for bringing another account into this one (10 minutes, once)."""
    from src.modules.authentication import account_links as L

    _reject_if_passkeys_off()
    _, user = await _me(request, db)
    return {"ticket": L.start(str(user.id)), "expires_in": L.MERGE_TTL_S}


def _fresh_or_refuse(payload: Dict[str, Any]) -> None:
    import time as _time

    signed_in = payload.get("auth_time") or payload.get("iat") or 0
    if int(_time.time()) - int(signed_in) > MERGE_FRESH_S:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="Sign in again with this account to continue.")


@router.post("/auth/merge/preview")
async def merge_preview(body: MergeTicketRequest, request: Request,
                        db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    from src.modules.authentication import account_links as L

    _reject_if_passkeys_off()
    payload, user = await _me(request, db)
    try:
        if L.read(body.ticket)["keep"] == str(user.id):
            return {"same_account": True}
        out = await L.preview(db, body.ticket, str(user.id))
    except L.MergeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    import time as _time

    signed_in = payload.get("auth_time") or payload.get("iat") or 0
    out["sign_in_again"] = int(_time.time()) - int(signed_in) > MERGE_FRESH_S
    return out


@router.post("/auth/merge/confirm")
async def merge_confirm(body: MergeTicketRequest, request: Request, response: Response,
                        db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Bring the signed-in account into the one that made the ticket. This session ends; sign in to the kept one."""
    from src.modules.authentication import account_links as L
    from src.shared.middleware.audit_logger import log_audit_event

    _reject_if_passkeys_off()
    payload, user = await _me(request, db)
    _fresh_or_refuse(payload)
    try:
        out = await L.merge(db, body.ticket, str(user.id))
    except L.MergeError as exc:
        await db.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except DBAPIError as exc:
        await db.rollback()
        logger.warning("account merge rolled back: %s", type(exc).__name__)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                            detail="Nothing was changed. Try again in a minute.") from exc
    ip = abuse.address(request) or None
    for who in (out["target_id"], out["source_id"]):
        await log_audit_event("account_merged", category="security", user_id=who, action="account_merge",
                              resource_type="user", resource_id=out["source_id"], ip_address=ip,
                              metadata={"into": out["target_id"], "moved": out["moved"], "kept": out["kept"]})
    clear_auth_token_cookie(response)
    return {"ok": True, "keep": out["keep"], "telegram": out["telegram"]}


class PasswordCheckRequest(BaseModel):
    password: str = Field(min_length=1, max_length=256)


@router.post("/auth/password-check")
async def password_check(body: PasswordCheckRequest) -> Dict[str, Any]:
    """Whether a password is known from data leaks, asked by the apps before they hand a new password to another
    sign-in service (Supabase), where this server never sees it. Nothing is stored or logged; limited per address."""
    from src.shared.leaked_passwords import MESSAGE, leaked

    bad = await leaked(body.password)
    return {"leaked": bad, **({"message": MESSAGE} if bad else {})}


@router.post("/auth/forgot-password", response_model=PasswordResetMessageResponse)
async def forgot_password(
    body: ForgotPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_async_session),
):
    from src.shared import captcha

    await captcha.require(body.captcha_token, abuse.address(request) or None)
    await request_password_reset(
        db,
        body.email,
        request_ip=abuse.address(request) or None,
        user_agent=request.headers.get("user-agent"),
    )
    return {"message": PASSWORD_RESET_PUBLIC_MESSAGE}


@router.post("/auth/reset-password", response_model=PasswordResetMessageResponse)
async def reset_password(
    body: ResetPasswordRequest,
    db: AsyncSession = Depends(get_async_session),
):
    try:
        await reset_password_with_token_or_code(
            db,
            password=body.password,
            token=body.token,
            email=str(body.email) if body.email else None,
            code=body.code,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return {"message": "Password updated. You can sign in with your new password."}


@router.post("/auth/change-password")
async def change_password(
    body: ChangePasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_async_session),
):
    from src.modules.authentication.deps.auth_bearer import get_current_user

    payload = await get_current_user(request)
    try:
        await change_user_password(db, str(payload["sub"]), body.password, body.current_password)
    except ValueError as e:
        detail = str(e)
        from src.shared.leaked_passwords import MESSAGE as LEAKED

        status_code = (
            status.HTTP_401_UNAUTHORIZED if detail in ("Current password is incorrect", "Invalid verification code")
            else status.HTTP_400_BAD_REQUEST if detail == LEAKED else status.HTTP_404_NOT_FOUND
        )
        raise HTTPException(status_code=status_code, detail=detail)
    return {"message": "Password updated"}


@router.post("/auth/2fa/verify-login", response_model=UserResponse)
async def two_factor_verify_login(
    body: TwoFactorVerifyLoginRequest,
    response: Response,
    db: AsyncSession = Depends(get_async_session),
):
    """Second step of login for accounts with TOTP enabled: redeem the pending-login
    token from /auth/login with a 6-digit code or a backup code, and issue the real
    session token/cookie."""
    try:
        user = await resolve_pending_two_factor_login(
            db, body.login_token, code=body.code, backup_code=body.backup_code
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(e))
    token = create_access_token(str(user.id), user.email)
    _set_auth_cookie(response, token)
    return UserResponse.model_validate(user, from_attributes=True).model_copy(update={"access_token": token})


@router.get("/auth/2fa/status", response_model=TwoFactorStatusResponse)
async def two_factor_status(request: Request, db: AsyncSession = Depends(get_async_session)):
    from src.modules.authentication.deps.auth_bearer import get_current_user

    payload = await get_current_user(request)
    try:
        return await get_totp_status(db, str(payload["sub"]))
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.post("/auth/2fa/enroll/start", response_model=TwoFactorEnrollStartResponse)
async def two_factor_enroll_start(request: Request, db: AsyncSession = Depends(get_async_session)):
    """Generate a new TOTP secret and return its otpauth:// provisioning URI (for a QR
    code) plus the raw secret (manual-entry fallback). Does NOT enable 2FA yet -- the
    secret is stored pending until /auth/2fa/enroll/confirm verifies a code against it."""
    from src.modules.authentication.deps.auth_bearer import get_current_user

    payload = await get_current_user(request)
    try:
        data = await start_totp_enrollment(db, str(payload["sub"]))
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return data


@router.post("/auth/2fa/enroll/confirm", response_model=TwoFactorEnrollConfirmResponse)
async def two_factor_enroll_confirm(
    body: TwoFactorEnrollConfirmRequest,
    request: Request,
    db: AsyncSession = Depends(get_async_session),
):
    """Verify a 6-digit code against the pending secret; on success, enables 2FA and
    returns a fresh set of backup codes. The backup codes are shown here once only --
    the server keeps only their hashes."""
    from src.modules.authentication.deps.auth_bearer import get_current_user

    payload = await get_current_user(request)
    try:
        backup_codes = await confirm_totp_enrollment(db, str(payload["sub"]), body.code)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    from src.shared.security_policy import forget

    forget(str(payload["sub"]))  # an organization that requires two-step sign-in lets them in at once
    return {"enabled": True, "backup_codes": backup_codes}


@router.post("/auth/2fa/disable")
async def two_factor_disable(
    body: TwoFactorDisableRequest,
    request: Request,
    db: AsyncSession = Depends(get_async_session),
):
    """Disable 2FA and clear the stored secret/backup codes. Requires the current
    password (same re-authentication rule as /auth/change-password) when the account
    has one, so a hijacked session alone can't strip 2FA off the account."""
    from src.modules.authentication.deps.auth_bearer import get_current_user

    payload = await get_current_user(request)
    from src.shared.security_policy import requires_two_step

    if await requires_two_step(str(payload.get("sub"))):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="Your organization requires two-step sign-in, so it can't be turned off.")
    try:
        await disable_totp(db, str(payload["sub"]), body.password, body.code)
    except ValueError as e:
        detail = str(e)
        status_code = (
            status.HTTP_401_UNAUTHORIZED if detail == "Current password is incorrect" else status.HTTP_400_BAD_REQUEST
        )
        raise HTTPException(status_code=status_code, detail=detail)
    return {"success": True}


@router.get("/auth/me", response_model=UserResponse)
async def me(request: Request, db: AsyncSession = Depends(get_async_session)):
    from src.modules.authentication.deps.auth_bearer import get_current_user
    user_payload = await get_current_user(request)
    from src.modules.authentication.service import get_user_by_id
    user = await get_user_by_id(db, user_payload["sub"])
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    raw = request.cookies.get(COOKIE_NAME)
    base = UserResponse.model_validate(user, from_attributes=True)
    if raw:
        return base.model_copy(update={"access_token": raw})
    return base


@router.get("/auth/whoami")
async def whoami(request: Request):
    token = request.cookies.get("auth_token")
    return {"has_token": bool(token)}


@router.get("/auth/session", response_model=MarketingSessionResponse)
async def marketing_session(request: Request, db: AsyncSession = Depends(get_async_session)):
    """Logged-in chrome for sibling marketing origins. No access_token / JWT in the body."""
    if not request.cookies.get(COOKIE_NAME):
        return MarketingSessionResponse(logged_in=False)
    try:
        from src.modules.authentication.deps.auth_bearer import get_current_user

        user_payload = await get_current_user(request)
    except HTTPException:
        return MarketingSessionResponse(logged_in=False)
    except Exception:
        logger.debug("marketing_session: auth resolve failed", exc_info=True)
        return MarketingSessionResponse(logged_in=False)

    from src.modules.user.service import UserService

    profile = await UserService(db).get_profile(str(user_payload["sub"]))
    if not profile:
        return MarketingSessionResponse(logged_in=False)

    avatar_url = profile.get("avatar_url")
    if avatar_url:
        try:
            from src.modules.user.avatar_storage_service import generate_avatar_sas_url

            avatar_url = generate_avatar_sas_url(avatar_url)
        except Exception:
            logger.debug("marketing_session: avatar resolve skipped", exc_info=True)

    return MarketingSessionResponse(
        logged_in=True,
        email=profile.get("email"),
        username=profile.get("username"),
        first_name=profile.get("first_name"),
        last_name=profile.get("last_name"),
        avatar_url=avatar_url,
    )


@router.get("/auth/whoami-raw")
async def whoami_raw(request: Request):
    if is_production():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    return {"cookies": dict(request.cookies), "authorization": request.headers.get("authorization")}


@router.post("/auth/echo")
async def auth_echo(payload: dict | None = None):
    if is_production():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    return {"received": payload}
