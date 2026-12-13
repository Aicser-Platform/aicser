"""Drive files in knowledge libraries: Google Docs/Sheets/Slides are brought in (as the Office file they export to), a
changed file replaces its earlier document, a file deleted from the drive leaves the library, and a long file read by
the agent is parsed once and comes with a map of its pages. No database: the knowledge side is stubbed."""

import types

import httpx
import pytest

from src.modules.drives import agent_tools as T
from src.modules.drives import providers as P
from src.modules.drives import service as S


def _google(monkeypatch, files):
    real = httpx.AsyncClient
    calls = []

    def handler(request):
        calls.append(request)
        if request.url.path.endswith("/export"):
            return httpx.Response(200, content=b"exported-docx")
        return httpx.Response(200, json={"files": files})

    monkeypatch.setattr(P.httpx, "AsyncClient", lambda *a, **kw: real(*a, transport=httpx.MockTransport(handler), **kw))
    return P.GoogleDrive("t"), calls


async def test_google_docs_are_synced_as_their_office_export(monkeypatch):
    drive, calls = _google(monkeypatch, [
        {"id": "d1", "name": "Policy", "mimeType": "application/vnd.google-apps.document", "version": "7",
         "modifiedTime": "2026-12-01T00:00:00Z"},
        {"id": "s1", "name": "Budget.xlsx", "mimeType": "application/vnd.google-apps.spreadsheet", "version": "3"},
        {"id": "f1", "name": "Survey", "mimeType": "application/vnd.google-apps.form", "version": "1"},
        {"id": "p1", "name": "scan.pdf", "mimeType": "application/pdf", "md5Checksum": "abc", "size": "10"},
    ])
    found, cursor = await drive.changes({"id": "root"}, None)
    by_id = {f.id: f for f in found}
    assert set(by_id) == {"d1", "s1", "p1"}  # the form has nothing to read
    assert by_id["d1"].name == "Policy.docx" and by_id["s1"].name == "Budget.xlsx"  # no double extension
    assert cursor == "2026-12-01T00:00:00Z"
    assert await drive.download({}, by_id["d1"]) == b"exported-docx"  # exported, not downloaded as bytes
    assert calls[-1].url.path.endswith("/files/d1/export")


def _link(target="knowledge"):
    return types.SimpleNamespace(source={"target": target, "library_id": "lib"}, folder={"id": "root"},
                                 organization_id=None)


async def test_a_changed_file_replaces_its_earlier_document(monkeypatch):
    deleted, uploads = [], []

    async def upload(**kw):
        uploads.append(kw["file"].filename)
        return {"document_id": "new-doc"}

    async def same(doc_id, data):
        return data == b"same"

    async def delete(owner, doc_id):
        deleted.append(doc_id)
        return True

    class Person:
        async def __aenter__(self):
            return "token"

        async def __aexit__(self, *a):
            return False

    class Db(Person):
        pass

    import src.modules.knowledge.router as KR

    monkeypatch.setattr(KR, "upload_knowledge_document", lambda **kw: upload(**kw))
    monkeypatch.setattr(S, "_same_content", same)
    monkeypatch.setattr(S, "_delete_document", delete)
    monkeypatch.setattr(S, "as_person", lambda owner, purpose: Person())
    monkeypatch.setattr(S, "async_session", lambda: Db())

    earlier = {"document_id": "old-doc"}
    assert await S.ingest(_link(), object(), "Policy.docx", b"same", earlier) == earlier  # same bytes: nothing redone
    assert uploads == [] and deleted == []
    assert await S.ingest(_link(), object(), "Policy.docx", b"edited", earlier) == {"document_id": "new-doc"}
    assert uploads == ["Policy.docx"] and deleted == ["old-doc"]  # the earlier version leaves search


async def test_files_deleted_from_the_drive_leave_the_library(monkeypatch):
    deleted = []

    async def delete(owner, doc_id):
        deleted.append(doc_id)
        return doc_id != "stuck"

    class Drive:
        async def changes(self, folder, cursor):
            assert cursor is None  # a full listing, not changes since the cursor
            return [P.RemoteFile(id="keep", name="a.pdf", size=1, modified="", version="1")], "c"

    monkeypatch.setattr(S, "_delete_document", delete)
    state = {"keep": {"name": "a.pdf", "result": {"document_id": "d-keep"}},
             "gone": {"name": "b.pdf", "result": {"document_id": "d-gone"}},
             "stuck": {"name": "c.pdf", "result": {"document_id": "stuck"}},
             "upload:x.pdf": {"name": "x.pdf", "result": {"document_id": "d-upload"}}}
    removed = await S._drop_deleted(_link(), object(), Drive(), state)
    assert removed == ["b.pdf"] and deleted == ["d-gone", "stuck"]
    assert set(state) == {"keep", "stuck", "upload:x.pdf", "check:full_at"}  # stuck is retried next time
    assert await S._drop_deleted(_link(), object(), Drive(), state) == []  # not again within the day
    assert await S._drop_deleted(_link("dataset"), object(), Drive(), {"gone": {}}) == []


async def test_a_long_drive_file_is_parsed_once_and_mapped(monkeypatch):
    pages = "\n\n".join(f"[page {n}]\n" + "word " * 2000 for n in range(1, 8))
    downloads = []

    class Client:
        EXPORTS = {}

        async def stat(self, file_id, where):
            return types.SimpleNamespace(id=file_id, name="report.txt", folder=False, size=len(pages), where={},
                                         version="v1", modified="", mime="", url="")

        async def download(self, where, f):
            downloads.append(f.id)
            return pages.encode()

    async def client(caller, drive_id):
        return {"id": drive_id, "name": "Drive"}, Client()

    async def audit(*a, **kw):
        return None

    T._TEXT_CACHE.clear()
    monkeypatch.setattr(T, "_client", client)
    monkeypatch.setattr(S, "_audit", audit)
    caller = types.SimpleNamespace(user_id="u1", organization_id=None)
    first = await T.read_drive_file(caller, {"drive_id": "g", "file_id": "f"})
    assert [s["title"] for s in first["sections"]][:3] == ["page 1", "page 2", "page 3"]
    jump = next(s["start"] for s in first["sections"] if s["title"] == "page 5")
    later = await T.read_drive_file(caller, {"drive_id": "g", "file_id": "f", "start": jump})
    assert later["text"].startswith("[page 5]")
    assert downloads == ["f"]  # the second part came from the parsed text, not a new download
    other = types.SimpleNamespace(user_id="u2", organization_id=None)
    await T.read_drive_file(other, {"drive_id": "g", "file_id": "f"})
    assert downloads == ["f", "f"]  # another person reads it afresh
