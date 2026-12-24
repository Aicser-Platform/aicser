"""Why can this person see this? One answer for any dashboard, chart, data source or app, read from the same facts
that decide access (rbac_service.has_dashboard_access and its kin): who owns it, whether it is public, the person's
organization role and project roles, and which of them carries the permission it needs. Each reason says where it is
changed, so an admin can take access away at its source.

Row and column rules on a data source narrow what someone sees inside it; they are explained per connection
(data.explain_access_for_member) and pointed to from here.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from sqlalchemy import text

from src.db.session import async_session


@dataclass(frozen=True)
class Kind:
    table: str
    owner: str
    permission: str
    public_sql: Optional[str]
    label: str


KINDS: Dict[str, Kind] = {
    "dashboard": Kind("dashboards", "created_by", "dashboard:view", "coalesce(config->>'is_public', 'false') = 'true'", "dashboard"),
    "chart": Kind("charts", "user_id", "chart:view", None, "chart"),
    "data_source": Kind("data_sources", "coalesce(created_by, user_id)", "data:view", None, "data source"),
    "app": Kind("app_definitions", "created_by", "data:view", None, "app"),
}
ADMIN_ROLES = ("owner", "admin")


async def explain(kind: str, resource_id: str, person_id: str, organization_id: str) -> Dict[str, Any]:
    k = KINDS.get(kind)
    if not k:
        return {"found": False, "reason": "Pick a dashboard, chart, data source or app."}
    async with async_session() as db:
        row = (await db.execute(text(
            f"SELECT r.id::text AS id, r.{'title' if kind == 'chart' else 'name'} AS name, {k.owner}::text AS owner, "
            f"r.project_id::text AS project_id, p.name AS project, coalesce(p.organization_id, "
            f"{'r.organization_id' if kind in ('data_source', 'app') else 'NULL'})::text AS organization_id"
            f"{', (' + k.public_sql + ') AS public' if k.public_sql else ', false AS public'} "
            f"FROM {k.table} r LEFT JOIN projects p ON p.id = r.project_id WHERE r.id::text = :i"),
            {"i": str(resource_id)})).mappings().first()
        if not row or str(row["organization_id"] or "") != str(organization_id):
            return {"found": False, "reason": f"That {k.label} isn't in this organization."}
        roles = (await db.execute(text("""
            SELECT r.name, coalesce(r.display_name, r.name) AS label, ur.project_id::text AS project_id,
                   EXISTS (SELECT 1 FROM role_permissions rp JOIN permissions pm ON pm.id = rp.permission_id
                           WHERE rp.role_id = r.id AND pm.code = :perm) AS grants
            FROM user_roles ur JOIN roles r ON r.id = ur.role_id
            WHERE ur.user_id::text = :u AND ur.organization_id::text = :o AND ur.is_active AND NOT ur.is_deleted
              AND (ur.project_id IS NULL OR ur.project_id::text = :p)"""),
            {"perm": k.permission, "u": str(person_id), "o": str(organization_id), "p": row["project_id"] or ""})).mappings().all()
    reasons: List[Dict[str, Any]] = []
    member = bool(roles)
    if row["public"]:
        reasons.append({"kind": "public", "text": f"The {k.label} has a public link: anyone with it can open it.",
                        "change": "Turn off its public link where it's shared."})
    if row["owner"] and str(row["owner"]) == str(person_id):
        reasons.append({"kind": "owner", "text": f"They made this {k.label}.", "change": "Give it to someone else to remove this."})
    for r in roles:
        where = f"in the project “{row['project']}”" if r["project_id"] else "in the organization"
        if str(r["name"]).lower() in ADMIN_ROLES and not r["project_id"]:
            reasons.append({"kind": "admin", "text": f"They are {r['label']} of the organization, which opens everything.",
                            "change": "Settings › Team: change their role."})
        elif r["grants"]:
            reasons.append({"kind": "project_role" if r["project_id"] else "org_role",
                            "text": f"Their role {r['label']} {where} includes {k.permission}.",
                            "change": "Project › Members: change their role there." if r["project_id"] else "Settings › Team: change their role."})
    can = bool(reasons)
    if not member and not row["public"]:
        reasons.append({"kind": "none", "text": "They aren't a member of this organization.", "change": None})
    elif not can:
        reasons.append({"kind": "none", "text": f"None of their roles includes {k.permission}, and the {k.label} isn't theirs or public.",
                        "change": None})
    notes: List[str] = []
    if kind == "data_source":
        notes.append("Row and column rules on this connection can still narrow what they see inside it: see the connection's Access rules.")
    if kind == "app":
        notes.append("Inside the app, its own roles and record rules decide which tables and records they see (the app's Settings › Access).")
    return {"found": True, "kind": kind, "name": row["name"], "project": row["project"], "can": can, "reasons": reasons, "notes": notes}
