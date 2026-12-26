"""Aicser Desktop's Drive for a whole organization: the places to show (roots), the Drive policy, and a sync
listing that pages, filters by what changed and says what the person may change. No database: sessions are faked."""
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from src.modules.workspace import router as W


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return self

    def all(self):
        return self._rows


class _Session:
    """Answers each ``execute`` with the next list of rows."""

    def __init__(self, *answers):
        self.answers = list(answers)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, _stmt):
        return _Rows(self.answers.pop(0) if self.answers else [])


def _request(org_header=None):
    return SimpleNamespace(app=None, headers={"x-organization-id": org_header} if org_header else {})


def _caller(org=None, project=None):
    return lambda token, project_id: SimpleNamespace(user_id="u1", organization_id=org, project_id=project_id or project)


LISTED = {"files": [
    {"type": "doc", "id": "d1", "name": "Plan", "folder_id": "f1", "updated_at": "2026-12-20T10:00:00+00:00", "mine": True},
    {"type": "doc", "id": "d2", "name": "Theirs", "folder_id": "f9", "updated_at": "2026-12-25T10:00:00+00:00", "mine": False},
    {"type": "sheet", "id": "s1", "name": "Budget", "folder_id": None, "updated_at": "2026-12-26T09:00:00Z", "mine": True},
]}


async def _sync(**kw):
    args = {"project_id": None, "root": None, "since": None, "cursor": None, "limit": 1000, "current_token": {}}
    args.update(kw)
    return await W.sync_tree(_request(), **args)


@pytest.mark.asyncio
async def test_sync_pages_without_a_cut_off_and_lists_folders_once():
    folder = SimpleNamespace(id="f1", parent_id=None, name="Finance")
    with patch.object(W.service, "list_files", AsyncMock(return_value=LISTED)) as listing, \
         patch.object(W, "caller_from_token", _caller()), \
         patch("src.db.session.async_session", lambda: _Session([folder])):
        first = await _sync(limit=2)
    assert listing.await_args.kwargs["limit"] > 1000  # no silent 1,000-item cut-off any more
    assert [f["id"] for f in first["files"]] == ["d1", "d2"] and first["next_cursor"] == "2" and first["total"] == 3
    assert first["folders"] == [{"id": "f1", "parent_id": None, "name": "Finance"}] and first["listed_at"]
    with patch.object(W.service, "list_files", AsyncMock(return_value=LISTED)), \
         patch.object(W, "caller_from_token", _caller()), \
         patch("src.db.session.async_session", lambda: _Session()):
        rest = await _sync(limit=2, cursor="2")
    assert [f["id"] for f in rest["files"]] == ["s1"] and rest["next_cursor"] is None and rest["folders"] == []


@pytest.mark.asyncio
async def test_sync_since_mine_and_shared():
    with patch.object(W.service, "list_files", AsyncMock(return_value=LISTED)), \
         patch.object(W, "caller_from_token", _caller()), \
         patch("src.db.session.async_session", lambda: _Session([], [])):
        changed = await _sync(since="2026-12-24T00:00:00+00:00")
        mine = await _sync(root="me")
        shared = await _sync(root="shared")
    assert [f["id"] for f in changed["files"]] == ["d2", "s1"]
    assert [f["id"] for f in mine["files"]] == ["d1", "s1"] and all(f["can_edit"] for f in mine["files"])
    # Shared with me: flat (the folders are the owner's) and read-only here.
    assert [(f["id"], f["folder_id"], f["can_edit"]) for f in shared["files"]] == [("d2", None, False)]
    assert shared["can_edit"] is False and shared["folders"] == []


@pytest.mark.asyncio
async def test_sync_in_a_project_follows_the_save_permission():
    with patch.object(W.service, "list_files", AsyncMock(return_value=LISTED)), \
         patch.object(W, "caller_from_token", _caller(org="o1")), \
         patch("src.core.tool_access.has_permission", AsyncMock(return_value=False)) as perm, \
         patch("src.db.session.async_session", lambda: _Session([], [])):
        out = await _sync(project_id="p1")
    assert perm.await_args.args[1] == "query:save"
    assert out["can_edit"] is False and not any(f["can_edit"] for f in out["files"])


@pytest.mark.asyncio
async def test_roots_on_a_community_server_are_mine_and_shared():
    with patch.object(W, "caller_from_token", _caller()), \
         patch("src.core.edition.is_ee_enabled", return_value=False):
        out = await W.sync_roots(_request(), current_token={})
    assert [r["id"] for r in out["roots"]] == ["me", "shared"] and out["policy"] == {"drive_sync": "on"}


@pytest.mark.asyncio
async def test_roots_list_each_project_with_edit_rights_and_the_policy():
    projects = [SimpleNamespace(id="p1", name="Insurance"), SimpleNamespace(id="p2", name="")]
    service = SimpleNamespace(list_organization_projects=AsyncMock(return_value=(projects, 2)))
    with patch.object(W, "caller_from_token", _caller(org="o1")), \
         patch("src.core.edition.is_ee_enabled", return_value=True), \
         patch("src.modules.project.service.ProjectService", service), \
         patch("src.core.tool_access.has_permission", AsyncMock(side_effect=[True, False])), \
         patch.object(W, "drive_policy", AsyncMock(return_value={"drive_sync": "managed"})):
        out = await W.sync_roots(_request(), current_token={})
    assert [(r["id"], r["name"], r["can_edit"]) for r in out["roots"][2:]] == [
        ("project:p1", "Insurance", True), ("project:p2", "Untitled project", False)]
    assert service.list_organization_projects.await_args.kwargs["user_id"] == "u1"
    assert out["policy"] == {"drive_sync": "managed"}


@pytest.mark.asyncio
async def test_drive_policy_reads_the_device_rules_and_defaults_to_on():
    assert await W.drive_policy(None) == {"drive_sync": "on"}
    with patch("src.modules.agent.policy.get_policy", AsyncMock(return_value={"device": {"drive_sync": "off"}}), create=True):
        assert await W.drive_policy("o1") == {"drive_sync": "off"}
    with patch("src.modules.agent.policy.get_policy", AsyncMock(return_value={"device": {"drive_sync": "weird"}}), create=True):
        assert await W.drive_policy("o1") == {"drive_sync": "on"}


@pytest.mark.asyncio
async def test_the_organization_header_counts_only_when_the_token_has_none():
    resolve = AsyncMock(side_effect=lambda c, db, requested: SimpleNamespace(**{**vars(c), "organization_id": requested}))
    with patch.object(W, "caller_from_token", _caller()), \
         patch("src.modules.data.services.governed_sql.resolve_organization", resolve), \
         patch("src.db.session.async_session", lambda: _Session()):
        c = await W._sync_caller(_request("o7"), {}, None)
    assert c.organization_id == "o7" and resolve.await_args.args[2] == "o7"
    with patch.object(W, "caller_from_token", _caller(org="o1")):
        assert (await W._sync_caller(_request("o7"), {}, None)).organization_id == "o1"
    with patch.object(W, "caller_from_token", _caller()):
        assert (await W._sync_caller(MagicMock(headers={}), {}, None)).organization_id is None


@pytest.mark.asyncio
async def test_sync_since_lists_removals_and_keeps_others_sensitive_uploads_off_the_computer():
    from src.modules.files.pipeline import SENSITIVE_TYPES

    payslip = sorted(SENSITIVE_TYPES)[0]
    listed = {"files": [
        {"type": "upload", "id": "11111111-1111-1111-1111-111111111111", "name": "a.pdf", "updated_at": "2026-12-26T09:00:00Z", "mine": True},
        {"type": "upload", "id": "22222222-2222-2222-2222-222222222222", "name": "pay.pdf", "updated_at": "2026-12-26T09:00:00Z", "mine": True},
    ]}
    mine = SimpleNamespace(id="11111111-1111-1111-1111-111111111111", user_id="u1", doc_type=None, size=3, sha256="aa", ext="pdf")
    theirs = SimpleNamespace(id="22222222-2222-2222-2222-222222222222", user_id="u2", doc_type=payslip, size=4, sha256="bb", ext="pdf")
    with patch.object(W.service, "list_files", AsyncMock(return_value=listed)), \
         patch.object(W, "caller_from_token", _caller()), \
         patch("src.core.tool_access.has_permission", AsyncMock(return_value=False)) as perm, \
         patch("src.db.session.async_session", lambda: _Session([], [mine, theirs], ["gone-1"])):
        out = await _sync(since="2026-12-25T00:00:00Z")
    assert perm.await_args.args[1] == "data:edit"
    by_id = {f["id"]: f for f in out["files"]}
    assert by_id[mine.id]["content"] == "file" and by_id[mine.id]["can_download"] is True
    assert by_id[theirs.id]["content"] == "link" and by_id[theirs.id]["can_download"] is False
    assert "sha256" not in by_id[theirs.id]
    assert out["removed"] == ["upload:gone-1"] and out["removals"] is True
    assert sorted(out["present"]) == sorted(f"upload:{u.id}" for u in (mine, theirs))
    with patch.object(W.service, "list_files", AsyncMock(return_value={"files": []})), \
         patch.object(W, "caller_from_token", _caller()), \
         patch("src.db.session.async_session", lambda: _Session([], ["never-asked"])):
        full = await _sync()
        assert full["removed"] == [] and full["present"] is None  # no since: a full listing, nothing to remove
