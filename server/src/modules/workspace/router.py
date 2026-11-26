"""The Drive (every file a person keeps, see sources.py) and Automations (everything that runs on its own, see automations.py)."""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Union

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel

from src.core.tool_registry import ToolCaller
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.authentication.rbac.guard import require_permission
from src.modules.data.services.governed_sql import caller_from_token
from src.modules.workspace import service
from src.modules.workspace.sources import CATEGORIES, TYPES

router = APIRouter()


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


@router.get("/sync")
async def sync_tree(
    request: Request,
    project_id: Optional[str] = Query(None, max_length=64),
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
) -> Dict[str, Any]:
    """The Drive as a folder tree, for Aicser Desktop to show it in Explorer, Finder and Linux file managers:
    folders, uploads with their size and SHA-256 (real files), and everything else as something that opens in
    Aicser. Only what the person can open."""
    from sqlalchemy import select

    from src.db.session import async_session
    from src.modules.files.models import WorkspaceFile
    from src.modules.folders.models import AssetFolder

    c = caller_from_token(current_token, project_id)
    caller = ToolCaller(user_id=str(c.user_id), organization_id=c.organization_id, project_id=c.project_id)
    listing = await service.list_files(request.app, caller, types=None, category=None, folder_id=None, q=None,
                                       mine=False, limit=1000)
    files = listing.get("files") or []

    def u(v: Any):
        import uuid as _u

        try:
            return _u.UUID(str(v)) if v else None
        except ValueError:
            return None

    upload_ids = [u(f["id"]) for f in files if f.get("type") == "upload" and u(f.get("id"))]
    org, proj = u(c.organization_id), u(c.project_id)
    async with async_session() as db:
        folders = (await db.execute(select(AssetFolder).where(
            AssetFolder.organization_id.is_not_distinct_from(org), AssetFolder.project_id.is_not_distinct_from(proj),
            *( [AssetFolder.user_id == u(c.user_id)] if proj is None else [] )))).scalars().all()
        uploads = {str(r.id): r for r in (await db.execute(select(WorkspaceFile).where(WorkspaceFile.id.in_(upload_ids)))).scalars().all()} if upload_ids else {}
    out = []
    for f in files:
        item = {"key": f"{f['type']}:{f['id']}", "type": f["type"], "id": f["id"], "name": f.get("name") or "Untitled",
                "folder_id": f.get("folder_id"), "updated_at": f.get("updated_at"), "open_url": f.get("open_url")}
        up = uploads.get(str(f["id"])) if f["type"] == "upload" else None
        if up is not None:
            item.update(content="file", size=up.size, sha256=up.sha256, ext=up.ext, mine=str(up.user_id) == str(c.user_id))
        else:
            item["content"] = "link"
        out.append(item)
    return {"folders": [{"id": str(x.id), "parent_id": str(x.parent_id) if x.parent_id else None, "name": x.name}
                        for x in folders],
            "files": out}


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
