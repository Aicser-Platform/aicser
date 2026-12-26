"""The Drive (every file a person keeps, see sources.py) and Automations (everything that runs on its own, see automations.py)."""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional, Union

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from src.core.tool_registry import ToolCaller
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.authentication.rbac.guard import require_permission
from src.modules.data.services.governed_sql import caller_from_token
from src.modules.workspace import service
from src.modules.workspace.sources import CATEGORIES, TYPES

router = APIRouter()
logger = logging.getLogger(__name__)


@router.get("/files")
async def list_files(
    request: Request,
    project_id: Optional[str] = Query(None, max_length=64),
    type: Optional[List[str]] = Query(None, description="Only these kinds: " + ", ".join(TYPES)),
    category: Optional[str] = Query(None, description="Only one group: " + ", ".join(CATEGORIES)),
    folder_id: Optional[str] = Query(None, max_length=64, description='A folder id, or "root" for files in no folder'),
    q: Optional[str] = Query(None, max_length=200),
    mine: bool = Query(False, description="Only files the person owns"),
    limit: int = Query(200, ge=1, le=1000),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """Docs, slides, sheets, notebooks, queries, charts, dashboards, apps, recipes, pipelines,
    alerts, models and decisions the person can open, newest first."""
    c = caller_from_token(current_token, project_id)
    caller = ToolCaller(user_id=str(c.user_id), organization_id=c.organization_id, project_id=c.project_id)
    return await service.list_files(request.app, caller, types=[t for t in type or [] if t in TYPES] or None,
                                    category=category if category in CATEGORIES else None,
                                    folder_id=folder_id, q=(q or "").strip() or None, mine=mine, limit=limit)


# Aicser Desktop's Drive in Explorer, Finder and Linux file managers (desktop docs/DRIVE_INTEGRATION.md).
SYNC_PAGE = 1000
DRIVE_SYNC_MODES = ("on", "managed", "off")


def _as_uuid(v: Any):
    import uuid as _u

    try:
        return _u.UUID(str(v)) if v else None
    except ValueError:
        return None


async def _sync_caller(request: Request, current_token: Any, project_id: Optional[str]):
    """The caller with the organization the desktop asks for (``X-Organization-Id``) when the sign-in token doesn't
    carry one; membership is checked, so another organization's id gives no organization at all."""
    c = caller_from_token(current_token, project_id)
    header = request.headers.get("x-organization-id") if request is not None else None
    if not c.organization_id and isinstance(header, str) and header.strip():
        from src.db.session import async_session
        from src.modules.data.services.governed_sql import resolve_organization

        async with async_session() as db:
            c = await resolve_organization(c, db, header)
    return c


async def drive_policy(organization_id: Optional[str]) -> Dict[str, str]:
    """The organization's Drive rules (``drive_rules.py``): ``drive_sync`` (on, managed = only computers registered as
    devices, off), ``move_out`` (editors, admins, off) and ``backup`` (on, off). Community servers and organizations
    without rules: the defaults."""
    from src.db.session import async_session
    from src.modules.workspace import drive_rules

    async with async_session() as db:
        rules = await drive_rules.get_rules(db, organization_id)
    return {"drive_sync": rules["sync"], "move_out": rules["move_out"], "backup": rules["backup"]}


def _parse_time(value: Optional[str]):
    """An ISO time as an aware datetime, or None when missing or unreadable."""
    from datetime import datetime, timezone

    if not value:
        return None
    try:
        t = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def _after(value: Optional[str], since: Optional[str]) -> bool:
    """Changed after ``since`` (both ISO times). Anything that can't be compared is included: the desktop would
    rather list one item twice than miss a change."""
    if not since:
        return True
    from datetime import datetime, timezone

    def parse(v: str):
        t = datetime.fromisoformat(v.replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=timezone.utc)

    try:
        return parse(value) > parse(since) if value else True
    except ValueError:
        return True


@router.get("/sync/roots")
async def sync_roots(request: Request, current_token: Union[str, dict] = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """The places the person can open, as the desktop's top-level folders: My files, Shared with me, and each
    project they belong to (owners and admins: every project), with whether they may change files there, and the
    organization's policy for showing the Drive on computers."""
    import asyncio

    from src.core.edition import is_ee_enabled
    from src.core.tool_access import has_permission

    c = await _sync_caller(request, current_token, None)
    roots: List[Dict[str, Any]] = [
        {"id": "me", "kind": "me", "name": "My files", "project_id": None, "can_edit": True},
        {"id": "shared", "kind": "shared", "name": "Shared with me", "project_id": None, "can_edit": False},
    ]
    if c.organization_id and is_ee_enabled():
        try:
            from src.modules.project.service import ProjectService

            projects, _ = await ProjectService.list_organization_projects(
                organization_id=str(c.organization_id), user_id=str(c.user_id), page=1, page_size=500)
        except Exception:  # noqa: BLE001 - the person's own places still show
            logger.warning("Drive roots: listing projects failed", exc_info=True)
            projects = []
        callers = [ToolCaller(user_id=str(c.user_id), organization_id=str(c.organization_id), project_id=str(p.id))
                   for p in projects]
        may_edit = await asyncio.gather(*(has_permission(x, "query:save") for x in callers))
        roots += [{"id": f"project:{p.id}", "kind": "project", "name": p.name or "Untitled project",
                   "project_id": str(p.id), "can_edit": bool(edit)} for p, edit in zip(projects, may_edit)]
    from src.db.session import async_session
    from src.modules.files import quota

    async with async_session() as db:
        storage = await quota.storage(db, c.organization_id)
    return {"roots": roots, "policy": await drive_policy(c.organization_id), "storage": storage}


@router.get("/sync/policy")
async def sync_policy(request: Request, current_token: Union[str, dict] = Depends(JWTCookieBearer())) -> Dict[str, str]:
    """The organization's rule for the Drive on computers (see ``drive_policy``); checked by the desktop before it
    shows the Drive and while it is shown."""
    c = await _sync_caller(request, current_token, None)
    return await drive_policy(c.organization_id)


class DriveRulesIn(BaseModel):
    sync: Optional[str] = Field(None, max_length=12)
    move_out: Optional[str] = Field(None, max_length=12)
    backup: Optional[str] = Field(None, max_length=12)


@router.get("/drive-rules")
async def get_drive_rules(request: Request, current_token: Union[str, dict] = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """The organization's Drive rules, and whether this person may change them (owners and admins)."""
    from src.db.session import async_session
    from src.modules.workspace import drive_rules

    c = await _sync_caller(request, current_token, None)
    async with async_session() as db:
        return {"rules": await drive_rules.get_rules(db, c.organization_id), "choices": drive_rules.CHOICES,
                "can_edit": await drive_rules.is_admin(db, c.user_id, c.organization_id)}


@router.put("/drive-rules")
async def put_drive_rules(body: DriveRulesIn, request: Request,
                          current_token: Union[str, dict] = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """Change the organization's Drive rules (owners and admins); recorded in the audit log."""
    from src.db.session import async_session
    from src.modules.workspace import drive_rules
    from src.shared.middleware.audit_logger import log_audit_event

    c = await _sync_caller(request, current_token, None)
    if not c.organization_id:
        raise HTTPException(status_code=400, detail="Drive rules belong to an organization.")
    async with async_session() as db:
        if not await drive_rules.is_admin(db, c.user_id, c.organization_id):
            raise HTTPException(status_code=403, detail="Only the organization's owners and admins can change its Drive rules.")
        before = await drive_rules.get_rules(db, c.organization_id)
        after = await drive_rules.set_rules(db, c.organization_id, body.model_dump(exclude_none=True))
        await db.commit()
    await log_audit_event(event_type="drive_rules_changed", category="files", user_id=str(c.user_id),
                          org_id=str(c.organization_id), resource_type="organization", resource_id=str(c.organization_id),
                          action="update", metadata={"before": before, "after": after})
    return {"rules": after, "choices": drive_rules.CHOICES, "can_edit": True}


@router.get("/sync")
async def sync_tree(
    request: Request,
    project_id: Optional[str] = Query(None, max_length=64),
    root: Optional[str] = Query(None, pattern="^(me|shared)$", description="Without a project: only mine, or only shared with me"),
    since: Optional[str] = Query(None, max_length=40, description="Only items changed after this time (ISO), for a change feed"),
    cursor: Optional[str] = Query(None, max_length=12, pattern="^[0-9]+$", description="next_cursor of the page before"),
    limit: int = Query(SYNC_PAGE, ge=1, le=5000),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """The Drive as a folder tree, for Aicser Desktop to show it in Explorer, Finder and Linux file managers:
    folders, uploads with their size and SHA-256 (real files), and everything else as something that opens in
    Aicser. Only what the person can open. Paged (``next_cursor``, no silent cut-off), optionally only what changed
    ``since`` the last ``listed_at``; each item says whether the person may change it (``can_edit``). Folders come
    on the first page. A ``since`` listing also gives ``removed`` (uploads sent to the bin since then; ``removals`` says the
    server sends them) and ``present``: the key of every item still listed, so anything else is gone. Sensitive
    uploads (payslips, IDs) of someone else, for a person without data:edit, are listed as links with
    ``can_download`` false: they never download to a computer."""
    from datetime import datetime, timezone

    from sqlalchemy import select

    from src.core.tool_access import has_permission
    from src.db.session import async_session
    from src.modules.files.models import WorkspaceFile
    from src.modules.files.pipeline import SENSITIVE_TYPES
    from src.modules.folders.models import AssetFolder

    listed_at = datetime.now(timezone.utc).isoformat()
    c = await _sync_caller(request, current_token, project_id)
    caller = ToolCaller(user_id=str(c.user_id), organization_id=c.organization_id, project_id=c.project_id)
    listing = await service.list_files(request.app, caller, types=None, category=None, folder_id=None, q=None,
                                       mine=False, limit=1_000_000)
    files = listing.get("files") or []
    if root == "me":
        files = [f for f in files if f.get("mine") is not False]
    elif root == "shared":
        files = [f for f in files if f.get("mine") is False]
    # With since, the keys of everything still listed: the desktop drops what isn't (documents deleted on the web,
    # things the person lost access to), whatever its kind. A short string each, on the first page only.
    present = [f"{f['type']}:{f['id']}" for f in files] if since and not cursor else None
    files = [f for f in files if _after(f.get("updated_at"), since)]
    offset = int(cursor) if cursor else 0
    page = files[offset:offset + limit]
    next_cursor = str(offset + limit) if offset + limit < len(files) else None

    # In a project, changing files takes query:save (as the file routes); without one, the person's own items are
    # theirs to change and what others shared is read-only here.
    project_edit = await has_permission(caller, "query:save") if c.project_id else None
    upload_ids = [_as_uuid(f["id"]) for f in page if f.get("type") == "upload" and _as_uuid(f.get("id"))]
    org, proj = _as_uuid(c.organization_id), _as_uuid(c.project_id)
    async with async_session() as db:
        folders = [] if offset or root == "shared" else (await db.execute(select(AssetFolder).where(
            AssetFolder.organization_id.is_not_distinct_from(org), AssetFolder.project_id.is_not_distinct_from(proj),
            *( [AssetFolder.user_id == _as_uuid(c.user_id)] if proj is None else [] )))).scalars().all()
        uploads = {str(r.id): r for r in (await db.execute(select(WorkspaceFile).where(WorkspaceFile.id.in_(upload_ids)))).scalars().all()} if upload_ids else {}
        removed: List[str] = []
        since_at = _parse_time(since)
        if since_at is not None and not offset and root != "shared":
            removed = [f"upload:{i}" for i in (await db.execute(select(WorkspaceFile.id).where(
                WorkspaceFile.is_deleted.is_(True), WorkspaceFile.updated_at > since_at,
                WorkspaceFile.organization_id.is_not_distinct_from(org), WorkspaceFile.project_id.is_not_distinct_from(proj),
                *([WorkspaceFile.user_id == _as_uuid(c.user_id)] if proj is None else []),
            ))).scalars().all()]
    sensitive = any(u.doc_type in SENSITIVE_TYPES and str(u.user_id) != str(c.user_id) for u in uploads.values())
    may_edit_data = await has_permission(caller, "data:edit") if sensitive else True
    out = []
    for f in page:
        mine = f.get("mine") is not False
        item = {"key": f"{f['type']}:{f['id']}", "type": f["type"], "id": f["id"], "name": f.get("name") or "Untitled",
                # Shared items are listed flat: their folders are the owner's.
                "folder_id": None if root == "shared" else f.get("folder_id"),
                "updated_at": f.get("updated_at"), "open_url": f.get("open_url"),
                "can_edit": bool(project_edit) if c.project_id else mine}
        up = uploads.get(str(f["id"])) if f["type"] == "upload" else None
        hidden = up is not None and up.doc_type in SENSITIVE_TYPES and str(up.user_id) != str(c.user_id) and not may_edit_data
        if up is not None and not hidden:
            item.update(content="file", can_download=True, size=up.size, sha256=up.sha256, ext=up.ext,
                        mine=str(up.user_id) == str(c.user_id))
        else:
            item.update(content="link", can_download=False)
        out.append(item)
    return {"folders": [{"id": str(x.id), "parent_id": str(x.parent_id) if x.parent_id else None, "name": x.name}
                        for x in folders],
            "files": out, "total": len(files), "next_cursor": next_cursor, "listed_at": listed_at,
            "removed": removed, "removals": root != "shared", "present": present,
            "can_edit": bool(project_edit) if c.project_id else root != "shared"}


@router.post("/export")
async def export_workspace(project_id: Optional[str] = Query(None, max_length=64),
                           current_token: Union[str, dict] = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """Export everything you can open in this project — documents, sheets, notebooks, dashboards, apps with
    their records, uploads — in open formats, as one zip that appears in your Drive when ready."""
    from src.modules.workspace import export

    caller = caller_from_token(current_token, project_id)
    await require_permission(caller.user_id, "query:save", organization_id=caller.organization_id, project_id=caller.project_id)
    return await export.start(caller.user_id, caller.organization_id, caller.project_id)



class SwitchIn(BaseModel):
    on: bool


def _tool_caller(current_token: Any, project_id: Optional[str]) -> ToolCaller:
    c = caller_from_token(current_token, project_id)
    return ToolCaller(user_id=str(c.user_id), organization_id=c.organization_id, project_id=c.project_id)


async def _org_caller(request: Request, current_token: Any, project_id: Optional[str]) -> ToolCaller:
    """The caller with their organization filled in (most sign-in tokens don't carry it): the one the
    request asks for when they belong to it, else their first — membership checked."""
    from src.db.session import async_session
    from src.modules.data.services.governed_sql import resolve_organization

    c = caller_from_token(current_token, project_id)
    async with async_session() as db:
        c = await resolve_organization(c, db, request.headers.get("x-organization-id"))
    return ToolCaller(user_id=str(c.user_id), organization_id=c.organization_id, project_id=c.project_id)


@router.get("/automations")
async def list_automations(
    request: Request,
    project_id: Optional[str] = Query(None, max_length=64),
    kind: Optional[List[str]] = Query(None, description="Only these kinds"),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """Everything that runs on its own — agent schedules, briefings, alerts, app automations, pipelines,
    scheduled notebooks and sheets, folder syncs, model retraining and scoring, scheduled decisions — in one
    list: when each runs, whether it is on, and how it last went (what needs attention first)."""
    from src.modules.workspace import automations

    return await automations.list_automations(request.app, await _org_caller(request, current_token, project_id),
                                              kinds=[k for k in kind or [] if k in automations.KIND_NAMES] or None)


@router.get("/runs")
async def run_history(
    request: Request,
    project_id: Optional[str] = Query(None, max_length=64),
    days: int = Query(7, ge=1, le=90),
    kind: Optional[List[str]] = Query(None, description="Only these kinds"),
    status: Optional[str] = Query(None, pattern="^(ok|failed|running|fired|resolved)$"),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """One history of every run of what runs on its own (scheduled tasks, AI decisions, notebooks, sheets,
    pipelines, alerts, app automations), newest first. Admins see the organization's; others their own."""
    from src.modules.workspace import runs

    caller = await _org_caller(request, current_token, project_id)
    return await runs.history(caller.user_id, caller.organization_id, days=days, kinds=kind, status=status)


class SchedulePreviewIn(BaseModel):
    rule: Dict[str, Any]
    kind: str = "agent"
    subject_id: Optional[str] = None


@router.post("/schedules/preview")
async def preview_schedule(
    request: Request,
    body: SchedulePreviewIn,
    project_id: Optional[str] = Query(None, max_length=64),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """Before saving a schedule: its next runs, how many runs a month, the compute that takes (from this item's recent
    runs) and whether the plan allows it. Saves nothing."""
    from src.core.run_limits import RunLimitError, check_schedule, limits_for
    from src.db.session import async_session
    from src.shared.schedule_math import RuleError, clean_rule, upcoming

    caller = await _org_caller(request, current_token, project_id)
    try:
        rule = clean_rule(body.rule)
    except RuleError as exc:
        return {"ok": False, "problem": str(exc), "upcoming": [], "runs_per_month": 0}
    async with async_session() as db:
        problem = None
        try:
            est = await check_schedule(db, caller.organization_id, rule, kind=body.kind[:24],
                                       subject_id=(body.subject_id or None))
        except RunLimitError as exc:
            problem, est = exc.message, {"limits": await limits_for(db, caller.organization_id)}
    from src.shared.schedule_math import runs_in

    limits = est.pop("limits", {}) or {}
    return {"ok": problem is None, "problem": problem, "rule": rule,
            "upcoming": [d.isoformat() for d in upcoming(rule, 5)],
            "runs_per_month": est.get("runs_per_month", runs_in(rule, 30)), "typical_minutes": est.get("typical_minutes"),
            "minutes_per_month": est.get("minutes_per_month"),
            "min_interval_minutes": limits.get("min_interval_minutes"), "plan": limits.get("plan")}


@router.get("/runs/usage")
async def run_usage(
    request: Request,
    project_id: Optional[str] = Query(None, max_length=64),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """This month's run minutes by kind, schedules by kind, runs going now, the plan's run limits, the budget and the
    month-end projection."""
    from src.core.run_limits import usage
    from src.db.session import async_session

    caller = await _org_caller(request, current_token, project_id)
    if not caller.organization_id:
        raise HTTPException(status_code=404, detail="No organization")
    async with async_session() as db:
        return await usage(db, caller.organization_id)


class RunBudgetIn(BaseModel):
    cap_minutes: Optional[int] = None
    at_cap: str = "notify"


@router.put("/runs/budget")
async def set_run_budget(
    request: Request,
    body: RunBudgetIn,
    project_id: Optional[str] = Query(None, max_length=64),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """An admin sets the monthly run budget and what happens at it: notify admins and keep running, or pause scheduled
    runs until next month. Runs a person starts are never paused."""
    import json

    from sqlalchemy import text

    from src.core.run_limits import BUDGET_ACTIONS, budget_of
    from src.db.session import async_session

    caller = await _org_caller(request, current_token, project_id)
    await require_permission(caller.user_id, "org:edit", organization_id=caller.organization_id)
    if body.at_cap not in BUDGET_ACTIONS:
        raise HTTPException(status_code=400, detail="At the budget: notify or pause.")
    if body.cap_minutes is not None and not 1 <= body.cap_minutes <= 10_000_000:
        raise HTTPException(status_code=400, detail="The budget is 1 or more run minutes, or empty for the plan's own.")
    value = budget_of({"run_budget": body.model_dump()})
    async with async_session() as db:
        await db.execute(text(
            "UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object('run_budget', CAST(:b AS jsonb)) "
            "WHERE id::text = :o"), {"o": str(caller.organization_id), "b": json.dumps(value)})
        await db.commit()
    return value


@router.post("/automations/{kind}/{automation_id}/switch")
async def switch_automation(
    request: Request,
    kind: str,
    automation_id: str,
    body: SwitchIn,
    project_id: Optional[str] = Query(None, max_length=64),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """Switch one automation on or off (through its own module, so its own permission applies)."""
    from src.core.tool_registry import ToolError
    from src.modules.workspace import automations

    if kind not in automations.KIND_NAMES or len(automation_id) > 140:
        raise HTTPException(status_code=404, detail="Automation not found")
    try:
        return await automations.set_on(request.app, _tool_caller(current_token, project_id), kind, automation_id, body.on)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ToolError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
