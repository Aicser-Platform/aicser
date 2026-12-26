"""Governance overview: every connection's access rules in one table.

Rules stay where they are edited (each connection's Access tab); this page only reads them,
so there is one policy engine and one place to look across the project.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Union

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.data.models import (
    DataSource,
    DataSourceAccessGrant,
    DataSourceCLSPolicy,
    DataSourceCLSRule,
    DataSourceRLSPolicy,
)
from src.modules.data.services.data_source_access_service import (
    DATA_SOURCE_PERMISSION_MANAGE,
    DataSourceAccessService,
)
from src.modules.data.services.governed_sql import caller_from_token

router = APIRouter()

# Roles reviewed as privileged access (SOC 2 CC6.2): every admin role, narrow ones included.
PRIVILEGED_ROLES = ("org_owner", "org_admin", "org_security_admin", "org_people_admin", "org_billing_admin")


def _counts(rows) -> Dict[str, int]:
    return {str(k): int(v) for k, v in rows}


@router.get("/overview")
async def overview(
    project_id: Optional[str] = Query(default=None),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    caller = caller_from_token(current_token, project_id)
    ids = await DataSourceAccessService.list_accessible_source_ids(
        caller.user_id, caller.organization_id, project_id=caller.project_id,
        permission=DATA_SOURCE_PERMISSION_MANAGE, session=db,
    )
    if not ids:
        return {"sources": [], "totals": {"sources": 0, "unprotected": 0}}

    sources = (await db.execute(
        select(DataSource.id, DataSource.name, DataSource.type, DataSource.db_type)
        .where(DataSource.id.in_(ids), DataSource.is_active.is_(True))
    )).all()

    rls = _counts((await db.execute(
        select(DataSourceRLSPolicy.data_source_id, func.count())
        .where(DataSourceRLSPolicy.data_source_id.in_(ids), DataSourceRLSPolicy.enabled.is_(True),
               DataSourceRLSPolicy.is_deleted.is_not(True))
        .group_by(DataSourceRLSPolicy.data_source_id)
    )).all())
    masked = _counts((await db.execute(
        select(DataSourceCLSPolicy.data_source_id, func.count(DataSourceCLSRule.id))
        .join(DataSourceCLSRule, DataSourceCLSRule.policy_id == DataSourceCLSPolicy.id)
        .where(DataSourceCLSPolicy.data_source_id.in_(ids), DataSourceCLSPolicy.is_deleted.is_not(True))
        .group_by(DataSourceCLSPolicy.data_source_id)
    )).all())
    grant_base = and_(
        DataSourceAccessGrant.data_source_id.in_(ids),
        DataSourceAccessGrant.is_active.is_(True),
        DataSourceAccessGrant.is_deleted.is_not(True),
    )
    grants = _counts((await db.execute(
        select(DataSourceAccessGrant.data_source_id, func.count()).where(grant_base)
        .group_by(DataSourceAccessGrant.data_source_id)
    )).all())
    # A grant that can query with no row rule attached sees every row.
    unfiltered = _counts((await db.execute(
        select(DataSourceAccessGrant.data_source_id, func.count())
        .where(grant_base, DataSourceAccessGrant.rls_policy_id.is_(None),
               DataSourceAccessGrant.permissions.contains(["query"]))
        .group_by(DataSourceAccessGrant.data_source_id)
    )).all())

    out: List[Dict[str, Any]] = []
    for sid, name, stype, db_type in sources:
        sid = str(sid)
        out.append({
            "id": sid,
            "name": name,
            "kind": db_type or stype,
            "row_rules": rls.get(sid, 0),
            "masked_columns": masked.get(sid, 0),
            "grants": grants.get(sid, 0),
            "unfiltered_grants": unfiltered.get(sid, 0),
        })
    out.sort(key=lambda r: (-r["unfiltered_grants"], r["name"].lower()))
    return {
        "sources": out,
        "totals": {
            "sources": len(out),
            "unprotected": sum(1 for r in out if r["unfiltered_grants"] and not r["row_rules"]),
            "row_rules": sum(r["row_rules"] for r in out),
            "masked_columns": sum(r["masked_columns"] for r in out),
        },
    }


# ── Access review: who can reach what, inside and outside ───────────────────────────────────────

async def _table(db: AsyncSession, name: str) -> bool:
    from sqlalchemy import text

    return bool((await db.execute(text("SELECT to_regclass(:t)"), {"t": name})).scalar())


@router.get("/access-review")
async def access_review(
    project_id: Optional[str] = Query(default=None),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Who has access, for a periodic access review: every member with their organization role, projects,
    connection grants, API keys, two-step sign-in and last activity (flagging admins, people inactive 90
    days, and missing two-step sign-in), and everything that reaches outside the organization — public
    links, embeds, partner data shares, API keys, organization agents. Admins only."""
    from sqlalchemy import text

    from src.modules.authentication.rbac.guard import require_any_permission

    from src.modules.data.services.governed_sql import resolve_organization

    caller = await resolve_organization(caller_from_token(current_token, project_id), db)
    if not caller.organization_id:
        return {"people": [], "outside": {}, "totals": {}}
    await require_any_permission(caller.user_id, ("org:manage_users", "org:manage_security"), organization_id=caller.organization_id)
    return {**await access_snapshot(db, str(caller.organization_id)), "last_review": await last_review(db, str(caller.organization_id))}


async def access_snapshot(db: AsyncSession, organization_id: str) -> Dict[str, Any]:
    """Who has access and what reaches outside, for the review page, its sign-off and the evidence pack."""
    from sqlalchemy import text

    p = {"o": str(organization_id)}

    async def rows(sql: str) -> List[Dict[str, Any]]:
        return [dict(r) for r in (await db.execute(text(sql), p)).mappings().all()]

    people = await rows("""
        SELECT u.id AS user_id, trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')) AS name, u.email,
               (u.totp_secret IS NOT NULL) AS two_step, u.is_active AS account_active,
               (SELECT r.name FROM user_roles x JOIN roles r ON r.id = x.role_id
                 WHERE x.user_id = u.id AND x.organization_id = CAST(:o AS uuid) AND x.project_id IS NULL
                   AND x.is_active AND NOT x.is_deleted
                 ORDER BY CASE r.name WHEN 'org_owner' THEN 0 WHEN 'org_admin' THEN 1 WHEN 'org_security_admin' THEN 2
                   WHEN 'org_people_admin' THEN 3 WHEN 'org_billing_admin' THEN 4 WHEN 'org_member' THEN 5 ELSE 6 END
                 LIMIT 1) AS org_role,
               (SELECT count(DISTINCT x.project_id) FROM user_roles x JOIN projects pr ON pr.id = x.project_id
                 WHERE x.user_id = u.id AND pr.organization_id = CAST(:o AS uuid) AND x.is_active AND NOT x.is_deleted) AS projects,
               (SELECT max(a.created_at) FROM audit_logs a WHERE a.user_id = u.id AND a.org_id = CAST(:o AS uuid)) AS last_active
        FROM users u
        WHERE u.id IN (SELECT user_id FROM user_roles WHERE organization_id = CAST(:o AS uuid) AND project_id IS NULL
                       AND is_active AND NOT is_deleted)
        ORDER BY u.email""")
    grants: Dict[str, int] = {}
    if await _table(db, "data_source_access_grants"):
        for r in await rows("""SELECT grantee_id, count(*) AS n FROM data_source_access_grants
                               WHERE organization_id = CAST(:o AS uuid) AND grantee_type = 'user'
                                 AND is_active AND NOT is_deleted GROUP BY 1"""):
            grants[str(r["grantee_id"])] = int(r["n"])
    keys: Dict[str, int] = {}
    if await _table(db, "platform_api_keys"):
        for r in await rows("""SELECT user_id, count(*) AS n FROM platform_api_keys
                               WHERE organization_id = CAST(:o AS uuid) AND revoked_at IS NULL GROUP BY 1"""):
            keys[str(r["user_id"])] = int(r["n"])

    from datetime import datetime, timedelta, timezone

    stale = datetime.now(timezone.utc) - timedelta(days=90)
    out_people = []
    for r in people:
        uid = str(r["user_id"])
        last = r["last_active"]
        flags = []
        if r["org_role"] in PRIVILEGED_ROLES:
            flags.append("admin")
        if not r["two_step"]:
            flags.append("no_two_step")
        if last is None or last < stale:
            flags.append("inactive_90d")
        if r["account_active"] is False:
            flags.append("account_off")
        out_people.append({"user_id": uid, "name": r["name"] or None, "email": r["email"], "org_role": r["org_role"],
                           "projects": int(r["projects"] or 0), "source_grants": grants.get(uid, 0),
                           "api_keys": keys.get(uid, 0), "two_step": bool(r["two_step"]),
                           "last_active": last.isoformat() if last else None, "flags": flags})

    outside: Dict[str, Any] = {}
    if await _table(db, "share_links"):
        outside["public_links"] = await rows("""
            SELECT id, title, kind, expires_at, view_count, last_viewed_at, (password_hash IS NOT NULL) AS password
            FROM share_links WHERE organization_id = CAST(:o AS uuid) AND access = 'public' AND status = 'active'
              AND is_deleted IS NOT TRUE AND (expires_at IS NULL OR expires_at > now())
            ORDER BY created_at DESC LIMIT 50""")
    if await _table(db, "data_shares"):
        outside["data_shares"] = await rows("""
            SELECT id, name, recipient, expires_at, last_accessed_at, access_count FROM data_shares
            WHERE organization_id = CAST(:o AS uuid) AND revoked_at IS NULL AND deleted_at IS NULL
              AND (expires_at IS NULL OR expires_at > now()) ORDER BY created_at DESC LIMIT 50""")
    if await _table(db, "dashboard_embeds"):
        outside["embeds"] = int((await db.execute(text("""
            SELECT count(*) FROM dashboard_embeds e JOIN dashboards d ON d.id = e.dashboard_id
            JOIN projects pr ON pr.id = d.project_id
            WHERE pr.organization_id = CAST(:o AS uuid) AND e.is_active AND e.is_deleted IS NOT TRUE
              AND (e.expires_at IS NULL OR e.expires_at > now())"""), p)).scalar() or 0)
    if await _table(db, "agent_org_agents"):
        outside["org_agents"] = await rows("""
            SELECT id, name, status, max_tier FROM agent_org_agents WHERE organization_id = CAST(:o AS uuid)
              AND status <> 'deleted' ORDER BY name""")
    outside["api_keys"] = sum(keys.values())
    return {
        "people": out_people,
        "outside": outside,
        "totals": {"members": len(out_people), "admins": sum(1 for x in out_people if "admin" in x["flags"]),
                   "inactive_90d": sum(1 for x in out_people if "inactive_90d" in x["flags"]),
                   "no_two_step": sum(1 for x in out_people if "no_two_step" in x["flags"])},
    }


REVIEW_EVERY_DAYS = 90


async def last_review(db: AsyncSession, organization_id: str) -> Dict[str, Any]:
    """The latest signed-off access review (an audit event, so it is append-only, sealed and streamed like the rest)."""
    from datetime import datetime, timezone

    from sqlalchemy import text

    row = (await db.execute(text("""
        SELECT created_at, user_id, metadata FROM audit_logs
        WHERE org_id = CAST(:o AS uuid) AND event_type = 'access_review_completed'
        ORDER BY created_at DESC LIMIT 1"""), {"o": organization_id})).mappings().first()
    if not row:
        return {"at": None, "days_ago": None, "due": True, "every_days": REVIEW_EVERY_DAYS}
    days = (datetime.now(timezone.utc) - row["created_at"]).days
    return {"at": row["created_at"].isoformat(), "days_ago": days, "due": days >= REVIEW_EVERY_DAYS,
            "every_days": REVIEW_EVERY_DAYS, "by": str(row["user_id"]) if row["user_id"] else None,
            "summary": (row["metadata"] or {}).get("totals"), "notes": (row["metadata"] or {}).get("notes")}


class ReviewDone(BaseModel):
    notes: str = Field(default="", max_length=2000)
    # What the reviewer changed: access removed, roles lowered, links taken down.
    changes: int = Field(default=0, ge=0, le=100000)


@router.get("/why")
async def why_access(
    kind: str = Query(..., pattern="^(dashboard|chart|data_source|app)$"),
    resource_id: str = Query(..., max_length=64),
    person_id: str = Query(..., max_length=64),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Why a person can (or can't) open one dashboard, chart, data source or app: ownership, a public link, their
    organization and project roles and which of them carries the permission, each with where it is changed. Admins."""
    from src.modules.authentication.rbac.guard import require_any_permission
    from src.modules.data.services.governed_sql import resolve_organization
    from src.modules.governance.why import explain

    caller = await resolve_organization(caller_from_token(current_token, None), db)
    if not caller.organization_id:
        return {"found": False, "reason": "Join or create an organization first."}
    await require_any_permission(caller.user_id, ("org:manage_users", "org:manage_security"), organization_id=caller.organization_id)
    return await explain(kind, resource_id, person_id, str(caller.organization_id))


@router.post("/access-review/complete")
async def complete_access_review(
    body: ReviewDone,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
) -> Dict[str, Any]:
    """Sign off an access review: what was reviewed (counts and flags at this moment), by whom, the changes made and
    notes. The record is an audit event, the evidence a SOC 2 or ISO 27001 auditor asks for each period."""
    from src.modules.authentication.rbac.guard import require_any_permission
    from src.modules.data.services.governed_sql import resolve_organization
    from src.shared.middleware.audit_logger import log_audit_event

    caller = await resolve_organization(caller_from_token(current_token, None), db)
    if not caller.organization_id:
        return {"ok": False}
    await require_any_permission(caller.user_id, ("org:manage_users", "org:manage_security"), organization_id=caller.organization_id)
    snap = await access_snapshot(db, str(caller.organization_id))
    flagged = [{"email": x["email"], "flags": x["flags"]} for x in snap["people"] if set(x["flags"]) - {"admin"}]
    await log_audit_event("access_review_completed", category="security", user_id=str(caller.user_id),
                          org_id=str(caller.organization_id), resource_type="organization",
                          resource_id=str(caller.organization_id), action="review",
                          metadata={"totals": snap["totals"], "flagged": flagged[:200], "changes": body.changes,
                                    "notes": body.notes.strip()[:2000],
                                    "outside": {k: (len(v) if isinstance(v, list) else v) for k, v in snap["outside"].items()}})
    return {"ok": True, "totals": snap["totals"]}
