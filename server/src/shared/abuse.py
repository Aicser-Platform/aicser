"""Limits for places anyone on the internet can reach (a shop's chat, public forms, website assistants).

Set well above what a person does, so a real customer never meets them; a flood stops before it costs anything. Counts
live in Redis, shared by every server; without Redis, in this process. If counting fails, the request goes through: an
outage never locks people out.
"""

from __future__ import annotations

import hashlib
import logging
import time
from typing import Dict, Optional, Tuple

logger = logging.getLogger(__name__)

_MAX_LOCAL = 20_000
_local: Dict[str, Tuple[int, float]] = {}  # key -> (count, window end)


def _redis():
    try:
        from src.core.cache import cache

        return cache.redis_client if cache else None
    except Exception:  # noqa: BLE001
        return None


def hits(key: str, seconds: int) -> int:
    """Count one event under ``key`` and return how many there were in this window (starting with the first). 0 when
    counting failed."""
    full = "abuse:" + (key if len(key) <= 120 else hashlib.sha256(key.encode()).hexdigest())
    r = _redis()
    if r is not None:
        try:
            # The key and its end are made together, so a crash between the two can't leave a count that never ends.
            r.set(full, 0, ex=seconds, nx=True)
            return int(r.incr(full))
        except Exception as exc:  # noqa: BLE001
            logger.debug("abuse count in Redis failed: %s", exc)
            return 0
    now = time.time()
    if len(_local) >= _MAX_LOCAL:
        for k in [k for k, (_, end) in _local.items() if end <= now] or list(_local)[: _MAX_LOCAL // 2]:
            _local.pop(k, None)
    count, end = _local.get(full, (0, 0.0))
    if end <= now:
        count, end = 0, now + seconds
    _local[full] = (count + 1, end)
    return count + 1


def allow(key: str, *limits: Tuple[int, int]) -> bool:
    """Whether one more is fine under every (count, seconds) limit. ``allow("x", (10, 60), (100, 3600))``."""
    return all([hits(f"{key}:{seconds}", seconds) <= limit for limit, seconds in limits])


def first(key: str, seconds: int) -> bool:
    """True the first time in this window (say something once, handle a message once)."""
    return hits(key, seconds) <= 1


def forget(key: str) -> None:
    """Undo ``first`` (the work failed and may be tried again)."""
    full = "abuse:" + (key if len(key) <= 120 else hashlib.sha256(key.encode()).hexdigest())
    _local.pop(full, None)
    r = _redis()
    if r is not None:
        try:
            r.delete(full)
        except Exception:  # noqa: BLE001
            pass


def address(request: Optional[object]) -> str:
    """The visitor's own address behind our proxies, or "" when there is none."""
    if request is None or not getattr(request, "client", None):
        return ""
    from src.core.middleware import client_ip

    return client_ip(request)  # type: ignore[arg-type]
