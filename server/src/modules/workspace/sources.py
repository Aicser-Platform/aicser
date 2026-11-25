"""Every kind of file a person keeps in Aicser, and where each one's own list comes from.

The Drive lists files by calling each module's own list route as the person (route_invoker), so
what shows here is exactly what that person may open on the module's own page: sharing, roles and
project rules are the modules', never re-implemented. A module this edition doesn't serve, or one
the person can't use, simply contributes nothing.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Iterable, List, Optional

Item = Dict[str, Any]


def _list(key: Optional[str]) -> Callable[[Any], List[Item]]:
    def pick(body: Any) -> List[Item]:
        rows = body if key is None else (body or {}).get(key) if isinstance(body, dict) else None
        return [r for r in rows or [] if isinstance(r, dict) and r.get("id") is not None]
    return pick


def _text(*values: Any) -> Optional[str]:
    for v in values:
        if v not in (None, "", "None"):
            return str(v)
    return None


@dataclass(frozen=True)
class Export:
    """How one file of this kind is exported: the module's own route, as the person (None = the list row)."""
    route: str
    param: str
    ext: str
    raw: bool = False  # the route returns a file (bytes), not JSON


@dataclass(frozen=True)
class Source:
    type: str  # what the Drive calls it
    category: str  # office · analyze · data · automate · predict
    route: str  # operation id of the module's own list route
    open_url: str  # where it opens; {id} is replaced
    items: Callable[[Any], List[Item]]
    args: Dict[str, Any] = field(default_factory=dict)
    project_scoped: bool = True
    org_scoped: bool = False  # the route also takes organization_id
    folder_type: Optional[str] = None  # asset_type for PUT /api/folders/file (None = can't be filed)
    name_keys: tuple = ("title", "name")
    folder_keys: tuple = ("folder_id",)
    updated_keys: tuple = ("updated_at", "updatedAt", "created_at", "createdAt")
    opened_keys: tuple = ("lastOpenedAt",)
    detail: Optional[Callable[[Item], Optional[str]]] = None
    # ids of other Drive items this row already stands for (an upload's knowledge document)
    covers: Optional[Callable[[Item], List[str]]] = None
    export: Optional[Export] = None


def _upload_detail(r: Item) -> Optional[str]:
    kind = {"data": "Dataset", "document": "Searchable", "form": "Form"}.get(r.get("kind") or "")
    status = {"queued": "Waiting", "processing": "Reading…", "needs_review": "Needs review", "failed": "Failed"}.get(
        r.get("status") or "")
    ext = str(r.get("ext") or "").upper() or None
    return " · ".join(x for x in (ext, kind, status) if x) or None


def _clock(ms: Any) -> Optional[str]:
    s = int(ms or 0) // 1000
    return f"{s // 60}:{s % 60:02d}" if s else None


SOURCES: List[Source] = [
    Source("upload", "uploads", "files.list_files", "/drive?file={id}", _list("items"), folder_type="workspace_file",
           export=Export("files.download_file", "file_id", "", raw=True),
           detail=_upload_detail,
           covers=lambda r: [str(v) for v in [(r.get("links") or {}).get("knowledge_document_id")] if v]),
    Source("knowledge", "uploads", "knowledge.list_knowledge_documents", "/knowledge?document={id}", _list(None),
           export=Export("knowledge.download_knowledge_document", "doc_id", "", raw=True),
           project_scoped=False, name_keys=("filename",), folder_keys=(),
           detail=lambda r: _text((r.get("file_type") or "").upper() or None)),
    Source("doc", "office", "office_files.list_files", "/docs/{id}", _list("items"), {"kind": "document"},
           folder_type="office_file", export=Export("office_files.get_file", "file_id", "json")),
    Source("slides", "office", "office_files.list_files", "/slides/{id}", _list("items"), {"kind": "presentation"},
           folder_type="office_file", export=Export("office_files.get_file", "file_id", "json")),
    Source("sheet", "office", "workbooks.list_workbooks", "/sheets/{id}", _list("items"), folder_type="sheet",
           export=Export("workbooks.export_xlsx", "workbook_id", "xlsx", raw=True)),
    Source("recording", "office", "recordings.list_recordings", "/recordings/{id}", _list("items"), folder_type="recording",
           export=Export("recordings.download_recording", "recording_id", "", raw=True),
           detail=lambda r: _text(_clock(r.get("duration_ms")))),
    Source("notebook", "analyze", "notebooks.list_notebooks", "/notebooks/{id}", _list("items"), folder_type="notebook",
           export=Export("notebooks.export_notebook", "notebook_id", "ipynb")),
    Source("query", "analyze", "queries.list_saved_queries", "/query-editor?queryId={id}", _list("items"),
           org_scoped=True, folder_type="saved_query", folder_keys=("collectionId", "folder_id")),
    Source("chart", "analyze", "charts.standalone_list_charts", "/chart-designer?chart={id}", _list("charts"),
           {"limit": 200}, folder_type="chart", folder_keys=("collectionId",),
           detail=lambda r: _text(r.get("chartType"))),
    Source("dashboard", "analyze", "dashboards.list_dashboards", "/dashboards?id={id}", _list("dashboards"),
           {"limit": 200}, folder_type="dashboard", folder_keys=("collectionId",),
           export=Export("dashboards.get_dashboard", "dashboard_id", "json")),
    Source("app", "data", "apps.list_apps", "/apps?app={id}", _list("apps"), folder_type="app",
           updated_keys=("updated_at", "created_at"), export=Export("apps.export_app", "app_id", "zip", raw=True)),
    Source("recipe", "data", "prep.list_recipes", "/prepare/{id}", _list("recipes"), folder_type="recipe"),
    Source("pipeline", "data", "pipeline.list_pipelines", "/pipelines/{id}", _list(None), project_scoped=False,
           updated_keys=("recipe_updated_at", "next_run_at")),
    Source("alert", "automate", "alerts.list_rules", "/alerts?rule={id}", _list("rules"), folder_type="alert",
           detail=lambda r: _text(r.get("severity"))),
    Source("model", "predict", "mlops.list_models", "/models/{id}", _list("items"), folder_type="model",
           detail=lambda r: _text(r.get("task"))),
    Source("decision", "predict", "ai.decisions.list_definitions", "/ai-decisions/{id}", _list("definitions"),
           folder_type="decision"),
]

TYPES = tuple(dict.fromkeys(s.type for s in SOURCES))
CATEGORIES = tuple(dict.fromkeys(s.category for s in SOURCES))


def sources_for(types: Optional[Iterable[str]] = None, category: Optional[str] = None) -> List[Source]:
    wanted = set(types or ())
    return [s for s in SOURCES if (not wanted or s.type in wanted) and (not category or s.category == category)]


def _first(row: Item, keys: Iterable[str]) -> Optional[str]:
    return _text(*(row.get(k) for k in keys))


def normalize(source: Source, row: Item, user_id: Optional[str]) -> Item:
    """One row of a module's list as a Drive file."""
    rid = str(row["id"])
    owner = _text(row.get("user_id"), row.get("userId"), row.get("created_by"), row.get("owner_id"))
    if isinstance(row.get("is_owner"), bool):
        mine: Optional[bool] = row["is_owner"]
    elif owner and user_id:
        mine = owner == str(user_id)
    else:
        mine = None
    return {
        "type": source.type,
        "category": source.category,
        "id": rid,
        "name": _first(row, source.name_keys) or "Untitled",
        "folder_id": _first(row, source.folder_keys),
        "updated_at": _first(row, source.updated_keys),
        "opened_at": _first(row, source.opened_keys),
        "mine": mine,
        "role": _text(row.get("role")),
        "detail": source.detail(row) if source.detail else None,
        "open_url": source.open_url.replace("{id}", rid),
        "folder_type": source.folder_type,
        "covers": source.covers(row) if source.covers else [],
    }
