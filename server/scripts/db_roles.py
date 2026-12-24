"""The app's own database role: the server runs as a role without superuser or BYPASSRLS, so row-level security
(alembic 2027_01_18_tenant_rls, src/core/tenant_scope.py) holds and a SQL mistake can't reach the server's files.

Off unless AISER_DB_APP_PASSWORD is set. Then, after migrations, with the owner account from DATABASE_URL:

    eval "$(python scripts/db_roles.py setup)"   # create or update the role, its grants and ownerships
    eval "$(python scripts/db_roles.py env)"     # other containers: only point their URLs at the role

Both print shell exports: every environment value that carries the owner's credentials now carries the app role's,
POSTGRES_PASSWORD is dropped, and AISER_DB_RLS=on. Migrations keep using the owner (they run before this).

The role (AISER_DB_APP_ROLE, default aicser_app) may: read and write every table in public (default privileges cover
tables later migrations add), create schemas (each app's own) and the per-app read-only roles, and owns every
schema outside public with what is in it, since the server changes those tables itself.
"""

from __future__ import annotations

import asyncio
import os
import re
import shlex
import sys
from urllib.parse import quote, unquote, urlsplit

SYSTEM_SCHEMAS = ("public", "information_schema")
ROLE_RE = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")


def _role() -> str:
    role = (os.getenv("AISER_DB_APP_ROLE") or "aicser_app").strip()
    if not ROLE_RE.match(role):
        raise SystemExit("AISER_DB_APP_ROLE must be lowercase letters, digits and underscores.")
    return role


def _owner() -> tuple:
    url = os.getenv("DATABASE_URL") or ""
    parts = urlsplit(url)
    if not parts.username:
        raise SystemExit("DATABASE_URL has no user.")
    return url, unquote(parts.username), unquote(parts.password or ""), parts.path.lstrip("/")


def _lit(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _ident(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


def statements(role: str, password: str, database: str, owner: str, schemas, roles):
    r = _ident(role)
    out = [
        f"""DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = {_lit(role)}) THEN
    CREATE ROLE {r} LOGIN;
  END IF;
END $$""",
        f"ALTER ROLE {r} WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB CREATEROLE INHERIT PASSWORD {_lit(password)}",
        # Roles it makes (each app's read-only role) stay droppable by it: DROP OWNED needs their privileges.
        f"ALTER ROLE {r} SET createrole_self_grant = 'inherit'",
        # A transaction left open (a crashed request, a lost connection) can't hold locks for long.
        f"ALTER ROLE {r} SET idle_in_transaction_session_timeout = '5min'",
        f"GRANT CONNECT, CREATE, TEMPORARY ON DATABASE {_ident(database)} TO {r} WITH GRANT OPTION",
        f"GRANT USAGE, CREATE ON SCHEMA public TO {r}",
        f"GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public TO {r}",
        f"GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO {r}",
        f"GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO {r}",
        f"ALTER DEFAULT PRIVILEGES FOR ROLE {_ident(owner)} IN SCHEMA public "
        f"GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES TO {r}",
        f"ALTER DEFAULT PRIVILEGES FOR ROLE {_ident(owner)} IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO {r}",
        f"ALTER DEFAULT PRIVILEGES FOR ROLE {_ident(owner)} IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO {r}",
        f"GRANT pg_monitor TO {r}",
    ]
    for s in schemas:
        out.append(f"ALTER SCHEMA {_ident(s)} OWNER TO {r}")
    for other in roles:
        out.append(f"GRANT {_ident(other)} TO {r} WITH ADMIN TRUE, INHERIT TRUE, SET FALSE")
    return out


OBJECTS = """
SELECT CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,
       format('%I.%I', n.nspname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = ANY($1::text[]) AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
  AND pg_get_userbyid(c.relowner) <> $2
  AND NOT (c.relkind = 'S' AND EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a', 'i')))
UNION ALL
SELECT 'FUNCTION', format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid))
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = ANY($1::text[]) AND pg_get_userbyid(p.proowner) <> $2 AND p.prokind = 'f'
"""


async def setup() -> None:
    import asyncpg

    url, owner, _pw, database = _owner()
    role, password = _role(), os.environ["AISER_DB_APP_PASSWORD"]
    conn = await asyncpg.connect(url.replace("+asyncpg", ""))
    try:
        # Only schemas the server made (each app's, segments', the lake catalog): never extensions' or the system's.
        schemas = [r[0] for r in await conn.fetch(
            "SELECT n.nspname FROM pg_namespace n WHERE n.nspname <> ALL($1::text[]) AND n.nspname NOT LIKE 'pg\\_%' "
            "AND NOT EXISTS (SELECT 1 FROM pg_extension e WHERE e.extnamespace = n.oid) ORDER BY 1", list(SYSTEM_SCHEMAS))]
        roles = [r[0] for r in await conn.fetch(
            "SELECT rolname FROM pg_roles WHERE (rolname LIKE 'app\\_%\\_ro' OR rolname LIKE 'seg\\_%\\_ro') "
            "AND NOT rolsuper ORDER BY 1")]
        async with conn.transaction():
            for stmt in statements(role, password, database, owner, schemas, roles):
                await conn.execute(stmt)
            for kind, name in await conn.fetch(OBJECTS, schemas, role):
                await conn.execute(f"ALTER {kind} {name} OWNER TO {_ident(role)}")
    finally:
        await conn.close()


def exports() -> str:
    url, _owner_name, _pw, _db = _owner()
    role, password = _role(), os.environ["AISER_DB_APP_PASSWORD"]
    old = urlsplit(url).netloc.rsplit("@", 1)[0] + "@"  # the owner's credentials exactly as the URLs carry them
    new = f"{quote(role, safe='')}:{quote(password, safe='')}@"
    lines = []
    for key, value in sorted(os.environ.items()):
        if old in value:
            lines.append(f"export {key}={shlex.quote(value.replace(old, new))}")
    lines.append("export AISER_DB_RLS=on")
    lines.append("unset POSTGRES_PASSWORD")
    return "\n".join(lines)


def main(argv) -> int:
    mode = argv[1] if len(argv) > 1 else ""
    if mode not in ("setup", "env"):
        print("usage: db_roles.py setup|env", file=sys.stderr)
        return 2
    if not (os.getenv("AISER_DB_APP_PASSWORD") or "").strip():
        return 0  # not turned on: the server keeps the owner account
    if mode == "setup":
        asyncio.run(setup())
    print(exports())
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
