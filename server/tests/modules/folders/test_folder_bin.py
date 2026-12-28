"""The folder bin: deleting a folder keeps what it was, restoring puts it back with what is still there. No database:
the session is faked and answers by statement."""
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from src.modules.folders import router as F
from src.modules.folders.models import AssetFolder, AssetFolderDeletion

ORG, USER = uuid.uuid4(), uuid.uuid4()


class _Result:
    def __init__(self, value=None, rows=(), rowcount=0):
        self.value, self.rows, self.rowcount = value, list(rows), rowcount

    def scalar(self):
        return self.value

    def scalars(self):
        return self

    def all(self):
        return self.rows

    def first(self):
        return self.rows[0] if self.rows else None

    def scalar_one_or_none(self):
        return self.value


class _Db:
    """Knows one table (workspace_files) with the given rows; records what was added, deleted and updated."""

    def __init__(self, filed=(), folders=None, deletion=None, children=()):
        self.filed, self.folders, self.deletion, self.children = list(filed), dict(folders or {}), deletion, list(children)
        self.added, self.deleted, self.updates = [], [], []

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        if "to_regclass" in sql:
            return _Result(value="workspace_files" if params["t"] == "workspace_files" else None)
        if sql.startswith("SELECT CAST(id AS TEXT) FROM workspace_files"):
            return _Result(rows=self.filed)
        if sql.startswith("UPDATE"):
            self.updates.append((sql, params))
            return _Result(rowcount=1)
        if "asset_folder_deletions" in sql:
            return _Result(value=self.deletion)
        if "asset_folders.parent_id =" in sql:
            return _Result(rows=self.children)
        return _Result(rows=[])  # name clashes and parents: none

    async def get(self, model, ident):
        return self.folders.get(ident) if model is AssetFolder else None

    def add(self, obj):
        self.added.append(obj)

    async def delete(self, obj):
        self.deleted.append(obj)

    async def flush(self):
        pass

    async def commit(self):
        pass

    async def refresh(self, obj):
        pass


def _caller():
    return SimpleNamespace(user_id=str(USER), organization_id=str(ORG), project_id=None)


@pytest.mark.asyncio
async def test_deleting_a_folder_keeps_its_place_contents_and_lifted_subfolders():
    folder = AssetFolder(id=uuid.uuid4(), name="Finance", parent_id=None, organization_id=ORG, user_id=USER, sort_order=2)
    child = uuid.uuid4()
    db = _Db(filed=["f-1", "f-2"], children=[child])
    with patch.object(F, "_caller", AsyncMock(return_value=_caller())), patch.object(F, "_load", AsyncMock(return_value=folder)):
        await F.delete_folder(str(folder.id), project_id=None, current_token={}, db=db)
    [kept] = [o for o in db.added if isinstance(o, AssetFolderDeletion)]
    assert kept.name == "Finance" and kept.folder_id == folder.id and kept.deleted_by == USER
    assert kept.snapshot["assets"] == [["workspace_file", "f-1"], ["workspace_file", "f-2"]]
    assert kept.snapshot["children"] == [str(child)] and kept.snapshot["sort_order"] == 2
    assert db.deleted == [folder]


@pytest.mark.asyncio
async def test_restoring_puts_the_folder_back_and_refiles_only_what_is_still_unfiled():
    folder_id, child_id = uuid.uuid4(), uuid.uuid4()
    lifted = AssetFolder(id=child_id, name="Q1", parent_id=None)
    d = AssetFolderDeletion(id=uuid.uuid4(), folder_id=folder_id, name="Finance", organization_id=ORG, user_id=USER,
                            snapshot={"parent_id": None, "sort_order": 0, "assets": [["workspace_file", "f-1"], ["gone_kind", "x"]],
                                      "children": [str(child_id)]})
    db = _Db(deletion=d, folders={child_id: lifted})
    with patch.object(F, "_caller", AsyncMock(return_value=_caller())):
        out = await F.restore_folder(str(d.id), project_id=None, current_token={}, db=db)
    [back] = [o for o in db.added if isinstance(o, AssetFolder)]
    assert back.id == folder_id and back.name == "Finance" and out["refiled"] == 1
    [(sql, params)] = db.updates
    assert "AND folder_id IS NULL" in sql and "updated_at = now()" in sql and params["id"] == "f-1"
    assert lifted.parent_id == folder_id and db.deleted == [d]


@pytest.mark.asyncio
async def test_a_folder_already_back_is_not_restored_twice():
    folder_id = uuid.uuid4()
    d = AssetFolderDeletion(id=uuid.uuid4(), folder_id=folder_id, name="Finance", snapshot={})
    db = _Db(deletion=d, folders={folder_id: AssetFolder(id=folder_id, name="Finance")})
    with patch.object(F, "_caller", AsyncMock(return_value=_caller())), pytest.raises(F.HTTPException) as e:
        await F.restore_folder(str(d.id), project_id=None, current_token={}, db=db)
    assert e.value.status_code == 409
