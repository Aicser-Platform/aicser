"""Delegated agent tokens: short-lived, scoped, revocable per run.

An agent run acts as a named person, never as a service account. When a run needs a
credential outside the server process — the desktop device agent calling back, a
scheduled run resuming later — it gets a delegated token instead of the person's session:

- ``sub`` is the person; ``act`` names the agent and the run it belongs to (RFC 8693 style)
- ``scope`` limits what it can do; ``exp`` is minutes, not days
- revoking the run (or every session of the person) revokes the token

Normal sign-in rejects these tokens (service.decode_access_token), with one exception: the
in-process route invoker (src/core/route_invoker.py) calls the app's own routes as the person.
While it does, ``in_process_identity`` marks that one token as the credential of the call in
this request context, and only then does sign-in accept it. A copy of the token used anywhere
else (another request, another task, over the network) is still refused.
"""

from __future__ import annotations

import time
import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timedelta, timezone
from typing import Iterable, Iterator, List, Optional

import jwt
from jwt import PyJWTError as JWTError  # one JWT library platform-wide (PyJWT)

from src.core.cache import cache
from src.core.config import settings
from src.modules.authentication.service import ALGORITHM, _is_revoked

DEFAULT_TTL_SECONDS = 15 * 60
MAX_TTL_SECONDS = 12 * 60 * 60
_REVOKED_RUN_PREFIX = "auth:revoked_agent_run:"
IN_PROCESS_SCOPE = "route:invoke"

# The delegated token the route invoker is presenting in this request context, if any.
_IN_PROCESS_TOKEN: ContextVar[Optional[str]] = ContextVar("aicser_in_process_token", default=None)


def mint_delegated_token(
    *,
    user_id: str,
    organization_id: Optional[str],
    run_id: str,
    scopes: Iterable[str],
    ttl_seconds: int = DEFAULT_TTL_SECONDS,
    actor: str = "aicser-agent",
    email: Optional[str] = None,
) -> str:
    scope_list = sorted({s.strip() for s in scopes if s and s.strip()})
    if not scope_list:
        raise ValueError("A delegated token needs at least one scope")
    ttl = max(60, min(int(ttl_seconds), MAX_TTL_SECONDS))
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "type": "delegated",
        "org": str(organization_id) if organization_id else None,
        "scope": " ".join(scope_list),
        "act": {"sub": actor, "run": str(run_id)},
        "iat": now,
        "exp": now + timedelta(seconds=ttl),
        "jti": uuid.uuid4().hex,
    }
    if email:
        payload["email"] = email
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=ALGORITHM)


def decode_delegated_token(token: str, *, required_scopes: Iterable[str] = ()) -> dict:
    """Raise JWTError unless the token is a live delegated token holding every required scope."""
    payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
    if payload.get("type") != "delegated":
        raise jwt.InvalidTokenError("Not a delegated agent token")
    run_id = str((payload.get("act") or {}).get("run") or "")
    if not run_id:
        raise jwt.InvalidTokenError("Delegated token names no run")
    if _is_revoked(payload) or (cache and cache.exists(f"{_REVOKED_RUN_PREFIX}{run_id}")):
        raise jwt.InvalidTokenError("Token has been revoked")
    held = set(str(payload.get("scope") or "").split())
    missing = [s for s in required_scopes if s not in held]
    if missing:
        raise jwt.InvalidTokenError(f"Token lacks scope: {', '.join(missing)}")
    return payload


def token_scopes(payload: dict) -> List[str]:
    return str(payload.get("scope") or "").split()


def revoke_run_tokens(run_id: str) -> None:
    """Revoke every delegated token minted for a run (run cancelled, finished or stopped by an admin)."""
    if cache:
        cache.set(f"{_REVOKED_RUN_PREFIX}{run_id}", int(time.time()), ttl=MAX_TTL_SECONDS)


@contextmanager
def in_process_identity(token: str) -> Iterator[None]:
    """Accept ``token`` as the signed-in person for calls made inside this block, in this context only."""
    reset = _IN_PROCESS_TOKEN.set(token)
    try:
        yield
    finally:
        _IN_PROCESS_TOKEN.reset(reset)


def acting_for_person() -> bool:
    """True while an assistant (Ask, an agent run, an automation) is calling routes as the person."""
    return _IN_PROCESS_TOKEN.get() is not None


def acting_run() -> Optional[str]:
    """The agent task an in-process call is made for (its delegated token's run), or None: a person's own call, or a
    direct one with no task. Lets what the task changes be found again (an app record's history, for Undo)."""
    token = _IN_PROCESS_TOKEN.get()
    if not token:
        return None
    try:
        payload = decode_delegated_token(token, required_scopes=(IN_PROCESS_SCOPE,))
    except JWTError:
        return None
    run = str(((payload.get("act") or {}) if isinstance(payload.get("act"), dict) else {}).get("run") or "")
    return run if run and not run.startswith("direct-") else None


def in_process_payload(token: str) -> Optional[dict]:
    """The delegated payload when ``token`` is the one the invoker is presenting right now, else None."""
    if not token or _IN_PROCESS_TOKEN.get() != token:
        return None
    try:
        payload = decode_delegated_token(token, required_scopes=(IN_PROCESS_SCOPE,))
    except JWTError:
        return None
    # Routes read the person and organization under the session token's names; without them a
    # route called by the agent ran with no organization and missed everything made in one.
    if payload.get("org") and not payload.get("organization_id"):
        payload = {**payload, "organization_id": payload["org"]}
    return {**payload, "id": payload.get("id") or payload.get("sub")}
