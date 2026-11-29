"""Account lockout after repeated failed sign-ins (SOC 2 CC6.1, CC6.6).

Per-address limits (core.middleware.ApiRouteRateLimitMiddleware) stop one machine guessing quickly; this stops many
machines guessing one account slowly. After MAX_FAILURES failed passwords for an email within WINDOW_S, that email is
locked for LOCK_S. It counts by email whether or not an account exists, so the answer never reveals which emails are
registered. Counters live in Redis, shared by every server; without Redis, in this process only.
"""

from __future__ import annotations

import time
from typing import Dict, Tuple

MAX_FAILURES = 10
WINDOW_S = 15 * 60
LOCK_S = 15 * 60

_local: Dict[str, Tuple[int, float, float]] = {}  # key -> (failures, window_start, locked_until)


def _key(email: str) -> str:
    return "login_guard:" + (email or "").strip().lower()


def _redis():
    from src.shared.middleware.rate_limiter import _get_redis

    return _get_redis()


async def locked_for(email: str) -> int:
    """Seconds this email stays locked; 0 when it may try."""
    r, key = _redis(), _key(email)
    if r is not None:
        try:
            ttl = await r.ttl(key + ":locked")
            return max(0, int(ttl or 0))
        except Exception:  # noqa: BLE001 - fall back to this process
            pass
    _, _, until = _local.get(key, (0, 0.0, 0.0))
    return max(0, int(until - time.time()))


async def record_failure(email: str) -> bool:
    """Count one failed password. True when this failure locks the account."""
    r, key = _redis(), _key(email)
    if r is not None:
        try:
            count = await r.incr(key)
            if count == 1:
                await r.expire(key, WINDOW_S)
            if count >= MAX_FAILURES:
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
    if count >= MAX_FAILURES:
        _local[key] = (0, now, now + LOCK_S)
        return True
    _local[key] = (count, start, until)
    return False


async def clear(email: str) -> None:
    """A successful sign-in starts the count again."""
    r, key = _redis(), _key(email)
    if r is not None:
        try:
            await r.delete(key)
            return
        except Exception:  # noqa: BLE001
            pass
    _local.pop(key, None)
