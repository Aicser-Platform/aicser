"""Finds requests that hold two database connections at once.

A request that keeps one pooled connection while it opens another (a session from ``Depends(get_async_session)``
plus a helper's own ``async_session()``) works alone but deadlocks the pool under load: every request holds one and
waits for a second until the pool times out (30 s). Each such route is logged once, with its path, so it can be fixed
(read with short sessions, or before the request's session is first used).

Cheap: a counter per request task, updated on connection checkout and checkin.
"""

from __future__ import annotations

import asyncio
import contextvars
import logging
import os
import re
from typing import Any, Dict, Set

logger = logging.getLogger(__name__)

_ID = re.compile(r"/(?:[0-9a-fA-F-]{32,36}|\d+)(?=/|$)")
_path: contextvars.ContextVar[str] = contextvars.ContextVar("aicser_request_path", default="")
_held: Dict[int, int] = {}
_reported: Set[str] = set()


def _task_key() -> int:
    try:
        task = asyncio.current_task()
    except RuntimeError:
        return 0
    return id(task) if task else 0


def install(engine: Any) -> None:
    from sqlalchemy import event

    @event.listens_for(engine.sync_engine, "checkout")
    def _checkout(dbapi_conn, record, proxy):  # noqa: ARG001
        key = _task_key()
        if not key:
            return
        record.info["aicser_task"] = key
        n = _held.get(key, 0) + 1
        _held[key] = n
        path = _path.get()
        if n > 1 and path and path not in _reported and len(_reported) < 500:
            _reported.add(path)
            where = ""
            if os.getenv("POOL_WATCH_STACK"):  # where the second one was opened, for fixing it
                frames = []
                try:  # SQLAlchemy runs this inside its greenlet; the caller's frames are in the parent greenlet
                    import greenlet

                    f = greenlet.getcurrent().parent.gr_frame
                    while f is not None and len(frames) < 80:
                        frames.append(f)
                        f = f.f_back
                except Exception:  # noqa: BLE001
                    pass
                where = "\n" + "\n".join(f"  {f.f_code.co_filename}:{f.f_lineno} {f.f_code.co_name}" for f in frames
                                          if "/app/src/" in f.f_code.co_filename or "/app/ee/" in f.f_code.co_filename)
            logger.warning("Request %s holds %d database connections at once; under load this can exhaust the pool%s",
                           path, n, where)

    @event.listens_for(engine.sync_engine, "checkin")
    def _checkin(dbapi_conn, record):  # noqa: ARG001
        key = record.info.pop("aicser_task", 0)
        if key in _held:
            _held[key] -= 1
            if _held[key] <= 0:
                del _held[key]


class PathMiddleware:
    """Pure ASGI: remembers the request's method and path (ids replaced by :id) for the warning above."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope.get("type") == "http":
            token = _path.set(f"{scope.get('method')} {_ID.sub('/:id', str(scope.get('path') or ''))}")
            try:
                await self.app(scope, receive, send)
            finally:
                _path.reset(token)
            return
        await self.app(scope, receive, send)
