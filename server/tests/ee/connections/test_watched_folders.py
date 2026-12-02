"""Folders on a person's computer, mirrored read-only by the desktop app (Obsidian vaults, notes folders)."""

import types
import uuid

import pytest
import src.db.registry  # noqa: F401

from src.modules.connections import folders as F


def test_links_and_tags_come_from_the_note_not_its_code_blocks():
    text = "See [[Pricing 2026]] and [[Customers#Big|our customers]].\n#finance #q3/plan\n```\n[[Not a link]] #nottag\n```"
    assert F.note_links(text) == {"links": ["Customers", "Pricing 2026"], "tags": ["finance", "q3/plan"]}


def test_only_safe_relative_note_paths():
    assert F.safe_path("Projects\\Q3/plan.md") == "Projects/Q3/plan.md"
    for bad in ("../etc/passwd.md", "a//b.md", "", "notes/image.png"):
        with pytest.raises(F.FolderError):
            F.safe_path(bad)


@pytest.fixture
async def tables():
    from src.db import session as db_session
    from src.modules.connections.models import WatchedFolder

    from sqlalchemy import text

    async with db_session.async_engine.begin() as conn:
        await conn.run_sync(lambda c: WatchedFolder.__table__.create(c, checkfirst=True))
        # as migration 2026_12_05 does, for a test database copied before it
        await conn.execute(text("ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS source_acl jsonb"))
    yield
    await db_session.async_engine.dispose()


@pytest.mark.asyncio
async def test_a_folder_mirrors_changes_and_deletions_and_only_its_owner_sees_the_notes(monkeypatch, tables):
    from src.modules.agent import devices as D
    from src.modules.agent import policy as P
    from src.modules.knowledge import router as K

    user, org, device = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())

    async def get_device(_):
        return types.SimpleNamespace(user_id=user, status="active")

    async def get_policy(_):
        return {"device": {"enabled": True}}

    async def create_kb(name, uid, desc="", **kw):
        return "lib-1"

    uploads, deletes = [], []

    async def upload(*, file, data_source_id, session, current_token):
        uploads.append((data_source_id, file.filename))
        return {"document_id": str(uuid.uuid4())}

    async def delete(*, doc_id, session, current_token):
        deletes.append(doc_id)

    async def owner_acl(_):
        return {"owner_email": "ana@shop.com", "emails": [], "groups": [], "domains": [], "anyone": False}

    monkeypatch.setattr(D, "get_device", get_device)
    monkeypatch.setattr(P, "get_policy", get_policy)
    monkeypatch.setattr(K, "_create_kb_data_source", create_kb)
    monkeypatch.setattr(K, "upload_knowledge_document", upload)
    monkeypatch.setattr(K, "delete_knowledge_document", delete)
    monkeypatch.setattr(F, "_owner_acl", owner_acl)

    folder = await F.register(user_id=user, organization_id=org, device_id=device, folder_key="vault-abc123",
                              name="My vault", kind="obsidian", token={})
    assert folder["kind"] == "obsidian" and folder["library_id"] == "lib-1"
    again = await F.register(user_id=user, organization_id=org, device_id=device, folder_key="vault-abc123",
                             name="My vault", kind="obsidian", token={})
    assert again["id"] == folder["id"]  # registering twice is the same folder

    first = await F.put_file(folder["id"], user, "Ideas/plan.md", b"# Plan [[Pricing]]", {})
    assert (await F.put_file(folder["id"], user, "Ideas/plan.md", b"# Plan [[Pricing]]", {}))["unchanged"]
    await F.put_file(folder["id"], user, "Ideas/plan.md", b"# Plan v2", {})
    assert deletes == [first["document_id"]]  # the old version goes when a note changes
    manifest = await F.manifest(folder["id"], user)
    assert list(manifest) == ["Ideas/plan.md"] and len(uploads) == 2
    assert await F.remove_file(folder["id"], user, "Ideas/plan.md", {})
    assert await F.manifest(folder["id"], user) == {}
    with pytest.raises(F.FolderError):
        await F.manifest(folder["id"], str(uuid.uuid4()))  # someone else's folder doesn't exist for them

    async def other_device(_):
        return types.SimpleNamespace(user_id=str(uuid.uuid4()), status="active")

    monkeypatch.setattr(D, "get_device", other_device)
    with pytest.raises(F.FolderError):
        await F.register(user_id=user, organization_id=org, device_id=device, folder_key="other-12345",
                         name="x", kind="folder", token={})
