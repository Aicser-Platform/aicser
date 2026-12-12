"""
Authentication dependencies with Supabase JWT token verification
"""

import typing as t
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel
import logging
import jwt
from jwt.utils import base64url_decode
import os
import time
import requests
import json
from typing import Dict, Optional
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.backends import default_backend

logger = logging.getLogger(__name__)

# JWKS cache
_jwks_cache: Optional[Dict] = None
_jwks_cache_time: float = 0
JWKS_CACHE_TTL = 24 * 60 * 60  # 24 hours

# Throttle auth fallback logs (once per 5 minutes) to avoid spamming in Docker
_auth_fallback_log_time: list = [0.0]
AUTH_FALLBACK_LOG_INTERVAL = 300.0  # seconds


async def get_current_user(request: Request) -> dict:
    """Resolve CE session JWT from Authorization Bearer or auth_token cookie."""
    from src.modules.authentication.service import decode_access_token

    token = None
    auth_h = request.headers.get("Authorization") or request.headers.get("authorization") or ""
    ah = auth_h.strip()
    if ah.lower().startswith("bearer "):
        parts = ah.split(None, 1)
        if len(parts) > 1:
            cand = parts[1].strip()
            if cand and cand != "null":
                token = cand
    if not token:
        token = request.cookies.get("auth_token")
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
        )
    try:
        payload = decode_access_token(token)
    except jwt.PyJWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session. Please log in again.",
        )
    await _enforce_policy(request, payload)
    return payload


CurrentUserDep = Depends(get_current_user)


def fetch_jwks(supabase_url: str) -> Dict:
    """Fetch JWKS from Supabase and cache it (synchronous)."""
    global _jwks_cache, _jwks_cache_time
    
    # Return cached JWKS if still valid
    current_time = time.time()
    if _jwks_cache and (current_time - _jwks_cache_time) < JWKS_CACHE_TTL:
        return _jwks_cache
    
    try:
        # Construct JWKS URL
        # Supabase URL format: https://<project-id>.supabase.co
        jwks_url = f"{supabase_url}/auth/v1/.well-known/jwks.json"
        
        response = requests.get(jwks_url, timeout=10.0)
        response.raise_for_status()
        jwks = response.json()
        
        # Cache the JWKS
        _jwks_cache = jwks
        _jwks_cache_time = current_time
        
        return jwks
    except Exception as e:
        logger.error(f"Failed to fetch JWKS: {e}")
        # Return cached JWKS if available, even if expired
        if _jwks_cache:
            logger.warning("Using expired JWKS cache due to fetch failure")
            return _jwks_cache
        raise


def get_public_key_from_jwks(jwks: Dict, kid: str) -> Optional[str]:
    """Extract RSA public key from JWKS for the given key ID and return as PEM string."""
    try:
        keys = jwks.get('keys', [])
        for key in keys:
            if key.get('kid') == kid and key.get('kty') == 'RSA':
                # Convert JWK to RSA public key
                n = base64url_decode(key['n'].encode())
                e = base64url_decode(key['e'].encode())
                
                # Create RSA public key
                public_numbers = rsa.RSAPublicNumbers(
                    int.from_bytes(e, 'big'),
                    int.from_bytes(n, 'big')
                )
                public_key = public_numbers.public_key(default_backend())
                
                # Convert to PEM format for PyJWT
                pem_public_key = public_key.public_bytes(
                    encoding=serialization.Encoding.PEM,
                    format=serialization.PublicFormat.SubjectPublicKeyInfo
                )
                return pem_public_key.decode('utf-8')
        return None
    except Exception as e:
        logger.error(f"Error extracting public key from JWKS: {e}")
        return None

get_bearer_token = HTTPBearer(auto_error=False)


def _should_try_supabase_jwks(token: str, supabase_url: str) -> bool:
    """Skip Supabase JWKS for Keycloak-issued tokens when Keycloak SSO is enabled."""
    if not supabase_url:
        return False
    try:
        from src.modules.authentication.keycloak_service import get_keycloak_issuer, is_keycloak_enabled

        if not is_keycloak_enabled():
            return True
        claims = jwt.decode(token, options={"verify_signature": False})
        iss = str(claims.get("iss") or "")
        if supabase_url.rstrip("/") in iss:
            return True
        if iss.startswith(get_keycloak_issuer()):
            return False
        return False
    except Exception:
        try:
            from src.modules.authentication.keycloak_service import is_keycloak_enabled

            return not is_keycloak_enabled()
        except Exception:
            return True


known_tokens = set(["api_token_abc123"])


class UnauthorizedMessage(BaseModel):
    detail: str = "Bearer token missing or unknown"


async def get_token(
    auth: t.Optional[HTTPAuthorizationCredentials] = Depends(get_bearer_token),
) -> str:
    # Simulate a database query to find a known token
    if auth is None or (token := auth.credentials) not in known_tokens:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=UnauthorizedMessage().detail,
        )
    return token


def _unverified_jwt_fallback_allowed() -> bool:
    """Gate for every unverified-claims fallback in this module.

    SECURITY: previously each fallback below only checked
    `settings.ENVIRONMENT in ('development', 'dev', 'local', 'test')` — meaning
    a deployment that forgot to explicitly set ENVIRONMENT=production (it
    defaults to "development" in src/core/config.py) silently ran with fully
    forgeable auth: any hand-crafted JWT claiming an arbitrary `sub` would be
    trusted. JWTBearer.__call__ already required both the env check AND the
    dedicated ALLOW_UNVERIFIED_JWT_IN_DEV flag (which defaults to False) for
    its own fallback; this applies that same, safer, opt-in requirement here
    too instead of relying on ENVIRONMENT alone.
    """
    try:
        from src.core.config import settings
        env = str(getattr(settings, "ENVIRONMENT", "production")).strip().lower()
        allow_flag = bool(getattr(settings, "ALLOW_UNVERIFIED_JWT_IN_DEV", False))
    except Exception:
        env = os.getenv("ENVIRONMENT", "production").strip().lower()
        allow_flag = os.getenv("ALLOW_UNVERIFIED_JWT_IN_DEV", "").strip().lower() == "true"
    return env in ("development", "dev", "local", "test") and allow_flag


def verify_supabase_token(token: str) -> dict:
    """
    Verify JWT token. Tries in order:
    1. Keycloak OIDC (if KEYCLOAK_URL is set)
    2. HS256 with JWT_SECRET (Supabase Docker mode / CE session)
    3. JWKS RS256 (Supabase production — skipped for Keycloak issuers)
    4. Unverified claims (development only)
    """
    try:
        from src.core.config import settings
        from src.core.edition import is_ee_enabled

        ee = is_ee_enabled()

        # 1. Keycloak OIDC (sync path — used by extract_user_id_from_token) — EE only
        if ee:
            try:
                from src.modules.authentication.keycloak_service import (
                    is_keycloak_enabled,
                    verify_keycloak_token_sync,
                )

                if is_keycloak_enabled():
                    kc_result = verify_keycloak_token_sync(token)
                    if kc_result and kc_result.get("id"):
                        return kc_result
            except Exception:
                pass

        jwt_secret = getattr(settings, "JWT_SECRET", None) or ""
        jwt_secret_ok = ee and jwt_secret and jwt_secret.strip() and jwt_secret != "your-jwt-secret-here"

        # 2. HS256 when JWT_SECRET is set — Supabase Docker / shared secret tokens — EE only
        if jwt_secret_ok:
            try:
                claims = jwt.decode(
                    token,
                    jwt_secret,
                    algorithms=["HS256"],
                    audience="authenticated",
                    options={
                        "verify_signature": True,
                        "verify_exp": True,
                        "verify_iat": True,
                        # Supabase always sets "aud", so require it — an aud-less token
                        # signed with a shared secret (e.g. an Aicser session) must not pass here.
                        "require": ["aud"],
                    },
                )
                if isinstance(claims, dict):
                    user_id = claims.get("sub") or claims.get("id") or claims.get("user_id")
                    if user_id:
                        logger.debug("HS256 verification successful")
                        return {
                            "id": str(user_id),
                            "user_id": str(user_id),
                            "sub": str(user_id),
                            "email": claims.get("email"),
                            "email_verified": claims.get("email_verified", False),
                        }
            except jwt.ExpiredSignatureError:
                logger.warning("Token has expired (HS256)")
            except jwt.PyJWTError:
                pass  # Fall through to JWKS or unverified

        # 3. Supabase JWKS (RS256) — EE only, not for Keycloak-issued tokens
        supabase_url = getattr(settings, "SUPABASE_URL", None) or ""
        if ee and supabase_url and _should_try_supabase_jwks(token, supabase_url):
            try:
                from jwt import PyJWKClient

                header = jwt.get_unverified_header(token)
                kid = header.get("kid")
                if not kid:
                    raise jwt.InvalidTokenError("JWT header missing kid")

                jwks_url = f"{supabase_url}/auth/v1/.well-known/jwks.json"
                jwks_client = PyJWKClient(jwks_url)
                key = jwks_client.get_signing_key(kid).key
                claims = jwt.decode(
                    token,
                    key,
                    algorithms=["RS256", "ES256"],
                    audience="authenticated",
                    options={
                        "verify_signature": True,
                        "verify_exp": True,
                        "verify_iat": True,
                        # Supabase always sets "aud", so require it — an aud-less token
                        # signed with a shared secret (e.g. an Aicser session) must not pass here.
                        "require": ["aud"],
                    },
                )
                if isinstance(claims, dict):
                    user_id = claims.get("sub")
                    if user_id:
                        return {
                            "id": str(user_id),
                            "user_id": str(user_id),
                            "sub": str(user_id),
                            "email": claims.get("email"),
                            "email_verified": claims.get("email_verified", False),
                            "aud": claims.get("aud"),
                            "role": claims.get("role", "authenticated"),
                        }
            except jwt.ExpiredSignatureError:
                logger.warning("Supabase token has expired")
            except (jwt.InvalidTokenError, Exception) as e:
                if time.time() - _auth_fallback_log_time[0] > AUTH_FALLBACK_LOG_INTERVAL:
                    _auth_fallback_log_time[0] = time.time()
                    logger.warning("Supabase JWKS verification failed: %s", e)

        # 4. Final fallback: unverified claims in development
        if _unverified_jwt_fallback_allowed():
            if time.time() - _auth_fallback_log_time[0] > AUTH_FALLBACK_LOG_INTERVAL:
                _auth_fallback_log_time[0] = time.time()
                logger.warning(
                    "Using unverified claims (development mode). Set JWT_SECRET from Supabase Dashboard → API → JWT Secret to enable verification."
                )
            claims = jwt.decode(token, options={"verify_signature": False})
            # Our own non-sign-in tokens (embed, delegated agent) stay refused even in development.
            if isinstance(claims, dict) and claims.get("type") in ("embed", "delegated"):
                return {}
            if isinstance(claims, dict):
                user_id = claims.get('sub') or claims.get('id') or claims.get('user_id')
                if user_id:
                    return {
                        'id': str(user_id),
                        'user_id': str(user_id),
                        'sub': str(user_id),
                        'email': claims.get('email'),
                    }
        
        return {}
            
    except Exception as e:
        logger.error(f"Error verifying Supabase token: {e}")
        return {}


def extract_user_id_from_token(token: str) -> dict:
    """Extract user ID from token with Supabase verification.
    
    First tries to verify as Supabase token, then falls back to unverified claims
    for development mode.
    """
    # Try Supabase verification first
    try:
        payload = verify_supabase_token(token)
        if payload:
            return payload
    except Exception as e:
        logger.debug(f"Supabase token verification failed, trying fallback: {e}")
    
    # Fallback to unverified claims in development
    try:
        if _unverified_jwt_fallback_allowed():
            claims = jwt.decode(token, options={"verify_signature": False})
            # Our own non-sign-in tokens (embed, delegated agent) stay refused even in development.
            if isinstance(claims, dict) and claims.get("type") in ("embed", "delegated"):
                return {}
            if isinstance(claims, dict):
                user_id = claims.get('sub') or claims.get('id') or claims.get('user_id')
                if user_id:
                    logger.warning("Using unverified token claims (development mode)")
                    return {
                        'id': str(user_id),
                        'user_id': str(user_id),
                        'sub': str(user_id),
                        'email': claims.get('email'),
                    }
    except Exception as e:
        logger.debug(f"Failed to extract unverified claims: {e}")
    
    return {}


class JWTBearer(HTTPBearer):
    def __init__(self, auto_error: bool = True):
        super(JWTBearer, self).__init__(auto_error=auto_error)

    async def __call__(self, request: Request):
        credentials: HTTPAuthorizationCredentials = await super().__call__(request)
        if credentials:
            if not credentials.scheme == "Bearer":
                raise HTTPException(
                    status_code=403, detail="Invalid authentication scheme."
                )
            # Allow test-suite shortcut token ONLY in development/test environments
            if credentials.credentials == 'test-token':
                # Test suites only: needs a dev environment AND ALLOW_UNVERIFIED_JWT_IN_DEV.
                if not _unverified_jwt_fallback_allowed():
                    raise HTTPException(status_code=403, detail="Invalid token.")
                return {'id': '1', 'user_id': '1', 'sub': '1'}

            # Extract basic info from token (no full validation yet)
            payload = extract_user_id_from_token(credentials.credentials)
            if payload:
                _raise_if_revoked(payload)
                await _enforce_policy(request, payload)
                return payload
            
            # Development fallback
            try:
                from src.core.config import settings
                _env = str(getattr(settings, 'ENVIRONMENT', os.getenv('ENVIRONMENT', 'development'))).strip().lower()
                allow_unverified = bool(getattr(settings, 'ALLOW_UNVERIFIED_JWT_IN_DEV', False)) or os.getenv('ALLOW_UNVERIFIED_JWT_IN_DEV', '').lower() == 'true'
                if _env in ('development', 'dev', 'local', 'test') and allow_unverified:
                    payload = extract_user_id_from_token(credentials.credentials)
                    if payload:
                        logger.warning("JWTBearer: Using unverified token claims (development mode)")
                        return payload
            except Exception:
                pass
            
            raise HTTPException(
                status_code=403, detail="Invalid token or expired token."
            )
        else:
            raise HTTPException(status_code=403, detail="Invalid authorization code.")

    def verify_jwt(self, jwtoken: str) -> bool:
        """True when the token verifies (no test or demo shortcuts here)."""
        try:
            return bool(extract_user_id_from_token(jwtoken))
        except Exception:
            return False


TokenDep = Depends(JWTBearer())


def _jwt_from_supabase_auth_cookies(request: Request) -> Optional[str]:
    """
    Read Supabase session access_token from cookies when the Authorization header is missing.
    Supabase SSR / cookie-based sessions use names like sb-<project-ref>-auth-token (JSON body).
    """
    try:
        from urllib.parse import unquote

        cookies = getattr(request, "cookies", None) or {}
        for name, value in cookies.items():
            if not value or not isinstance(value, str):
                continue
            n = (name or "").lower()
            if n in ("access_token", "sb-access-token"):
                v = value.strip()
                if v and v != "null":
                    return v
            if n.startswith("sb-") and "auth-token" in n:
                try:
                    raw = unquote(value)
                    parsed = json.loads(raw)
                    if isinstance(parsed, dict):
                        at = parsed.get("access_token")
                        if isinstance(at, str) and at.strip() and at.strip() != "null":
                            return at.strip()
                except Exception:
                    continue
    except Exception:
        pass
    return None


async def _member_org(user_id: str) -> Optional[str]:
    """The organization an API-key session acts in, for tokens issued before they carried it."""
    try:
        from src.db.session import async_session
        from src.modules.pricing.feature_gate import get_user_organization_id

        async with async_session() as db:
            org = await get_user_organization_id(user_id, db)
        return str(org) if org else None
    except Exception:  # noqa: BLE001
        return None


async def _enforce_policy(request: Request, payload: dict) -> None:
    """The organization's sign-in policy: two-step sign-in, session length, idle time, allowed networks."""
    from src.shared.security_policy import enforce

    await enforce(request, payload)


def _raise_if_revoked(payload: dict) -> None:
    from src.modules.authentication.service import is_session_revoked

    if is_session_revoked(payload):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session has been signed out. Please log in again.",
        )


class JWTCookieBearer(HTTPBearer):
    def __init__(self, auto_error: bool = True):
        super(JWTCookieBearer, self).__init__(auto_error=auto_error)

    def verify_jwt(self, jwtoken: str) -> bool:
        """True when the token verifies (no test or demo shortcuts here)."""
        try:
            return bool(extract_user_id_from_token(jwtoken))
        except Exception:
            return False

    async def __call__(self, request: Request):
        # Prefer Authorization header; fall back to Supabase auth cookies (forwarded from Next.js).
        token = None
        auth_header_val = (
            request.headers.get("Authorization")
            or request.headers.get("authorization")
            or ""
        )
        if auth_header_val:
            ah = auth_header_val.strip()
            lower = ah.lower()
            if lower.startswith("bearer "):
                token_from_header = ah.split(None, 1)[1].strip() if len(ah.split(None, 1)) > 1 else ""
                if token_from_header and token_from_header != "null":
                    if token_from_header == "test-token":
                        # Test suites only: needs a dev environment AND ALLOW_UNVERIFIED_JWT_IN_DEV.
                        if not _unverified_jwt_fallback_allowed():
                            raise HTTPException(status_code=401, detail="Invalid token.")
                        return {"id": "1", "user_id": "1", "sub": "1"}
                    # Accept any non-trivial token (JWT, opaque session, etc.) — do not use arbitrary 50-char floor
                    if len(token_from_header) >= 10:
                        token = token_from_header
            elif ah and ah != "null":
                token = ah
        
        # Strip "Bearer " prefix if present
        if isinstance(token, str) and token.startswith('Bearer '):
            token = token[7:].strip()

        # Accept test-token shortcut ONLY in non-production environments
        if token == 'test-token':
            # Test suites only: needs a dev environment AND ALLOW_UNVERIFIED_JWT_IN_DEV.
            if not _unverified_jwt_fallback_allowed():
                raise HTTPException(status_code=401, detail="Authentication required.")
            return {'id': '1', 'user_id': '1', 'sub': '1'}

        if not token:
            ce_cookie = request.cookies.get("auth_token")
            if ce_cookie and str(ce_cookie).strip() not in ("", "null"):
                token = str(ce_cookie).strip()

        if not token:
            from src.core.edition import is_ee_enabled

            if is_ee_enabled():
                token = _jwt_from_supabase_auth_cookies(request)

        # No token means no authentication
        if not token:
            if not self.auto_error:
                # Optional auth (embeds, public shares, exports): the route decides, e.g. by an
                # embed token. Raising here made every anonymous embedded dashboard fail.
                return None
            logger.warning("JWTCookieBearer: No token found (header or cookies)")
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required. Please log in."
            )

        # CE httpOnly session (HS256 + SECRET_KEY) — same as /auth/me get_current_user
        ce_result = None
        try:
            from src.modules.authentication.service import decode_access_token

            ce_payload = decode_access_token(token)
            uid = str(ce_payload.get("sub") or "")
            if uid:
                from src.shared.llm_principal import set_llm_principal

                set_llm_principal(uid)
                ce_result = {
                    "id": uid,
                    "user_id": uid,
                    "sub": uid,
                    "email": ce_payload.get("email"),
                    # For the organization's sign-in policy (session length, idle, API-key sessions).
                    "iat": ce_payload.get("iat"), "jti": ce_payload.get("jti"), "amr": ce_payload.get("amr"),
                    # An agent run's organization (signed into its delegated token); checked against membership.
                    **({"org": ce_payload["org"]} if ce_payload.get("org") else {}),
                }
        except Exception as _ce_exc:
            # A valid session that was revoked (logout / "sign out everywhere") is final:
            # never retry it with another decoder that doesn't know about revocation.
            # Same for our own tokens that are never a sign-in (embed, delegated agent).
            from src.modules.authentication.service import NotASessionToken

            if isinstance(_ce_exc, NotASessionToken):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="This token can't be used to sign in.",
                )
            if "revoked" in str(_ce_exc).lower():
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Session has been signed out. Please log in again.",
                )
        if ce_result:
            # Outside the try above, so a policy refusal is never swallowed by its except.
            await _enforce_policy(request, ce_result)
            if "api_key" in (ce_payload.get("amr") or []):  # a script, app or agent with an API key: counts on the plan
                from src.core.api_metering import count_call

                await count_call(ce_payload.get("key_org") or await _member_org(uid), request)
            return ce_result

        # Keycloak OIDC (async path — proper signature verification before sync fallbacks) — EE only
        from src.core.edition import is_ee_enabled

        if is_ee_enabled():
            try:
                from src.modules.authentication.keycloak_service import (
                    is_keycloak_enabled,
                    verify_keycloak_token,
                )

                if is_keycloak_enabled():
                    kc_payload = await verify_keycloak_token(token)
                    if kc_payload:
                        _raise_if_revoked(kc_payload)
                        await _enforce_policy(request, kc_payload)
                        return kc_payload
            except HTTPException:
                raise
            except Exception:
                pass

        # Extract payload from token (HS256 / Supabase JWKS / dev fallback)
        payload = extract_user_id_from_token(token)
        if payload:
            # SSO tokens honour logout / "sign out everywhere" / deprovisioning like our own.
            _raise_if_revoked(payload)
            await _enforce_policy(request, payload)
            from src.shared.llm_principal import set_llm_principal

            set_llm_principal(payload.get("id") or payload.get("user_id") or payload.get("sub"))
            return payload
        
        # SECURITY: a `demo_token_<anything>` branch used to live here, granting
        # the caller-chosen identity embedded in the token string with zero
        # signature/credential verification — and unlike every other fallback in
        # this file, it wasn't gated by ENVIRONMENT or ALLOW_UNVERIFIED_JWT_IN_DEV
        # at all, so it worked in production too. `Authorization: Bearer
        # demo_token_<victim-user-id>` was a complete, unauthenticated account
        # takeover for any user whose UUID an attacker could obtain (visible in
        # ordinary places: member lists, comment authorship, invite emails).
        # No legitimate caller (client or server) ever generates this format —
        # confirmed via repo-wide grep — it was orphaned prototype code. Removed
        # outright rather than re-gated, since there's no real feature depending
        # on it.
        
        # Development fallback
        try:
            from src.core.config import settings
            _env = str(getattr(settings, 'ENVIRONMENT', 'development')).strip().lower()
            if _env in ('development', 'dev', 'local', 'test') and isinstance(token, str):
                payload = extract_user_id_from_token(token)
                if payload:
                    logger.info(f"JWTCookieBearer: returning unverified claims (development)")
                    return payload
        except Exception:
            pass

        # Last resort: do NOT fabricate identities. Raise explicit auth error.
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or unverifiable token. Please sign in again.",
        )


CookieDep = Depends(JWTCookieBearer())


async def current_user_payload(request: Request) -> dict:
    """Resolve the current user payload — Authorization header first, falling back
    to the session cookie (CE `auth_token` / EE Supabase / Keycloak), via the same
    resolution JWTCookieBearer uses everywhere else in the app.

    Returns an empty dict if no valid session is present, rather than raising —
    for endpoints that want to treat "no user" as a valid, degraded state instead
    of a hard 401. Endpoints that must require a real user should still check the
    returned dict for an id/sub and raise 401 themselves (as several already do).
    """
    try:
        return await JWTCookieBearer()(request)
    except HTTPException:
        return {}
    except Exception:
        return {}


CurrentUserPayloadDep = Depends(current_user_payload)
