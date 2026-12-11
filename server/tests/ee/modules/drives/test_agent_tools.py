"""The Agent's drive tools: what each provider is asked, whose drives are searched, and files read as text."""

import json

import httpx
import pytest

from src.core.tool_registry import ToolCaller, ToolError
from src.modules.drives import agent_tools as T
from src.modules.drives import providers as P

REAL = httpx.AsyncClient
ME, OTHER = "u-me", "u-other"
CALLER = ToolCaller(user_id=ME, organization_id="org")


def _serve(monkeypatch, handler):
    seen = []

    def wrapped(request):
        seen.append(request)
        return handler(request)

    real = REAL
    monkeypatch.setattr(P.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(wrapped)))
    return seen


async def test_onedrive_searches_sharepoint_and_falls_back(monkeypatch):
    item = {"id": "01AB", "name": "Plan.docx", "parentReference": {"driveId": "b!x"}, "webUrl": "https://x"}
    seen = _serve(monkeypatch, lambda r: httpx.Response(200, json={"value": [{"hitsContainers": [
        {"hits": [{"resource": item, "summary": "the <c0>plan</c0>"}]}]}]}))
    found = await P.OneDrive("t").search("bob's plan", 5)
    assert found[0].where == {"drive_id": "b!x"} and found[0].snippet == "the plan"
    assert seen[0].url.path.endswith("/search/query")

    seen = _serve(monkeypatch, lambda r: httpx.Response(400, json={}) if r.method == "POST" else httpx.Response(200, json={"value": [item]}))
    assert [f.name for f in await P.OneDrive("t").search("plan')/x", 5)] == ["Plan.docx"]
    assert "/me/drive/root/search(" in str(seen[1].url)


async def test_google_search_quotes_and_exports(monkeypatch):
    doc = {"id": "g1", "name": "Notes", "mimeType": "application/vnd.google-apps.document"}
    seen = _serve(monkeypatch, lambda r: httpx.Response(200, json={"files": [doc]}) if "/export" not in r.url.path else httpx.Response(200, content=b"docx"))
    g = P.GoogleDrive("t")
    found = await g.search("it's", 5)
    assert "it\\'s" in dict(seen[0].url.params)["q"]
    assert await g.download({}, found[0]) == b"docx"
    assert "wordprocessingml" in dict(seen[1].url.params)["mimeType"]


async def test_dropbox_search(monkeypatch):
    seen = _serve(monkeypatch, lambda r: httpx.Response(200, json={"matches": [{"metadata": {"metadata": {
        ".tag": "file", "id": "id:1", "name": "a.txt", "path_display": "/a.txt"}}}]}))
    assert (await P.Dropbox("t").search("a", 3))[0].id == "id:1"
    assert json.loads(seen[0].content)["query"] == "a"


async def test_ids_cannot_reach_another_address():
    for bad in ("../me", "a/b", "a?x", ""):
        with pytest.raises(P.DriveError):
            await P.OneDrive("t").stat(bad, {})
        with pytest.raises(P.DriveError):
            await P.GoogleDrive("t").stat(bad, {})
    with pytest.raises(P.DriveError):
        await P.OneDrive("t").stat("ok", {"drive_id": "../x"})


class Fake(P.Provider):
    def __init__(self, files=None, fail=False):
        self.files, self.fail = files or {}, fail

    async def search(self, query, limit):
        if self.fail:
            raise P.DriveError("no access")
        return [P.RemoteFile(id=n, name=n, size=len(d), modified="m", version="1") for n, d in self.files.items()]

    async def stat(self, file_id, where):
        return P.RemoteFile(id=file_id, name=file_id, size=len(self.files[file_id]), modified="m", version="1")

    async def download(self, folder, f):
        return self.files[f.id]


@pytest.fixture
def drives(monkeypatch):
    from src.modules.drives import service as S

    accounts = [
        {"id": "mine", "kind": "drive", "provider": "onedrive", "status": "connected", "owner_id": ME, "name": "My OneDrive"},
        {"id": "theirs", "kind": "drive", "provider": "google_drive", "status": "connected", "owner_id": OTHER, "name": "Shared Google"},
        {"id": "bucket", "kind": "drive", "provider": "s3", "status": "connected", "owner_id": OTHER, "name": "Bucket"},
        {"id": "mail", "kind": "mail", "provider": "gmail", "status": "connected", "owner_id": ME, "name": "Mail"},
    ]
    clients = {"mine": Fake({"a.txt": b"x" * (T.CHUNK_CHARS + 10), "b.bin": b"\x00\x01"}), "bucket": Fake(fail=True)}

    async def listed(*a):
        return accounts

    async def account(account_id, *a):
        return account_id

    async def client(a):
        return clients[a]

    async def audit(*a, **k):
        return None

    for name, fn in (("list_accounts", listed), ("_account", account), ("client_for", client), ("_audit", audit)):
        monkeypatch.setattr(S, name, fn)
    return clients


async def test_searches_own_and_shared_buckets_and_says_what_failed(drives):
    out = await T.search_connected_drives(CALLER, {"query": "a"})
    assert out["searched"] == ["My OneDrive", "Bucket"]
    assert [f["name"] for f in out["files"]] == ["a.txt", "b.bin"]
    assert out["not_searched"] == [{"drive": "Bucket", "reason": "no access"}]


async def test_someone_elses_signed_in_drive_is_refused(drives):
    with pytest.raises(ToolError):
        await T.read_drive_file(CALLER, {"drive_id": "theirs", "file_id": "a.txt"})


async def test_reads_in_parts_and_refuses_binary(drives):
    one = await T.read_drive_file(CALLER, {"drive_id": "mine", "file_id": "a.txt"})
    two = await T.read_drive_file(CALLER, {"drive_id": "mine", "file_id": "a.txt", "start": one["next_start"]})
    assert len(one["text"]) == T.CHUNK_CHARS and len(two["text"]) == 10 and "next_start" not in two
    with pytest.raises(ToolError):
        await T.read_drive_file(CALLER, {"drive_id": "mine", "file_id": "b.bin"})


def test_registered():
    from src.core.tool_registry import get_tool_registry

    T.register()
    assert get_tool_registry().get("search_connected_drives").untrusted_output
