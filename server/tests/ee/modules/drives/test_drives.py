"""Drives: exports made as their owner and stamped with what they are, written to a drive folder;
inbox folders bringing new files in once; signed links; the owner's current access checked on
every download; WebDAV for file managers; and what each provider sends to its API."""

import base64
import io
import json
import uuid
import types

import httpx
import pytest
import sqlalchemy as sa

from src.modules.drives import providers as P


class FakeDrive(P.Provider):
    """An in-memory drive folder."""

    def __init__(self):
        self.files = {}

    async def put(self, folder, filename, data, content_type):
        prev = self.files.get(filename)
        version = str(int(prev[1]) + 1) if prev else "1"
        self.files[filename] = (data, version)
        return P.RemoteFile(id=f"id-{filename}", name=filename, size=len(data), modified="2026-11-20T00:00:00Z", version=version)

    async def changes(self, folder, cursor):
        return [P.RemoteFile(id=f"id-{n}", name=n, size=len(d), modified="", version=v) for n, (d, v) in self.files.items()], "c"

    async def download(self, folder, f):
        return self.files[f.name][0]

    async def browse(self, parent):
        return [{"id": "f1", "name": "Reports", "path": "/Reports", "kind": "folder"}]


@pytest.fixture
async def env(monkeypatch):
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.registry  # noqa: F401
    import src.db.session as session
    from src.modules.apps import access, service as A
    from src.modules.apps.models import AppDefinition, AppVersion
    from src.modules.drives import service as S
    from src.modules.drives.models import DriveAccount, DriveLink, DriveRun

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    monkeypatch.setenv("STORAGE_BACKEND", "postgresql")  # the default store; no cloud account in tests
    monkeypatch.setattr("src.core.run_limits._metered", lambda: False)  # how often a plan may run has its own tests
    maker = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(session, "async_engine", engine)
    monkeypatch.setattr(session, "async_session", maker)
    for mod in (A, S):
        monkeypatch.setattr(mod, "async_session", maker)
    org, user = str(uuid.uuid4()), str(uuid.uuid4())
    async with engine.begin() as conn:
        await conn.execute(sa.text("INSERT INTO organizations (id, name) VALUES (:o, 'drives test')"), {"o": org})
        await conn.execute(sa.text("INSERT INTO users (id, user_id, email, username, is_active) VALUES (:u, :u, :e, :e, true)"),
                           {"u": user, "e": f"d-{user[:8]}@example.com"})
    drive = FakeDrive()

    async def fake_client(account):
        return drive

    monkeypatch.setattr(S, "client_for", fake_client)
    yield S, A, org, user, drive, engine
    async with engine.begin() as conn:
        for link_id in (await conn.execute(sa.select(DriveLink.id).where(DriveLink.organization_id == uuid.UUID(org)))).scalars().all():
            await conn.execute(sa.delete(DriveRun).where(DriveRun.link_id == link_id))
        await conn.execute(sa.delete(DriveLink).where(DriveLink.organization_id == uuid.UUID(org)))
        await conn.execute(sa.delete(DriveAccount).where(DriveAccount.organization_id == uuid.UUID(org)))
        for app_id, schema in (await conn.execute(sa.select(AppDefinition.id, AppDefinition.schema_name)
                                                  .where(AppDefinition.organization_id == uuid.UUID(org)))).all():
            await conn.execute(sa.text(f'DROP SCHEMA IF EXISTS "{access.read_schema(schema)}" CASCADE'))
            await conn.execute(sa.text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
            await conn.execute(sa.delete(AppVersion).where(AppVersion.app_id == app_id))
            await conn.execute(sa.delete(AppDefinition).where(AppDefinition.id == app_id))
        await conn.execute(sa.text("DELETE FROM platform_api_keys WHERE user_id = :u"), {"u": user})
        await conn.execute(sa.text("DELETE FROM users WHERE id = :u"), {"u": user})
        await conn.execute(sa.text("DELETE FROM organizations WHERE id = :o"), {"o": org})
    await engine.dispose()


async def _crm(A, org, user):
    app = await A.load((await A.create_app(organization_id=org, project_id=None, user_id=user, template="crm"))["id"], org)
    await A.write_record(app, "accounts", {"name": "Big C", "tier": "A", "country": "Vietnam"}, user)
    await A.write_record(app, "accounts", {"name": "Lotte", "country": "Thailand"}, user)
    return app


async def _account(S, org, user, engine):
    from src.modules.drives.models import DriveAccount

    async with S.async_session() as db:
        a = DriveAccount(organization_id=uuid.UUID(org), owner_id=uuid.UUID(user), provider="onedrive", name="Mine", status="connected")
        db.add(a)
        await db.commit()
        return str(a.id)


@pytest.mark.asyncio
async def test_an_export_is_made_as_its_owner_stamped_and_written_to_the_folder(env):
    S, A, org, user, drive, engine = env
    app = await _crm(A, org, user)
    account = await _account(S, org, user, engine)
    link = await S.save_link(user, org, None, {"kind": "export", "name": "Accounts", "account_id": account, "folder": {"id": "f1"},
                                               "source": {"type": "app_entity", "app_id": str(app.id), "entity": "accounts", "format": "csv"},
                                               "schedule": "daily"})
    assert link["next_run_at"]
    row = await S.get_link(link["id"], user, org)
    out = await S.run_link(row, "manual")
    assert out["rows"] == 2 and out["filename"] == "Accounts.csv"
    data, _v = drive.files["Accounts.csv"]
    assert data.startswith("\ufeff".encode()) and b"Big C" in data  # UTF-8 with BOM: Excel reads Vietnamese/Thai right
    about = json.loads(drive.files["Accounts.about.json"][0])
    assert about["rows"] == 2 and about["source"].endswith("accounts") and about["made_for"].endswith("@example.com")
    row = await S.get_link(link["id"], user, org)
    name, kind, served = await S.latest_file(row)
    assert name == "Accounts.csv" and served == data and "key" not in S.link_dict(row)["output"]
    runs = await S.runs(link["id"], user, org)
    assert runs[0]["status"] == "ok" and runs[0]["rows"] == 2

    xlsx = await S.save_link(user, org, None, {"kind": "export", "name": "Accounts book",
                                               "source": {"type": "app_entity", "app_id": str(app.id), "entity": "accounts", "format": "xlsx"}})
    await S.run_link(await S.get_link(xlsx["id"], user, org))
    from openpyxl import load_workbook

    _n, _k, book = await S.latest_file(await S.get_link(xlsx["id"], user, org))
    wb = load_workbook(io.BytesIO(book))
    assert wb.sheetnames == ["Data", "About"] and wb["Data"].max_row == 3


@pytest.mark.asyncio
async def test_signed_links_expire_and_an_inactive_owner_gets_nothing(env):
    S, A, org, user, drive, engine = env
    app = await _crm(A, org, user)
    link = await S.save_link(user, org, None, {"kind": "export", "name": "Zip", "source": {"type": "app", "app_id": str(app.id)}})
    row = await S.get_link(link["id"], user, org)
    await S.run_link(row)
    row = await S.get_link(link["id"], user, org)
    signed = S.sign_link(row, 300)
    assert str((await S.resolve_signed(signed["token"])).id) == link["id"]
    for bad in (signed["token"][:-2] + "xx", f"{link['id']}.1.abc"):
        with pytest.raises(S.DriveFailure):
            await S.resolve_signed(bad)
    import zipfile

    _n, _k, z = await S.latest_file(row)
    assert "accounts.csv" in zipfile.ZipFile(io.BytesIO(z)).namelist()
    async with engine.begin() as conn:
        await conn.execute(sa.text("UPDATE users SET is_active = false WHERE id = :u"), {"u": user})
    with pytest.raises(S.DriveFailure, match="no longer active"):
        await S.latest_file(row)
    with pytest.raises(S.DriveFailure, match="no longer active"):
        await S.run_link(row)


@pytest.mark.asyncio
async def test_an_inbox_brings_each_new_file_in_once(env):
    S, A, org, user, drive, engine = env
    app = await _crm(A, org, user)
    account = await _account(S, org, user, engine)
    link = await S.save_link(user, org, None, {"kind": "inbox", "name": "New accounts", "account_id": account, "folder": {"id": "in"},
                                               "source": {"target": "app", "app_id": str(app.id), "entity": "accounts"}})
    assert link["schedule"] == "hourly"
    drive.files["new.csv"] = (b"Name,Country\nWinmart,Vietnam\nCo.op,Vietnam\n", "1")
    drive.files["~$new.xlsx"] = (b"lock", "1")
    drive.files["bad.csv"] = (b"name,tier\n,Gold\n", "1")
    out = await S.run_link(await S.get_link(link["id"], user, org))
    assert out["brought_in"] == ["new.csv"] and len(out["failed"]) == 1 and "bad.csv" in out["failed"][0]
    assert (await A.list_records(app, "accounts"))["total"] == 4
    again = await S.run_link(await S.get_link(link["id"], user, org))
    assert again["brought_in"] == []  # unchanged files aren't brought in twice
    drive.files["new.csv"] = (b"Name,Country\nMM Mega,Vietnam\n", "2")
    third = await S.run_link(await S.get_link(link["id"], user, org))
    assert third["brought_in"] == ["new.csv"] and (await A.list_records(app, "accounts"))["total"] == 5
    runs = await S.runs(link["id"], user, org)
    assert runs[-1]["status"] == "partial"


@pytest.mark.asyncio
async def test_webdav_shows_your_exports_and_takes_files_into_your_inboxes(env):
    from fastapi import FastAPI

    from src.modules.drives.webdav import router
    from src.modules.user.api_keys import create_api_key

    S, A, org, user, drive, engine = env
    app = await _crm(A, org, user)
    export = await S.save_link(user, org, None, {"kind": "export", "name": "Accounts",
                                                 "source": {"type": "app_entity", "app_id": str(app.id), "entity": "accounts"}})
    await S.run_link(await S.get_link(export["id"], user, org))
    await S.save_link(user, org, None, {"kind": "inbox", "name": "Drop here", "source": {"target": "app", "app_id": str(app.id), "entity": "accounts"}})
    key = (await create_api_key(user, org, "webdav test"))["key"]
    web = FastAPI()
    web.include_router(router, prefix="/api")
    auth = {"Authorization": "Basic " + base64.b64encode(f"me:{key}".encode()).decode()}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=web), base_url="http://t") as c:
        assert (await c.request("PROPFIND", "/api/dav/")).status_code == 401
        assert (await c.request("OPTIONS", "/api/dav/")).headers["DAV"] == "1, 2"
        listing = await c.request("PROPFIND", "/api/dav/Exports/", headers={**auth, "Depth": "1"})
        assert listing.status_code == 207 and "Accounts.csv" in listing.text and "getcontentlength" in listing.text
        got = await c.get("/api/dav/Exports/Accounts.csv", headers=auth)
        assert got.status_code == 200 and b"Lotte" in got.content
        assert (await c.request("LOCK", "/api/dav/Inbox/Drop%20here/new.csv", headers=auth)).headers["Lock-Token"]
        assert (await c.put("/api/dav/Inbox/Drop%20here/._new.csv", content=b"x", headers=auth)).status_code == 201
        assert (await c.put("/api/dav/Inbox/Drop%20here/new.csv", content=b"", headers=auth)).status_code == 201
        put = await c.put("/api/dav/Inbox/Drop%20here/new.csv", content=b"name\nWinmart\n", headers=auth)
        assert put.status_code == 201, put.text
        assert (await c.put("/api/dav/Exports/x.csv", content=b"a", headers=auth)).status_code == 403
        inbox = await c.request("PROPFIND", "/api/dav/Inbox/Drop%20here/", headers={**auth, "Depth": "1"})
        assert "new.csv" in inbox.text
    assert (await A.list_records(app, "accounts"))["total"] == 3  # the hidden and empty writes were ignored


def test_documents_and_decks_become_office_files():
    from docx import Document
    from pptx import Presentation

    from src.modules.drives.exporter import _markdown_to_docx, _outline_to_pptx

    doc = Document(io.BytesIO(_markdown_to_docx("# Plan\n\nIntro text.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n", "Plan")))
    styles = [(p.style.name, p.text) for p in doc.paragraphs]
    assert ("Heading 1", "Plan") in styles and ("List Bullet", "two") in styles and doc.tables[0].cell(1, 1).text == "2"
    deck = Presentation(io.BytesIO(_outline_to_pptx([{"title": "Q4", "bullets": ["Up 12%", "Milo leads"], "notes": "say it"}], "Review")))
    slide = deck.slides[0]
    assert slide.shapes.title.text == "Q4" and "Milo leads" in slide.placeholders[1].text_frame.text


# ── What each provider sends ────────────────────────────────────────────────────────────────

@pytest.fixture
def http(monkeypatch):
    calls = []
    answers = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return answers.pop(0)(request) if answers else httpx.Response(200, json={})

    real = httpx.AsyncClient

    def client(*a, **kw):
        kw.pop("follow_redirects", None)
        return real(*a, transport=httpx.MockTransport(handler), **kw)

    monkeypatch.setattr(P.httpx, "AsyncClient", client)
    monkeypatch.setattr(P, "SMALL", 10)
    monkeypatch.setattr(P, "CHUNK", 8)
    return calls, answers


@pytest.mark.asyncio
async def test_onedrive_uploads_large_files_in_chunks_and_reads_only_its_folder(http):
    calls, answers = http
    answers += [lambda r: httpx.Response(200, json={"uploadUrl": "https://up.example/s"}),
                lambda r: httpx.Response(202, json={}), lambda r: httpx.Response(202, json={}),
                lambda r: httpx.Response(201, json={"id": "i1", "name": "big.csv", "size": 20, "eTag": "e1", "file": {}})]
    out = await P.OneDrive("t").put({"id": "F", "drive_id": "D"}, "big.csv", b"x" * 20, "text/csv")
    assert out.version == "e1"
    assert calls[0].url.path.endswith("/drives/D/items/F:/big.csv:/createUploadSession")
    assert [c.headers["Content-Range"] for c in calls[1:]] == ["bytes 0-7/20", "bytes 8-15/20", "bytes 16-19/20"]
    answers.append(lambda r: httpx.Response(200, json={"value": [
        {"id": "a", "name": "in.csv", "file": {}, "parentReference": {"id": "F"}, "eTag": "1"},
        {"id": "b", "name": "other.csv", "file": {}, "parentReference": {"id": "X"}},
        {"id": "c", "name": "gone.csv", "file": {}, "deleted": {}, "parentReference": {"id": "F"}}],
        "@odata.deltaLink": "https://graph.microsoft.com/delta?token=2"}))
    files, cursor = await P.OneDrive("t").changes({"id": "F", "drive_id": "D"}, None)
    assert [f.name for f in files] == ["in.csv"] and cursor.endswith("token=2")


@pytest.mark.asyncio
async def test_google_drive_replaces_a_file_of_the_same_name(http):
    calls, answers = http
    answers += [lambda r: httpx.Response(200, json={"files": [{"id": "old"}]}),
                lambda r: httpx.Response(200, headers={"Location": "https://upload.example/s"}),
                lambda r: httpx.Response(200, json={"id": "old", "name": "r.csv", "size": "5", "md5Checksum": "m2"})]
    out = await P.GoogleDrive("t").put({"id": "F"}, "r.csv", b"hello", "text/csv")
    assert out.version == "m2" and calls[1].method == "PATCH" and calls[1].url.path.endswith("/files/old")
    assert "name = 'r.csv'" in calls[0].url.params["q"]


@pytest.mark.asyncio
async def test_dropbox_follows_its_cursor(http):
    calls, answers = http
    answers += [lambda r: httpx.Response(200, json={"entries": [{".tag": "file", "id": "id:1", "name": "a.csv", "rev": "r1"}],
                                                    "cursor": "c1", "has_more": True}),
                lambda r: httpx.Response(200, json={"entries": [{".tag": "folder", "id": "id:2", "name": "sub"}], "cursor": "c2", "has_more": False})]
    files, cursor = await P.Dropbox("t").changes({"path": "/Inbox"}, None)
    assert [f.name for f in files] == ["a.csv"] and cursor == "c2"
    assert json.loads(calls[1].content)["cursor"] == "c1"


@pytest.mark.asyncio
async def test_sheets_export_as_excel_and_inbox_files_become_sheets(env, monkeypatch):
    from openpyxl import Workbook as Book, load_workbook

    import src.modules.workbooks.router as W

    async def allowed(*_a, **_k):
        return None

    monkeypatch.setattr(W, "require_permission", allowed)  # the test person may save sheets (a refusal is tested elsewhere)

    from src.modules.workbooks import engine
    from src.modules.workbooks.models import Workbook

    S, A, org, user, drive, engine_ = env
    book = Book()
    book.active.append(["region", "total"])
    book.active.append(["VN", 10])
    buf = io.BytesIO()
    book.save(buf)
    out = engine.from_xlsx(buf.getvalue())
    async with S.async_session() as db:
        wb = Workbook(title="Regions", doc=out["doc"], doc_size=len(out["doc"]), ranges=[], user_id=uuid.UUID(user),
                      organization_id=uuid.UUID(org))
        db.add(wb)
        await db.commit()
        wb_id = str(wb.id)
    try:
        for fmt in ("xlsx", "csv"):
            link = await S.save_link(user, org, None, {"kind": "export", "name": f"Regions {fmt}", "source": {"type": "workbook", "file_id": wb_id, "format": fmt}})
            await S.run_link(await S.get_link(link["id"], user, org))
            name, _k, data = await S.latest_file(await S.get_link(link["id"], user, org))
            if fmt == "xlsx":
                assert name.endswith(".xlsx") and load_workbook(io.BytesIO(data)).active["A2"].value == "VN"
            else:
                assert b"region,total" in data and b"VN" in data

        account = await _account(S, org, user, engine_)
        inbox = await S.save_link(user, org, None, {"kind": "inbox", "name": "Sheets in", "account_id": account, "folder": {"id": "in"},
                                                    "source": {"target": "workbook"}})
        drive.files["prices.csv"] = (b"sku,price\nA,1.5\nB,2\n", "1")
        res = await S.run_link(await S.get_link(inbox["id"], user, org))
        assert res["brought_in"] == ["prices.csv"], res
        row = await S.get_link(inbox["id"], user, org)
        made = row.state["id-prices.csv"]["result"]["workbook_id"]
        drive.files["prices.csv"] = (b"sku,price\nA,1.75\nB,2\n", "2")
        await S.run_link(await S.get_link(inbox["id"], user, org))
        async with S.async_session() as db:
            sheets = (await db.execute(sa.select(Workbook).where(Workbook.user_id == uuid.UUID(user), Workbook.title == "prices"))).scalars().all()
        assert [str(w.id) for w in sheets] == [made] and sheets[0].version == 2  # the same sheet, updated
    finally:
        async with engine_.begin() as conn:
            await conn.execute(sa.text("DELETE FROM workbook_versions WHERE workbook_id IN (SELECT id FROM workbooks WHERE user_id = :u)"), {"u": user})
            await conn.execute(sa.text("DELETE FROM workbooks WHERE user_id = :u"), {"u": user})


@pytest.mark.asyncio
async def test_drive_sign_in_needs_an_app_and_says_how(env, monkeypatch):
    S, A, org, user, drive, engine = env
    for k in ("DRIVE_MICROSOFT_CLIENT_ID", "DRIVE_MICROSOFT_CLIENT_SECRET"):
        monkeypatch.delenv(k, raising=False)
    listed = {p["provider"]: p for p in await S.providers_available()}
    assert listed["onedrive"]["sign_in"] and not listed["onedrive"]["ready"] and listed["s3"]["ready"]
    with pytest.raises(S.DriveFailure, match="Settings › Integrations"):
        await S.start_oauth(provider="onedrive", name="Mine", owner_id=user, organization_id=org, redirect_uri="https://x/cb")
    monkeypatch.setenv("DRIVE_MICROSOFT_CLIENT_ID", "cid")
    monkeypatch.setenv("DRIVE_MICROSOFT_CLIENT_SECRET", "secret")
    assert {p["provider"]: p for p in await S.providers_available()}["onedrive"]["ready"]


@pytest.mark.asyncio
async def test_one_google_sign_in_brings_files_and_mail_and_is_revoked_with_the_last(env, monkeypatch):
    from src.enterprise.modules.data.services import oauth_connector_service as oauth
    from src.modules.drives.models import DriveAccount

    S, A, org, user, drive, engine = env
    monkeypatch.setenv("DRIVE_GOOGLE_CLIENT_ID", "cid")
    monkeypatch.setenv("DRIVE_GOOGLE_CLIENT_SECRET", "secret")
    out = await S.start_oauth(provider="google_drive", name="My Google", owner_id=user, organization_id=org,
                              redirect_uri="https://x/cb", also=["gmail", "outlook"], shared=True)
    assert out["also"] == ["gmail"] and "gmail.readonly" in out["authorize_url"] and "auth%2Fdrive" in out["authorize_url"]
    async with engine.begin() as conn:
        rows = (await conn.execute(sa.select(DriveAccount.provider, DriveAccount.shared, DriveAccount.oauth_connection_id)
                                   .where(DriveAccount.organization_id == uuid.UUID(org)))).all()
    assert sorted((p, s) for p, s, _ in rows) == [("gmail", False), ("google_drive", True)] and len({c for *_, c in rows}) == 1

    async def done(db, cache, *, vendor, code, state):
        return types.SimpleNamespace(id=rows[0][2])

    revoked = []

    async def revoke(db, *, connection_id, organization_id):
        revoked.append(connection_id)

    monkeypatch.setattr(oauth, "complete_authorization", done)
    monkeypatch.setattr(oauth, "revoke_connection", revoke)
    assert (await S.finish_oauth("google_drive", "c", "s")).provider == "google_drive"
    mine = {a["provider"]: a for a in await S.list_accounts(user, org)}
    assert mine["gmail"]["status"] == mine["google_drive"]["status"] == "connected"
    await S.remove_account(mine["gmail"]["id"], user, org)
    assert revoked == []  # the files still use it
    await S.remove_account(mine["google_drive"]["id"], user, org)
    assert revoked == [str(rows[0][2])]


@pytest.mark.asyncio
async def test_a_registration_entered_once_serves_every_service_of_the_vendor(env, monkeypatch):
    from src.modules.drives import app_registrations as R

    for k in ("DRIVE_MICROSOFT_CLIENT_ID", "DRIVE_MICROSOFT_CLIENT_SECRET"):
        monkeypatch.delenv(k, raising=False)
    kept = {}

    class Repo:
        async def get_setting(self, key):
            return types.SimpleNamespace(value=kept[key]) if key in kept else None

        async def set_setting(self, key, value, **_):
            kept[key] = value

    monkeypatch.setattr(R, "SystemSettingRepository", Repo)
    assert await R.credentials("outlook") is None
    await R.save("microsoft", " app-id ", "s3cret", None)
    assert "s3cret" not in str(kept)
    assert await R.credentials("onedrive") == await R.credentials("outlook") == ("app-id", "s3cret")
    about = await R.describe("microsoft", "https://aicser.example")
    assert about["configured"] and about["source"] == "saved" and "Mail.Read" in about["scopes"]
    assert about["redirect_uris"] == ["https://aicser.example/api/drives/callback/onedrive", "https://aicser.example/api/drives/callback/outlook"]
    monkeypatch.setenv("DRIVE_MICROSOFT_CLIENT_ID", "env-id")
    monkeypatch.setenv("DRIVE_MICROSOFT_CLIENT_SECRET", "env-secret")
    assert await R.credentials("outlook") == ("env-id", "env-secret")
    await R.clear("microsoft", None)
    monkeypatch.delenv("DRIVE_MICROSOFT_CLIENT_ID")
    assert await R.credentials("outlook") is None


@pytest.mark.asyncio
async def test_personal_onedrive_asks_only_for_own_files(env, monkeypatch):
    S, A, org, user, drive, engine = env
    monkeypatch.setenv("DRIVE_MICROSOFT_CLIENT_ID", "cid")
    monkeypatch.setenv("DRIVE_MICROSOFT_CLIENT_SECRET", "secret")
    mine = await S.start_oauth(provider="onedrive", name="Mine", owner_id=user, organization_id=org, redirect_uri="https://x/cb")
    assert "Files.ReadWrite" in mine["authorize_url"] and "Files.ReadWrite.All" not in mine["authorize_url"]
    assert "Sites.ReadWrite.All" not in mine["authorize_url"]
    team = await S.start_oauth(provider="onedrive", name="Team", owner_id=user, organization_id=org, redirect_uri="https://x/cb",
                               shared=True)
    assert "Sites.ReadWrite.All" in team["authorize_url"]


def test_published_office_files_are_the_editors_own_export(monkeypatch):
    """A deck or document published to a drive is made by the Slides / Docs editor's export (same layout, pictures and
    fonts as a download); the plain outline is only the fallback when no browser can run."""
    import asyncio
    from contextlib import asynccontextmanager
    from types import SimpleNamespace

    from src.modules.drives import exporter as E
    from src.modules.exports import slide_images as SI
    from src.modules.office_files import agent_tools as O
    import src.db.session as S

    deck = {"themeId": "office", "slides": [{"id": "s1", "layout": "title", "elements": [], "notes": ""}]}

    @asynccontextmanager
    async def session():
        yield None

    async def load(db, caller, file_id, *, kind, write):
        return SimpleNamespace(title="Q4 review", body=deck if kind == "presentation" else {"content": {"type": "doc"}}), "owner"

    async def editor_pptx(body, title):
        return b"PPTX:" + title.encode()

    async def no_browser(body, title):
        return None

    async def outline(caller, args):
        return {"title": "Q4 review", "slides": [{"title": "Q4", "bullets": ["Up"]}]}

    monkeypatch.setattr(S, "async_session", session)
    monkeypatch.setattr(O, "_load", load)
    monkeypatch.setattr(O, "slides_read", outline)
    monkeypatch.setattr(SI, "render_pptx", editor_pptx)
    owner = SimpleNamespace(user_id="u1", organization_id="o1", project_id=None)
    made = asyncio.run(E._office(owner, {"file_id": "f1"}, "Q4", {}, "presentation"))
    assert made.data == b"PPTX:Q4 review" and made.filename.endswith(".pptx")
    monkeypatch.setattr(SI, "render_pptx", no_browser)
    fallback = asyncio.run(E._office(owner, {"file_id": "f1"}, "Q4", {}, "presentation"))
    assert fallback.data.startswith(b"PK")  # still a real .pptx
