"""Synced files are found only by the people their source shows them to (step 2: permission-aware search)."""

import json

import httpx
import src.db.registry  # noqa: F401  (every model mapped, whatever ran before)
import pytest
from sqlalchemy import text

from src.modules.drives import providers as P
from src.modules.knowledge.access import acl_allows, acl_params, acl_sql

ACL = P.acl(owner="Ana@Shop.com", emails=["bo@shop.com"], groups=["Sales@Shop.com"], domains=["partner.org"],
            provider="google_drive")
VIEWERS = {
    "owner": {"email": "ana@shop.com"}, "shared": {"email": "BO@shop.com"}, "domain": {"email": "x@partner.org"},
    "group": {"email": "cy@shop.com", "groups": ["sales@shop.com"]}, "stranger": {"email": "dee@shop.com"},
    "nobody": {}, "none": None,
}
EXPECTED = {"owner": True, "shared": True, "domain": True, "group": True, "stranger": False, "nobody": False, "none": False}


def test_the_rule_matches_owner_people_domains_and_groups_and_fails_closed():
    assert ACL["owner_email"] == "ana@shop.com" and ACL["groups"] == ["sales@shop.com"]
    for name, viewer in VIEWERS.items():
        assert acl_allows(ACL, viewer) is EXPECTED[name], name
    assert acl_allows(None, None) is True  # no source permissions: the library's access applies
    assert acl_allows(P.acl(anyone=True), None) is True


@pytest.mark.asyncio
async def test_the_sql_filter_gives_the_same_answers_as_the_rule():
    from src.db import session as db_session

    await db_session.async_engine.dispose()  # each test has its own event loop
    async with db_session.async_session() as db:
        for name, viewer in VIEWERS.items():
            got = await db.scalar(text(f"SELECT {acl_sql('kd')} FROM (SELECT CAST(:acl AS jsonb) AS source_acl) kd"),
                                  {"acl": json.dumps(ACL), **acl_params(viewer)})
            assert bool(got) is EXPECTED[name], name
        assert await db.scalar(text(f"SELECT {acl_sql('kd')} FROM (SELECT CAST(NULL AS jsonb) AS source_acl) kd"),
                               acl_params(None))
    await db_session.async_engine.dispose()


@pytest.mark.asyncio
async def test_google_drive_permissions_are_read_into_the_one_shape(monkeypatch):
    def handle(request):
        assert request.url.path.endswith("/files/f1/permissions")
        return httpx.Response(200, json={"permissions": [
            {"type": "user", "role": "owner", "emailAddress": "Ana@shop.com"},
            {"type": "user", "role": "reader", "emailAddress": "bo@shop.com"},
            {"type": "group", "role": "reader", "emailAddress": "sales@shop.com"},
            {"type": "domain", "role": "reader", "domain": "shop.com"}]})

    real = httpx.AsyncClient
    monkeypatch.setattr(P.httpx, "AsyncClient", lambda *a, **k: real(*a, **{**k, "transport": httpx.MockTransport(handle)}))
    got = await P.GoogleDrive("t").permissions({}, P.RemoteFile(id="f1", name="a.pdf", size=1, modified="", version="1"))
    assert got == {"provider": "google_drive", "owner_email": "ana@shop.com", "emails": ["ana@shop.com", "bo@shop.com"],
                   "groups": ["sales@shop.com"], "domains": ["shop.com"], "anyone": False}
