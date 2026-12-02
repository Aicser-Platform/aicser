"""The Drive's file list: every module's own list, called as the person, merged."""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Dict, List, Optional

from src.core.route_catalog import api_routes, build_route_tool, tool
from src.core.route_invoker import invoke_route
from src.core.tool_registry import ToolCaller, ToolError, ToolTier
from src.modules.workspace.sources import Source, normalize, sources_for

logger = logging.getLogger(__name__)

SOURCE_TIMEOUT_SECONDS = 15.0
_POLICY = tool(ToolTier.READ, "List files for the Drive.")
_entries: Dict[str, Any] = {}


def _entry(app, route_id: str):
    """The route as an invocable entry (built once per process; None when this edition lacks it)."""
    key = f"{id(app)}:{route_id}"
    if key not in _entries:
        route = next((r for r in api_routes(app) if r.unique_id == route_id), None)
        _entries[key] = build_route_tool(route, _POLICY) if route is not None else None
    return _entries[key]


async def _from(app, caller: ToolCaller, source: Source) -> Dict[str, Any]:
    entry = _entry(app, source.route)
    if entry is None:
        return {"type": source.type, "files": [], "available": False}
    args: Dict[str, Any] = dict(source.args)
    if source.project_scoped and caller.project_id:
        args["project_id"] = caller.project_id
    if source.org_scoped and caller.organization_id:
        args["organization_id"] = caller.organization_id
    args = {k: v for k, v in args.items() if k in entry.query_params}
    try:
        result = await invoke_route(caller, entry, args, app=app, timeout=SOURCE_TIMEOUT_SECONDS)
    except ToolError as exc:
        # No access to that kind of file, or not on this plan: it isn't listed, nothing breaks.
        logger.debug("Drive: %s not listed (%s)", source.type, exc)
        return {"type": source.type, "files": [], "available": False}
    except Exception:
        logger.warning("Drive: listing %s failed", source.type, exc_info=True)
        return {"type": source.type, "files": [], "available": False}
    rows = source.items(result.get("data"))
    return {"type": source.type, "files": [normalize(source, r, caller.user_id) for r in rows], "available": True}


def _sort_key(f: Dict[str, Any]) -> str:
    return max(f.get("opened_at") or "", f.get("updated_at") or "")


async def list_files(app, caller: ToolCaller, *, types: Optional[List[str]] = None, category: Optional[str] = None,
                     folder_id: Optional[str] = None, q: Optional[str] = None, mine: bool = False,
                     limit: int = 200) -> Dict[str, Any]:
    """Files across every module, newest first. ``folder_id="root"`` = not in any folder."""
    picked = sources_for(types, category)
    parts = await asyncio.gather(*(_from(app, caller, s) for s in picked))
    files = [f for p in parts for f in p["files"]]
    covered = {i for f in files for i in f.pop("covers", [])}
    files = [f for f in files if f["id"] not in covered or f["type"] == "upload"]
    if folder_id == "root":
        files = [f for f in files if not f["folder_id"]]
    elif folder_id:
        files = [f for f in files if f["folder_id"] == folder_id]
    if q:
        words = q.lower().split()
        files = [f for f in files if all(w in f"{f['name']} {f.get('detail') or ''}".lower() for w in words)]
    if mine:
        files = [f for f in files if f["mine"] is not False]
    files.sort(key=_sort_key, reverse=True)
    counts: Dict[str, int] = {}
    for f in files:
        counts[f["type"]] = counts.get(f["type"], 0) + 1
    return {
        "files": files[:limit],
        "total": len(files),
        "counts": counts,
        "types": [p["type"] for p in parts if p["available"]],
    }
