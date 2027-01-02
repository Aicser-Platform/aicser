"""Identity carried into a data read.

Row security used to be applied in one HTTP handler, so every caller that
reached the query service directly — AI nodes, the chart service, dashboard
widgets — read data with no filter at all. Enforcement now lives in the
service, and this module is how a caller states who is asking.

A read is one of three things, and the service can tell them apart:

* ``QueryIdentity``  — a person is asking; their row filters apply.
* ``SystemQuery``    — no person is asking, and the caller says why. Recorded.
* ``None``           — nobody said. Denied on any source that configured row
                       security, because silence must not read as permission.

A fourth outcome is not about who is asking but what the answer is:
``RowSecurityDenied`` is raised when identity is known and the query is
understood, and the decision is still no.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Dict, Any, Mapping, Optional, Union


class RowSecurityIdentityRequired(Exception):
    """Raised instead of returning rows that were never filtered.

    This is deliberately an error and not an empty result: an empty result
    reads as "no matching data" and hides the misconfiguration.
    """


class RowSecurityDenied(Exception):
    """Raised when row security is understood and the answer is no.

    Distinct from RowSecurityIdentityRequired, which means the system does not
    know who is asking. This one means it knows exactly who is asking and the
    query is not permitted — an ungoverned table under a default-deny policy, or
    SQL that cannot be rewritten safely. The message is shown to the user, so it
    names the reason in plain language.
    """

    def __init__(self, reason: str, table: Optional[str] = None) -> None:
        super().__init__(reason)
        self.table = table


@dataclass(frozen=True)
class QueryIdentity:
    """The person on whose behalf a query runs."""

    user_id: str
    organization_id: Optional[str] = None
    project_id: Optional[str] = None
    token_payload: Mapping[str, Any] = field(
        default_factory=lambda: MappingProxyType({})
    )

    def __post_init__(self) -> None:
        if not str(self.user_id or "").strip():
            raise ValueError("QueryIdentity requires a non-empty user_id")


@dataclass(frozen=True)
class SystemQuery:
    """A read with no human behind it — a refresh job, a schema probe.

    The reason is mandatory so that unattributed access is greppable rather
    than indistinguishable from a caller that simply forgot to pass identity.
    """

    reason: str

    def __post_init__(self) -> None:
        if not str(self.reason or "").strip():
            raise ValueError("SystemQuery requires a reason")


QueryAccess = Union[QueryIdentity, SystemQuery, None]


# ── Identity in the database session (opt-in per connection) ─────────────────────────────────
# Aicser filters rows itself before a query reaches a database. A connection with
# ``identity_passthrough`` on also tells the database who is asking, so the database's own
# row-level security can apply as well: SQL Server / Azure SQL / Synapse read it with
# SESSION_CONTEXT(N'aicser_user') / SESSION_CONTEXT(N'aicser_email'); PostgreSQL with
# current_setting('aicser.user', true) / current_setting('aicser.email', true).
import contextvars as _cv

DB_IDENTITY: "_cv.ContextVar[Optional[Dict[str, str]]]" = _cv.ContextVar("aicser_db_identity", default=None)
_MSSQL = {"mssql", "sqlserver", "azure_sql", "azuresql", "synapse", "fabric"}
_POSTGRES = {"postgres", "postgresql", "supabase", "neon", "alloydb", "cockroachdb"}


def passthrough_enabled(data_source: Mapping[str, Any]) -> bool:
    cfg = data_source.get("connection_config") or data_source.get("config") or {}
    cfg = cfg if isinstance(cfg, Mapping) else {}
    # An app's reporting source always says who is asking: its views keep each person to their own records.
    return bool(cfg.get("identity_passthrough") or cfg.get("app_id"))


def apply_session_identity(conn: Any, db_type: Optional[str]) -> Optional[str]:
    """Set the current person on this connection's session (when a passthrough identity is set).
    Returns the database family, so ``clear_session_identity`` can undo it on a pooled connection."""
    ident = DB_IDENTITY.get()
    kind = str(db_type or "").lower()
    if not ident:
        return None
    import sqlalchemy as sa

    if kind in _MSSQL:
        for key in ("user", "email"):
            conn.execute(sa.text("EXEC sp_set_session_context @key = :k, @value = :v"),
                         {"k": f"aicser_{key}", "v": ident.get(key) or None})
        return "mssql"
    if kind in _POSTGRES:
        # Local to this transaction: gone when it ends, so a pooled connection never keeps it.
        conn.execute(sa.text("SELECT set_config('aicser.user', :u, true), set_config('aicser.email', :e, true)"),
                     {"u": ident.get("user") or "", "e": ident.get("email") or ""})
        return "postgres"
    return None


def clear_session_identity(conn: Any, family: Optional[str]) -> None:
    if family != "mssql":
        return
    import sqlalchemy as sa

    try:
        for key in ("user", "email"):
            conn.execute(sa.text("EXEC sp_set_session_context @key = :k, @value = NULL"), {"k": f"aicser_{key}"})
    except Exception:
        pass
