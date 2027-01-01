"""Account lockout after repeated failed sign-ins (SOC 2 CC6.1, CC6.6).

Per-address limits (core.middleware.ApiRouteRateLimitMiddleware) stop one machine guessing quickly; this stops many
machines guessing one account slowly. After MAX_FAILURES failed passwords for an email from one address within WINDOW_S,
that address is locked out of that email for LOCK_S; after MAX_FROM_ANYWHERE from all addresses, everyone is. So someone
typing wrong passwords on purpose doesn't keep the account's owner out. It counts by email whether or not an account exists, so the answer never reveals which emails are
registered. Counters live in Redis, shared by every server; without Redis, in this process only.
"""

from __future__ import annotations

import time
from typing import Dict, Optional, Tuple

MAX_FAILURES = 10
MAX_FROM_ANYWHERE = 60
WINDOW_S = 15 * 60
LOCK_S = 15 * 60

_local: Dict[str, Tuple[int, float, float]] = {}  # key -> (failures, window_start, locked_until)


def _key(email: str, address: Optional[str] = None) -> str:
    return "login_guard:" + (email or "").strip().lower() + (f"|{address}" if address else "")


def _redis():
    from src.shared.middleware.rate_limiter import _get_redis

    return _get_redis()


async def locked_for(email: str, address: Optional[str] = None) -> int:
    """Seconds this email stays locked (for this address); 0 when it may try."""
    return max([await _locked(k) for k in {_key(email), _key(email, address)}])


async def _locked(key: str) -> int:
    r = _redis()
    if r is not None:
        try:
            ttl = await r.ttl(key + ":locked")
            return max(0, int(ttl or 0))
        except Exception:  # noqa: BLE001 - fall back to this process
            pass
    _, _, until = _local.get(key, (0, 0.0, 0.0))
    return max(0, int(until - time.time()))


async def record_failure(email: str, address: Optional[str] = None) -> bool:
    """Count one failed password. True when this failure locks the account (for this address, or for everyone)."""
    if not address:
        return await _count(_key(email), MAX_FAILURES)
    here = await _count(_key(email, address), MAX_FAILURES)
    return await _count(_key(email), MAX_FROM_ANYWHERE) or here


async def _count(key: str, limit: int) -> bool:
    r = _redis()
    if r is not None:
        try:
            count = await r.incr(key)
            if count == 1:
                await r.expire(key, WINDOW_S)
            if count >= limit:
                await r.set(key + ":locked", "1", ex=LOCK_S)
                await r.delete(key)
                return True
            return False
        except Exception:  # noqa: BLE001
            pass
    now = time.time()
    count, start, until = _local.get(key, (0, now, 0.0))
    if now - start > WINDOW_S:
        count, start = 0, now
    count += 1
    if count >= limit:
        _local[key] = (0, now, now + LOCK_S)
        return True
    _local[key] = (count, start, until)
    return False


async def recent(email: str, address: Optional[str] = None) -> int:
    """Wrong passwords for this email (from this address) in the current window: whether to ask for the human check."""
    key = _key(email, address) if address else _key(email)
    r = _redis()
    if r is not None:
        try:
            return int(await r.get(key) or 0)
        except Exception:  # noqa: BLE001
            pass
    count, start, _ = _local.get(key, (0, time.time(), 0.0))
    return count if time.time() - start <= WINDOW_S else 0


async def clear(email: str, address: Optional[str] = None) -> None:
    """A successful sign-in starts the count again."""
    for key in {_key(email), _key(email, address)}:
        await _clear(key)


async def _clear(key: str) -> None:
    r = _redis()
    if r is not None:
        try:
            await r.delete(key)
            return
        except Exception:  # noqa: BLE001
            pass
    _local.pop(key, None)
