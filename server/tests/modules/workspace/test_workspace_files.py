"""The Drive's merged file list: each module's own list, called as the person."""

import pytest

from src.core.tool_registry import ToolCaller, ToolError
from src.modules.workspace import service
from src.modules.workspace.sources import SOURCES, normalize

USER = "11111111-1111-1111-1111-111111111111"


class _Entry:
    def __init__(self, route):
        self.route = route
        self.query_params = ("project_id", "organization_id", "kind", "limit")


BODIES = {
    ("office_files.list_files", "document"): {"items": [
        {"id": "d1", "title": "Plan", "folder_id": "f1", "is_owner": True, "updated_at": "2026-11-20T10:00:00"}]},
    ("office_files.list_files", "presentation"): {"items": []},
    ("charts.standalone_list_charts", None): {"charts": [
        {"id": "c1", "title": "Revenue", "chartType": "bar", "collectionId": "None", "userId": "someone-else",
         "updatedAt": "2026-11-01T00:00:00", "lastOpenedAt": "2026-11-20T12:00:00"}]},
    ("pipeline.list_pipelines", None): [{"id": "p1", "name": "Orders", "recipe_updated_at": "2026-10-01T00:00:00"}],
}


@pytest.fixture
def calls(monkeypatch):
    seen = []
    monkeypatch.setattr(service, "_entry", lambda app, route: _Entry(route))

    async def fake_invoke(caller, entry, args, app=None, timeout=None):
        seen.append((entry.route, dict(args)))
        key = (entry.route, args.get("kind"))
        if key not in BODIES:
            raise ToolError("No access: not on this plan")
        return {"status": 200, "data": BODIES[key]}

    monkeypatch.setattr(service, "invoke_route", fake_invoke)
    return seen


@pytest.mark.asyncio
async def test_merges_every_module_newest_first(calls):
    caller = ToolCaller(user_id=USER, organization_id="o1", project_id="p9")
    out = await service.list_files(object(), caller)
    assert [f["id"] for f in out["files"]] == ["c1", "d1", "p1"]  # opened today beats edited today
    doc = next(f for f in out["files"] if f["id"] == "d1")
    assert doc["open_url"] == "/docs/d1" and doc["folder_id"] == "f1" and doc["mine"] is True
    chart = next(f for f in out["files"] if f["id"] == "c1")
    assert chart["folder_id"] is None and chart["mine"] is False and chart["detail"] == "bar"
    # Modules the person can't use contribute nothing, and don't break the list.
    assert "alert" not in out["types"] and "chart" in out["types"]
    # Project-scoped lists get the project; pipelines (organization-wide) don't.
    assert ("pipeline.list_pipelines", {}) in calls
    assert any(r == "office_files.list_files" and a == {"kind": "document", "project_id": "p9"} for r, a in calls)


@pytest.mark.asyncio
async def test_filters(calls):
    caller = ToolCaller(user_id=USER, organization_id="o1")
    assert [f["id"] for f in (await service.list_files(object(), caller, folder_id="root"))["files"]] == ["c1", "p1"]
    assert [f["id"] for f in (await service.list_files(object(), caller, folder_id="f1"))["files"]] == ["d1"]
    assert [f["id"] for f in (await service.list_files(object(), caller, q="rev"))["files"]] == ["c1"]
    assert [f["id"] for f in (await service.list_files(object(), caller, mine=True))["files"]] == ["d1", "p1"]
    only = await service.list_files(object(), caller, category="office")
    assert {r for r, _ in calls[-4:]} <= {"office_files.list_files", "workbooks.list_workbooks", "recordings.list_recordings"}
    assert [f["type"] for f in only["files"]] == ["doc"]


def test_every_source_opens_somewhere_and_untitled_is_named():
    for s in SOURCES:
        f = normalize(s, {"id": 7}, USER)
        assert f["open_url"].startswith("/") and "7" in f["open_url"]
        assert f["name"] == "Untitled"
