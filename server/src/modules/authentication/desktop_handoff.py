"""Signing in to the desktop app through the web page (RFC 8252: system browser, loopback redirect, PKCE).

The app opens ``/desktop-sign-in`` in the system browser with a PKCE challenge and its loopback address
(``http://127.0.0.1:<port>/auth/callback``). The person signs in there as on the web (human check, passkey, two-step
sign-in). The page then asks for a handoff code and sends the browser to the loopback address with it. The app redeems
the code with the verifier only it holds, and gets its own session.

A code is good for two minutes, once, and only with the matching verifier. It is signed with a key of its own
(derived from the server secret), so it can never pass as a session token.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import time
import uuid
from typing import Any, Dict, List, Optional

import jwt

from src.core.config import settings

TTL_S = 120
_KIND = "desktop_handoff"
_USED = "auth:desktop_handoff_used:"
REDIRECT = re.compile(r"^http://127\.0\.0\.1:(\d{2,5})/auth/callback$")
CHALLENGE = re.compile(r"^[A-Za-z0-9_-]{43}$")  # BASE64URL(SHA256(verifier)), no padding
_used_here: Dict[str, float] = {}


class HandoffError(ValueError):
    pass


def _key() -> bytes:
    return hmac.new(str(settings.SECRET_KEY).encode(), b"aicser-desktop-handoff-v1", hashlib.sha256).digest()


def valid_redirect(uri: str) -> bool:
    m = REDIRECT.match(uri or "")
    return bool(m) and 1024 <= int(m.group(1)) <= 65535


def issue(user_id: str, email: str, challenge: str, amr: Optional[List[str]] = None) -> str:
    if not CHALLENGE.match(challenge or ""):
        raise HandoffError("The app's request is incomplete. Start signing in from the app again.")
    now = int(time.time())
    return jwt.encode({"kind": _KIND, "sub": str(user_id), "email": email, "ch": challenge, "amr": amr or ["pwd"],
                       "iat": now, "exp": now + TTL_S, "jti": uuid.uuid4().hex}, _key(), algorithm="HS256")


def _verifier_matches(verifier: str, challenge: str) -> bool:
    digest = base64.urlsafe_b64encode(hashlib.sha256((verifier or "").encode()).digest()).rstrip(b"=").decode()
    return hmac.compare_digest(digest, challenge)


def _first_use(jti: str) -> bool:
    try:
        from src.core.cache import cache
    except Exception:  # noqa: BLE001
        cache = None
    if cache is not None:
        try:
            if cache.exists(_USED + jti):
                return False
            cache.set(_USED + jti, 1, ttl=TTL_S * 2)
            return True
        except Exception:  # noqa: BLE001 - fall back to this process
            pass
    now = time.time()
    for k, t in list(_used_here.items()):
        if now - t > TTL_S * 2:
            _used_here.pop(k, None)
    if jti in _used_here:
        return False
    _used_here[jti] = now
    return True


def redeem(code: str, verifier: str) -> Dict[str, Any]:
    """The code's claims (sub, email, amr) when it is fresh, unused and matches the verifier."""
    try:
        claims = jwt.decode(code, _key(), algorithms=["HS256"])
    except jwt.PyJWTError as exc:
        raise HandoffError("This sign-in link has expired. Start signing in from the app again.") from exc
    if claims.get("kind") != _KIND or not _verifier_matches(verifier, str(claims.get("ch") or "")):
        raise HandoffError("This sign-in link isn't for this app. Start signing in from the app again.")
    if not _first_use(str(claims.get("jti") or "")):
        raise HandoffError("This sign-in link was already used. Start signing in from the app again.")
    return claims
