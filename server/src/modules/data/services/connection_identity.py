"""One database, one connection per organization.

A connection is the same database when its type, server, port, database and
user match. Finding one lets the connect flow offer the existing connection
(shared to the project with a grant) instead of storing a second copy whose
tables, metrics and access rules would drift apart.
"""

from __future__ import annotations

import json
from typing import Any, Optional, Tuple
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.ext.asyncio import AsyncSession

Identity = Tuple[str, str, str, str, str]

_DEFAULT_PORTS = {
    "postgresql": 5432,
    "postgres": 5432,
    "redshift": 5439,
    "mysql": 3306,
    "mariadb": 3306,
    "mssql": 1433,
    "sqlserver": 1433,
    "oracle": 1521,
    "clickhouse": 8123,
    "mongodb": 27017,
    "cassandra": 9042,
}

_ALIASES = {"postgres": "postgresql", "sqlserver": "mssql", "mariadb": "mysql"}


def _text(value: Any) -> str:
    return str(value).strip().lower() if value not in (None, "") else ""


def identity(config: Any) -> Optional[Identity]:
    """The (type, server, port, database, user) that names a database, or None when unknown."""
    if isinstance(config, str):
        try:
            config = json.loads(config)
        except ValueError:
            return None
    if not isinstance(config, dict):
        return None
    raw_type = _text(config.get("type") or config.get("db_type"))
    if not raw_type:
        return None
    kind = _ALIASES.get(raw_type, raw_type)
    server = _text(config.get("host") or config.get("account") or config.get("endpoint"))
    if not server:
        return None
    if server in ("127.0.0.1", "::1"):
        server = "localhost"
    port = config.get("port") or _DEFAULT_PORTS.get(raw_type) or ""
    try:
        port = str(int(port)) if port != "" else ""
    except (TypeError, ValueError):
        port = _text(port)
    database = _text(config.get("database") or config.get("db") or config.get("keyspace"))
    user = _text(config.get("username") or config.get("user"))
    return (kind, server, port, database, user)


async def same_connection(
    db: AsyncSession, organization_id: Any, config: Any
) -> Optional[dict]:
    """The organization's active connection to the same database, if there is one."""
    wanted = identity(config)
    if wanted is None or not organization_id:
        return None
    try:
        org = UUID(str(organization_id))
    except ValueError:
        return None
    rows = (
        await db.execute(
            sa.text(
                "SELECT id, name, project_id, connection_config FROM data_sources "
                "WHERE organization_id = :org AND type = 'database' "
                "AND COALESCE(is_active, true) ORDER BY created_at"
            ),
            {"org": org},
        )
    ).all()
    for row in rows:
        if identity(row.connection_config) == wanted:
            return {
                "id": str(row.id),
                "name": row.name,
                "project_id": str(row.project_id) if row.project_id else None,
            }
    return None


async def in_project(db: AsyncSession, data_source_id: str, project_id: Any) -> bool:
    """Whether the connection already belongs to, or is shared with, the project."""
    if not project_id:
        return False
    found = (
        await db.execute(
            sa.text(
                "SELECT 1 FROM data_sources WHERE id = :id AND project_id::text = :p "
                "UNION ALL SELECT 1 FROM data_source_access_grants "
                "WHERE data_source_id = :id AND grantee_type = 'project' AND grantee_id = :p "
                "LIMIT 1"
            ),
            {"id": data_source_id, "p": str(project_id)},
        )
    ).first()
    return found is not None
