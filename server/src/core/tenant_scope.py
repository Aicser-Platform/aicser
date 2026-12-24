"""Row-level security on Aicser's own database: whose rows a transaction may touch.

Postgres policies on tenant tables (alembic 2027_01_18_tenant_rls) let a row through when its organization is one the
person belongs to (`aicser_rls_orgs()`, from user_roles), or a row with no organization is theirs, or the transaction is
system work. This module tells Postgres which, once per transaction, with two transaction-local settings:

- ``app.user_id``: the signed-in person, recorded by the sign-in check (security_policy.enforce) for the request.
- ``app.rls = 'system'``: no person in this context (jobs, webhooks, public pages, sign-in itself), or an explicit,
  logged ``system("reason")`` for work that must cross organizations on a person's behalf.

Only enforced when the app connects as a role without superuser or BYPASSRLS (scripts/db_roles.py turns both on
together); with the owner account Postgres skips the policies and this sends nothing.
"""

from __future__ import annotations

import contextlib
import contextvars
import logging
import os
import uuid
from typing import Iterator, Optional, Tuple

logger = logging.getLogger(__name__)

_KEY = "aicser_rls"
_scope: "contextvars.ContextVar[Optional[Tuple[str, str]]]" = contextvars.ContextVar("aicser_rls_scope", default=None)


def enabled() -> bool:
    return os.getenv("AISER_DB_RLS", "").strip().lower() in ("1", "on", "true", "yes")


def set_person(user_id: Optional[str]) -> None:
    """The signed-in person for the rest of this request. An id that isn't a UUID sees no tenant rows."""
    try:
        uid = str(uuid.UUID(str(user_id)))
    except (TypeError, ValueError):
        uid = ""
    _scope.set(("user", uid))


def current() -> Tuple[str, str]:
    """("user", id) inside a signed-in request, otherwise ("system", "")."""
    return _scope.get() or ("system", "")


@contextlib.contextmanager
def system(reason: str) -> Iterator[None]:
    """Cross-organization work on a person's behalf (an operator's report, a migration of shared rows). Logged."""
    from src.core.request_id import REQUEST_ID

    before = _scope.get()
    if before and before[0] == "user":
        logger.info("rls_bypass reason=%s user=%s request=%s", reason, before[1] or "-", REQUEST_ID.get())
    token = _scope.set(("system", reason))
    try:
        yield
    finally:
        _scope.reset(token)


def elevate(reason: str) -> None:
    """The rest of this request is system work: an Aicser operator verified, or a share opened by its token (the token
    is the permission, not the viewer's organizations). Logged like system()."""
    from src.core.request_id import REQUEST_ID

    before = _scope.get()
    if before and before[0] == "user":
        logger.info("rls_bypass reason=%s user=%s request=%s", reason, before[1] or "-", REQUEST_ID.get())
    _scope.set(("system", reason))


def _statement(mode: str, uid: str) -> str:
    # Both values are fixed words or a parsed UUID: nothing from outside reaches the SQL text.
    return f"SELECT set_config('app.rls', '{mode}', true), set_config('app.user_id', '{uid}', true)"


def _apply(conn) -> None:  # noqa: ANN001
    want = current()
    mode = "system" if want[0] == "system" else "user"
    uid = want[1] if mode == "user" else ""
    raw = conn.connection.dbapi_connection
    # Keyed to the database connection itself: one reconnected after an error is a new session and gets the scope again.
    if conn.info.get(_KEY) == (mode, uid, id(raw)):
        return
    c = raw.cursor()
    try:
        c.execute(_statement(mode, uid))
    finally:
        c.close()
    conn.info[_KEY] = (mode, uid, id(raw))


def _forget(conn) -> None:  # noqa: ANN001
    # Runs inside begin/commit/rollback: it must never raise there. A connection whose transaction already failed
    # can't be read (PendingRollbackError); raising here broke the rollback itself and left the worker stuck.
    try:
        conn.info.pop(_KEY, None)
    except Exception:  # noqa: BLE001 - nothing to forget on a broken connection; the key above re-checks it
        pass


def _target(url) -> tuple:  # noqa: ANN001
    return (url.host or "", int(url.port or 5432), url.database or "", url.username or "")


def install(engine) -> None:
    """Send the scope before a transaction's first statement, and again whenever it changes within it: for this engine
    and for every other one that signs in to the same database as the same role (tests', jobs' and tools' own engines)."""
    from sqlalchemy import event
    from sqlalchemy.engine import Engine

    sync = getattr(engine, "sync_engine", engine)
    _TARGETS.add(_target(sync.url))
    if _INSTALLED:
        return
    _INSTALLED.append(True)

    def ours(conn) -> bool:  # noqa: ANN001
        engine_ = conn.engine
        hit = getattr(engine_, "_aicser_rls", None)
        if hit is None:
            hit = _target(engine_.url) in _TARGETS
            engine_._aicser_rls = hit
        return hit

    @event.listens_for(Engine, "before_cursor_execute")
    def _before(conn, cursor, statement, parameters, context, executemany):  # noqa: ANN001
        if ours(conn):
            _apply(conn)

    for name in ("begin", "commit", "rollback"):
        event.listen(Engine, name, lambda conn: _forget(conn) if ours(conn) else None)


_TARGETS: set = set()
_INSTALLED: list = []
