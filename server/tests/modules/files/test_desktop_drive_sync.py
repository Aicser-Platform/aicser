"""Aicser Desktop's Drive folder: a new version keeps the file, and never overwrites someone else's newer one."""
import io
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException, UploadFile

from src.modules.files import router as R


def _file(sha="old"):
    return SimpleNamespace(id="f1", name="Budget.xlsx", ext="xlsx", mime="application/vnd.ms-excel", size=3, sha256=sha,
                           kind="data", kind_chosen_by=None, doc_type=None, status="ready", detail={}, links={},
                           template_id=None, error=None, folder_id=None, project_id=None, user_id="u1",
                           created_at=None, updated_at=None, storage_key="k1")


def _upload(body: bytes) -> UploadFile:
    return UploadFile(file=io.BytesIO(body), filename="Budget.xlsx")


@pytest.mark.asyncio
async def test_new_version_same_file_then_refused_when_someone_saved_meanwhile():
    f = _file()
    caller = SimpleNamespace(user_id="u1", organization_id=None, project_id=None)
    store = MagicMock()
    store.return_value.store_file = AsyncMock(return_value="k2")
    db = AsyncMock()
    with patch.object(R, "_caller", AsyncMock(return_value=caller)), patch.object(R, "_load_file", AsyncMock(return_value=f)), \
         patch("src.modules.data.services.upload_datasource_storage_service.UploadDatasourceStorageService", store), \
         patch("src.shared.jobs.client.enqueue_job", AsyncMock()) as job:
        out = await R.replace_content("f1", _upload(b"new bytes"), if_match="old", current_token={}, db=db)
        assert out["id"] == "f1" and out["sha256"] == f.sha256 != "old" and f.storage_key == "k2" and f.status == "queued"
        job.assert_awaited_once()
        with pytest.raises(HTTPException) as err:  # the desktop started from an older version
            await R.replace_content("f1", _upload(b"mine"), if_match="old", current_token={}, db=db)
        assert err.value.status_code == 412
        same = await R.replace_content("f1", _upload(b"new bytes"), if_match=f.sha256, current_token={}, db=db)
        assert same["sha256"] == f.sha256 and job.await_count == 1  # saved without a change: nothing re-read


@pytest.mark.asyncio
async def test_sync_tree_gives_folders_real_files_and_links(monkeypatch):
    import sys
    import uuid

    import sqlalchemy as sa
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.registry  # noqa: F401
    import src.db.session as session
    from src.modules.workspace import router as W

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    original = session.async_session
    for mod in list(sys.modules.values()):
        if getattr(mod, "async_session", None) is original:
            monkeypatch.setattr(mod, "async_session", maker)
    user, folder, up = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    async with engine.begin() as c:
        await c.execute(sa.text("INSERT INTO asset_folders (id, name, user_id) VALUES (:f, 'Finance', :u)"), {"f": folder, "u": user})
        await c.execute(sa.text(
            "INSERT INTO workspace_files (id, name, ext, mime, size, sha256, storage_key, user_id, folder_id, status) "
            "VALUES (:i, 'Budget.xlsx', 'xlsx', 'application/x', 3, :s, 'k', :u, :f, 'ready')"),
            {"i": up, "s": "a" * 64, "u": user, "f": folder})
    listed = {"files": [
        {"type": "upload", "id": up, "name": "Budget.xlsx", "folder_id": folder, "updated_at": None, "open_url": f"/drive?file={up}"},
        {"type": "doc", "id": "d1", "name": "Plan", "folder_id": None, "updated_at": None, "open_url": "/docs/d1"},
    ]}
    try:
        with patch.object(W.service, "list_files", AsyncMock(return_value=listed)), \
             patch.object(W, "caller_from_token", lambda t, p: SimpleNamespace(user_id=user, organization_id=None, project_id=None)):
            out = await W.sync_tree(MagicMock(), project_id=None, root=None, since=None, cursor=None, limit=1000,
                                    current_token={})
        assert out["folders"] == [{"id": folder, "parent_id": None, "name": "Finance"}]
        f = {x["key"]: x for x in out["files"]}
        assert f[f"upload:{up}"]["content"] == "file" and f[f"upload:{up}"]["sha256"] == "a" * 64 and f[f"upload:{up}"]["size"] == 3
        assert f["doc:d1"]["content"] == "link" and f["doc:d1"]["open_url"] == "/docs/d1"
    finally:
        async with engine.begin() as c:
            await c.execute(sa.text("DELETE FROM workspace_files WHERE id = :i"), {"i": up})
            await c.execute(sa.text("DELETE FROM asset_folders WHERE id = :f"), {"f": folder})
        await engine.dispose()
