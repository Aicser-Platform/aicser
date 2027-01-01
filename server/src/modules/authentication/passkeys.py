"""Passkeys (WebAuthn): sign in with a fingerprint, face or device PIN, and no password.

A passkey is made in the browser for the signed-in person and kept by their device or password manager; this server
keeps only its public key. Signing in with one proves both "has the device" and "is the person" (user verification
is required), so it also satisfies an organization that requires two-step sign-in.

Where the browser may use them: ``WEBAUTHN_RP_ID`` (the site's domain, e.g. ``aicser.com``) and ``WEBAUTHN_ORIGINS``
(the web app's addresses, comma-separated). Both default to ``FRONTEND_URL``'s host and origin. Challenges live five
minutes in the shared cache (this process only, without one).
"""

from __future__ import annotations

import json
import os
import secrets
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

CHALLENGE_TTL_S = 300
MAX_PASSKEYS = 20
_PREFIX = "auth:passkey_challenge:"
_local: Dict[str, Tuple[float, Dict[str, Any]]] = {}


class PasskeyError(ValueError):
    pass


def rp() -> Tuple[str, List[str]]:
    """(relying party id, allowed origins)."""
    from src.core.config import settings

    front = urlparse(str(getattr(settings, "FRONTEND_URL", "") or "http://localhost:3000"))
    rp_id = os.getenv("WEBAUTHN_RP_ID", "").strip() or (front.hostname or "localhost")
    origins = [o.strip().rstrip("/") for o in os.getenv("WEBAUTHN_ORIGINS", "").split(",") if o.strip()]
    if not origins:
        origins = [f"{front.scheme}://{front.netloc}"]
    return rp_id, origins


def _keep(data: Dict[str, Any]) -> str:
    cid = secrets.token_urlsafe(24)
    try:
        from src.core.cache import cache

        if cache is not None and cache.set(_PREFIX + cid, json.dumps(data), ttl=CHALLENGE_TTL_S):
            return cid
    except Exception:  # noqa: BLE001 - this process, then
        pass
    now = time.time()
    for k, (t, _) in list(_local.items()):
        if now - t > CHALLENGE_TTL_S:
            _local.pop(k, None)
    _local[cid] = (now, data)
    return cid


def _take(cid: str) -> Optional[Dict[str, Any]]:
    """The challenge, once: a second use finds nothing."""
    try:
        from src.core.cache import cache

        if cache is not None:
            raw = cache.get(_PREFIX + cid)
            if raw:
                cache.delete(_PREFIX + cid)
                return json.loads(raw) if isinstance(raw, str) else raw
    except Exception:  # noqa: BLE001
        pass
    held = _local.pop(cid, None)
    if held and time.time() - held[0] <= CHALLENGE_TTL_S:
        return held[1]
    return None


async def list_for(db: AsyncSession, user_id: str) -> List[Dict[str, Any]]:
    rows = (await db.execute(text(
        "SELECT id, name, created_at, last_used_at, backed_up FROM user_passkeys WHERE user_id = CAST(:u AS uuid) "
        "ORDER BY created_at"), {"u": user_id})).mappings().all()
    return [{"id": str(r["id"]), "name": r["name"], "created_at": r["created_at"], "last_used_at": r["last_used_at"],
             "synced": bool(r["backed_up"])} for r in rows]


async def registration_options(db: AsyncSession, user: Any) -> Dict[str, Any]:
    from webauthn import generate_registration_options, options_to_json
    from webauthn.helpers import base64url_to_bytes
    from webauthn.helpers.structs import (AuthenticatorSelectionCriteria, PublicKeyCredentialDescriptor,
                                          ResidentKeyRequirement, UserVerificationRequirement)

    existing = (await db.execute(text("SELECT credential_id FROM user_passkeys WHERE user_id = CAST(:u AS uuid)"),
                                 {"u": str(user.id)})).scalars().all()
    if len(existing) >= MAX_PASSKEYS:
        raise PasskeyError(f"You have {len(existing)} passkeys, the most allowed. Remove one first.")
    rp_id, _ = rp()
    name = user.email or user.username or "Aicser account"
    options = generate_registration_options(
        rp_id=rp_id, rp_name="Aicser", user_id=str(user.id).encode(), user_name=name,
        user_display_name=user.username or name,
        exclude_credentials=[PublicKeyCredentialDescriptor(id=base64url_to_bytes(c)) for c in existing],
        authenticator_selection=AuthenticatorSelectionCriteria(resident_key=ResidentKeyRequirement.REQUIRED,
                                                               user_verification=UserVerificationRequirement.REQUIRED))
    from webauthn.helpers import bytes_to_base64url

    cid = _keep({"purpose": "register", "user": str(user.id), "challenge": bytes_to_base64url(options.challenge)})
    return {"challenge_id": cid, "options": json.loads(options_to_json(options))}


async def register(db: AsyncSession, user_id: str, challenge_id: str, credential: Dict[str, Any],
                   name: Optional[str]) -> Dict[str, Any]:
    from webauthn import verify_registration_response
    from webauthn.helpers import base64url_to_bytes, bytes_to_base64url

    held = _take(challenge_id)
    if not held or held.get("purpose") != "register" or held.get("user") != str(user_id):
        raise PasskeyError("This took too long. Try adding the passkey again.")
    rp_id, origins = rp()
    try:
        done = verify_registration_response(credential=credential, expected_challenge=base64url_to_bytes(held["challenge"]),
                                            expected_rp_id=rp_id, expected_origin=origins, require_user_verification=True)
    except Exception as exc:  # noqa: BLE001 - whatever the browser sent, the answer is the same
        raise PasskeyError("That passkey couldn't be added. Try again.") from exc
    transports = [t for t in ((credential.get("response") or {}).get("transports") or []) if isinstance(t, str)][:6]
    label = (name or "").strip()[:80] or "Passkey"
    row = (await db.execute(text(
        "INSERT INTO user_passkeys (user_id, credential_id, public_key, sign_count, transports, name, backed_up) "
        "VALUES (CAST(:u AS uuid), :c, :k, :n, CAST(:t AS jsonb), :name, :b) ON CONFLICT (credential_id) DO NOTHING "
        "RETURNING id"), {"u": str(user_id), "c": bytes_to_base64url(done.credential_id), "k": done.credential_public_key,
                          "n": int(done.sign_count or 0), "t": json.dumps(transports), "name": label,
                          "b": bool(getattr(done, "credential_backed_up", False))})).first()
    await db.commit()
    if row is None:
        raise PasskeyError("This passkey is already on an account.")
    return {"id": str(row[0]), "name": label}


async def rename(db: AsyncSession, user_id: str, passkey_id: str, name: str) -> bool:
    res = await db.execute(text("UPDATE user_passkeys SET name = :n WHERE id = CAST(:i AS uuid) AND user_id = CAST(:u AS uuid)"),
                           {"n": (name or "").strip()[:80] or "Passkey", "i": passkey_id, "u": user_id})
    await db.commit()
    return bool(res.rowcount)


async def remove(db: AsyncSession, user_id: str, passkey_id: str) -> bool:
    res = await db.execute(text("DELETE FROM user_passkeys WHERE id = CAST(:i AS uuid) AND user_id = CAST(:u AS uuid)"),
                           {"i": passkey_id, "u": user_id})
    await db.commit()
    return bool(res.rowcount)


def login_options() -> Dict[str, Any]:
    """Options for "Sign in with a passkey": the browser offers whichever of the person's passkeys fit this site."""
    from webauthn import generate_authentication_options, options_to_json
    from webauthn.helpers import bytes_to_base64url
    from webauthn.helpers.structs import UserVerificationRequirement

    rp_id, _ = rp()
    options = generate_authentication_options(rp_id=rp_id, user_verification=UserVerificationRequirement.REQUIRED)
    cid = _keep({"purpose": "login", "challenge": bytes_to_base64url(options.challenge)})
    return {"challenge_id": cid, "options": json.loads(options_to_json(options))}


async def login(db: AsyncSession, challenge_id: str, credential: Dict[str, Any]) -> str:
    """The user id the passkey belongs to, once its signature checks out."""
    from webauthn import verify_authentication_response
    from webauthn.helpers import base64url_to_bytes

    held = _take(challenge_id)
    if not held or held.get("purpose") != "login":
        raise PasskeyError("This took too long. Try again.")
    cred_id = str(credential.get("id") or credential.get("rawId") or "")
    row = (await db.execute(text(
        "SELECT id, user_id, public_key, sign_count FROM user_passkeys WHERE credential_id = :c"),
        {"c": cred_id})).mappings().first()
    if not row:
        raise PasskeyError("This passkey isn't on any account here. Sign in another way, then add it in Settings.")
    rp_id, origins = rp()
    try:
        done = verify_authentication_response(
            credential=credential, expected_challenge=base64url_to_bytes(held["challenge"]), expected_rp_id=rp_id,
            expected_origin=origins, credential_public_key=bytes(row["public_key"]),
            credential_current_sign_count=int(row["sign_count"] or 0), require_user_verification=True)
    except Exception as exc:  # noqa: BLE001
        raise PasskeyError("That passkey didn't work. Try again.") from exc
    await db.execute(text("UPDATE user_passkeys SET sign_count = :n, last_used_at = now() WHERE id = :i"),
                     {"n": int(done.new_sign_count or 0), "i": row["id"]})
    await db.commit()
    return str(row["user_id"])


async def supabase_session_hint(email: str) -> Optional[str]:
    """For a web app signed in through Supabase: a one-time token the page turns into a Supabase session
    (``verifyOtp({token_hash, type: 'magiclink'})``), so a passkey sign-in looks like any other to the page. None when
    this server has no Supabase admin key."""
    from src.core.config import settings

    url = str(getattr(settings, "SUPABASE_URL", "") or "").rstrip("/")
    key = str(getattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "") or "")
    if not url or not key or not email:
        return None
    import httpx

    async with httpx.AsyncClient(timeout=8) as client:
        res = await client.post(f"{url}/auth/v1/admin/generate_link", json={"type": "magiclink", "email": email},
                                headers={"apikey": key, "Authorization": f"Bearer {key}"})
    if res.status_code >= 400:
        raise PasskeyError("Signed in with the passkey, but the session couldn't start. Try again.")
    data = res.json()
    return (data.get("properties") or {}).get("hashed_token") or data.get("hashed_token")
