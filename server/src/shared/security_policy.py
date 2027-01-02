"""Organization sign-in policy, enforced on every authenticated request (auth_bearer.JWTCookieBearer).

Stored in organizations.settings["security_policy"]:

* ``require_two_step``  members who sign in with a password must have two-step sign-in. Until they do,
  only the screens to set it up answer (403 ``two_step_required``). People who sign in through single
  sign-on are exempt: their identity provider does that step. API keys are exempt (no person present).
* ``session_hours``     a sign-in lasts at most this long, counted from when the person signed in.
* ``idle_minutes``      a session with no activity for this long ends (needs the shared cache).
* ``ip_allowlist``      networks (CIDR or single addresses) the organization may be reached from.

A member an admin suspended (user_roles.suspended_at) gets 403 ``account_suspended`` for that
organization — and everywhere, when it was their only organization. An account switched off as a whole
(users.is_active false, or users.status suspended, disabled or deactivated) gets 403 ``account_disabled``
everywhere, and can't sign in.

Which organization's policy applies: the one the request is for (X-Organization-Id, when the person is a
member), otherwise the strictest of the organizations the person belongs to. Policies are cached for a
minute per person, so a change applies within a minute without a database read per request.
"""

from __future__ import annotations

import ipaddress
import json
import logging
import time
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException, Request

logger = logging.getLogger(__name__)

CACHE_SECONDS = 60
SEEN_WRITE_EVERY = 60  # idle tracking: record activity at most once a minute per session
# What a person without two-step sign-in may still reach: signing in and out, setting it up, who they are.
TWO_STEP_OPEN = ("/auth/", "/api/auth/", "/api/users/me", "/users/me", "/api/organizations", "/organizations",
                 "/api/pricing/features", "/pricing/features", "/health")

_memo: Dict[str, Tuple[float, Any]] = {}
# users.status values that switch an account off (anything else, or none, is a working account).
OFF_STATUSES = frozenset({"suspended", "disabled", "deactivated", "banned", "deleted"})


def account_off(is_active: Any, status: Any) -> bool:
    """Whether an account is switched off as a whole."""
    return is_active is False or str(status or "active").strip().lower() in OFF_STATUSES


def clean(raw: Dict[str, Any]) -> Dict[str, Any]:
    """A policy as stored: known keys, sensible bounds, valid networks only (raises ValueError otherwise)."""
    out: Dict[str, Any] = {"require_two_step": bool(raw.get("require_two_step"))}
    for key, lo, hi in (("session_hours", 1, 24 * 90), ("idle_minutes", 5, 24 * 60)):
        v = raw.get(key)
        if v not in (None, "", 0):
            v = int(v)
            if not lo <= v <= hi:
                raise ValueError(f"{key.replace('_', ' ')} must be between {lo} and {hi}.")
            out[key] = v
    nets: List[str] = []
    for item in raw.get("ip_allowlist") or []:
        text = str(item).strip()
        if not text:
            continue
        try:
            nets.append(str(ipaddress.ip_network(text, strict=False)))
        except ValueError as exc:
            raise ValueError(f"{text!r} isn't an IP address or network (e.g. 203.0.113.0/24).") from exc
    if nets:
        out["ip_allowlist"] = sorted(set(nets))[:100]
    return out


def ip_allowed(ip: str, allowlist: List[str]) -> bool:
    if not allowlist:
        return True
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return any(addr in ipaddress.ip_network(n, strict=False) for n in allowlist)


def strictest(policies: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Several organizations' policies as one: every requirement, the shortest limits, every allowlist."""
    out: Dict[str, Any] = {"require_two_step": any(p.get("require_two_step") for p in policies)}
    for key in ("session_hours", "idle_minutes"):
        values = [p[key] for p in policies if p.get(key)]
        if values:
            out[key] = min(values)
    lists = [p["ip_allowlist"] for p in policies if p.get("ip_allowlist")]
    if lists:
        out["ip_allowlists"] = lists  # the request must pass each organization's list
    return out


async def _policies_for(user_id: str) -> Dict[str, Dict[str, Any]]:
    """{organization id: policy} for the person's organizations, cached a minute; plus whether they have
    two-step sign-in and whether they sign in with a password."""
    hit = _memo.get(user_id)
    if hit and hit[0] > time.monotonic():
        return hit[1]
    from sqlalchemy import text

    from src.db.session import async_session

    out: Dict[str, Any] = {"orgs": {}, "two_step": True, "password": False, "suspended": []}
    try:
        async with async_session() as db:
            rows = (await db.execute(text(
                "SELECT DISTINCT CAST(o.id AS text), o.settings FROM organizations o JOIN user_roles ur ON ur.organization_id = o.id "
                "WHERE CAST(ur.user_id AS text) = :u AND ur.project_id IS NULL AND ur.is_active AND NOT ur.is_deleted"),
                {"u": str(user_id)})).all()
            active = set()
            for org_id, settings in rows:
                active.add(org_id)
                settings = json.loads(settings) if isinstance(settings, str) else (settings or {})
                policy = settings.get("security_policy") or {}
                if policy:
                    out["orgs"][org_id] = policy
            suspended = (await db.execute(text(
                "SELECT DISTINCT CAST(organization_id AS text) FROM user_roles WHERE CAST(user_id AS text) = :u "
                "AND project_id IS NULL AND suspended_at IS NOT NULL"), {"u": str(user_id)})).scalars().all()
            out["suspended"] = [o for o in suspended if o and o not in active]
            out["member_of"] = sorted(active)
            user = (await db.execute(text("SELECT totp_secret IS NOT NULL, coalesce(provider, 'local'), is_active, status "
                                          "FROM users WHERE CAST(id AS text) = :u"), {"u": str(user_id)})).first()
            if user:
                out["two_step"], out["password"] = bool(user[0]), str(user[1]) in ("local", "", "password")
                out["off"] = account_off(user[2], user[3])
    except Exception:  # noqa: BLE001 - never lock everyone out because the lookup failed
        logger.warning("security policy lookup failed for %s", user_id, exc_info=True)
        return {"orgs": {}, "two_step": True, "password": False, "suspended": []}
    _memo[user_id] = (time.monotonic() + CACHE_SECONDS, out)
    return out


def forget(user_id: Optional[str] = None) -> None:
    """Drop cached policies (after a change, or a person enabling two-step sign-in)."""
    if user_id:
        _memo.pop(str(user_id), None)
    else:
        _memo.clear()


def _deny(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"error": code, "message": message})


def _record_organization(payload: Dict[str, Any], wanted: Optional[str], member_of: List[str]) -> None:
    """The organization the request is for, on the signed-in identity, so every route reads the same one:
    the one asked for (the app's organization switcher, or the agent's run) when the person belongs to it,
    else their only organization. Someone in several who names none stays unresolved rather than guessed."""
    if payload.get("organization_id"):
        return
    asked = wanted or payload.get("org")
    pick = asked if asked in member_of else (member_of[0] if len(member_of) == 1 and not asked else None)
    if pick:
        payload["organization_id"] = pick


async def enforce(request: Request, payload: Dict[str, Any]) -> None:
    """Raise when the request breaks the policy of the organization it's for."""
    user_id = str(payload.get("id") or payload.get("user_id") or payload.get("sub") or "")
    if not user_id or user_id == "1":
        return
    from src.core import tenant_scope

    tenant_scope.set_person(user_id)  # row-level security: this request sees its person's organizations
    info = await _policies_for(user_id)
    if info.get("off") and not request.url.path.rstrip("/").endswith("/logout"):
        raise _deny(403, "account_disabled", "This account is switched off. Contact your administrator or Aicser support.")
    wanted = request.headers.get("x-organization-id") or request.query_params.get("organization_id")
    suspended = info.get("suspended") or []
    if suspended and (wanted in suspended or not info.get("member_of")) and not request.url.path.startswith(("/auth/", "/api/auth/")):
        raise _deny(403, "account_suspended", "Your access to this organization is suspended. Ask an admin to reactivate it.")
    _record_organization(payload, wanted, info.get("member_of") or [])
    orgs: Dict[str, Dict[str, Any]] = info["orgs"]
    if not orgs:
        return
    policy = (strictest([orgs[wanted]]) if wanted in orgs else strictest(list(orgs.values()))) if orgs else {}
    machine = "api_key" in (payload.get("amr") or [])

    lists = policy.get("ip_allowlists") or []
    if lists:
        from src.core.middleware import client_ip

        ip = client_ip(request)
        if not all(ip_allowed(ip, allowed) for allowed in lists):
            raise _deny(403, "ip_not_allowed", "Your organization only allows access from approved networks.")

    started = payload.get("auth_time") or payload.get("iat")
    hours = policy.get("session_hours")
    if hours and started and not machine:
        try:
            if time.time() - float(started) > hours * 3600:
                raise _deny(401, "session_expired", "Your organization's sign-in period has ended. Please sign in again.")
        except (TypeError, ValueError):
            pass

    idle = policy.get("idle_minutes")
    if idle and not machine:
        await _check_idle(user_id, payload, idle)

    # A passkey sign-in already proves the device and the person (user verification is required).
    passkey = "webauthn" in (payload.get("amr") or [])
    if policy.get("require_two_step") and not machine and not passkey and info["password"] and not info["two_step"]:
        path = request.url.path
        if not path.startswith(TWO_STEP_OPEN):
            raise _deny(403, "two_step_required",
                        "Your organization requires two-step sign-in. Set it up in Settings › Security to continue.")


async def _check_idle(user_id: str, payload: Dict[str, Any], minutes: int) -> None:
    try:
        from src.core.cache import cache
    except Exception:  # noqa: BLE001
        return
    if cache is None:
        return
    key = f"session_seen:{user_id}:{payload.get('jti') or payload.get('session_id') or payload.get('iat')}"
    now = time.time()
    try:
        last = cache.get(key)
        if last and now - float(last) > minutes * 60:
            raise _deny(401, "session_idle", "You were signed out after a period of inactivity. Please sign in again.")
        if not last or now - float(last) > SEEN_WRITE_EVERY:
            cache.set(key, now, ttl=max(minutes * 60 * 2, 3600))
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001 - the cache being away never blocks work
        logger.debug("idle tracking unavailable", exc_info=True)


async def requires_two_step(user_id: str) -> bool:
    """Whether any of the person's organizations requires two-step sign-in (to refuse turning it off)."""
    info = await _policies_for(user_id)
    return any(p.get("require_two_step") for p in info["orgs"].values())
