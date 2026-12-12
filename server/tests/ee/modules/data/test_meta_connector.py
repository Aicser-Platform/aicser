"""Meta (Facebook + Instagram) uses the same consent flow as Salesforce, with two differences
that must stay true: scopes are the read set only, and the token is extended with fb_exchange_token
because Meta does not issue a refresh_token. Page tokens never leave the server.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest

from ee.modules.data.services import oauth_connector_service as svc
from ee.modules.data.services.meta_client import public_pages, rollup
from ee.modules.data.services.oauth_connector_configs import get_vendor_config


@pytest.fixture(autouse=True)
def _encryption_key(monkeypatch):
    from cryptography.fernet import Fernet

    monkeypatch.setenv("ENCRYPTION_KEY", Fernet.generate_key().decode())


class _FakeResult:
    def __init__(self, value):
        self._value = value

    def scalar_one_or_none(self):
        return self._value


class _FakeSession:
    def __init__(self, execute_result=None):
        self.added = []
        self.committed = False
        self._execute_result = execute_result

    def add(self, obj):
        self.added.append(obj)

    async def commit(self):
        self.committed = True

    async def refresh(self, obj):
        pass

    async def execute(self, stmt):
        return self._execute_result if self._execute_result is not None else _FakeResult(None)


class _FakeCache:
    def __init__(self):
        self.store = {}

    def get(self, key, default=None):
        return self.store.get(key, default)

    def set(self, key, value, ttl=None):
        self.store[key] = value
        return True

    def delete(self, key):
        self.store.pop(key, None)
        return True


def test_meta_scopes_are_read_only():
    cfg = get_vendor_config("meta")
    assert cfg is not None
    joined = ",".join(cfg.default_scopes)
    assert "pages_show_list" in cfg.default_scopes
    assert "instagram_manage_insights" in cfg.default_scopes
    assert "ads_read" in cfg.default_scopes
    for blocked in ("pages_manage_posts", "instagram_content_publish", "ads_management", "pages_messaging"):
        assert blocked not in joined
    assert cfg.token_style == "meta_long_lived"
    assert cfg.scope_separator == ","


def test_public_pages_drop_the_page_token():
    shown = public_pages({"pages": [{"id": "1", "name": "Shop", "page_token": "secret", "instagram_username": "shop"}]})
    assert shown == [{"id": "1", "name": "Shop", "instagram_username": "shop"}]


def test_rollup_sums_daily_points():
    rolled = rollup([{
        "name": "page_impressions",
        "values": [
            {"value": 10, "end_time": "2026-11-20T07:00:00+0000"},
            {"value": 5, "end_time": "2026-11-21T07:00:00+0000"},
        ],
    }])
    assert rolled["totals"]["page_impressions"] == 15
    assert rolled["days"]["2026-11-20"]["page_impressions"] == 10


@pytest.mark.asyncio
async def test_authorize_url_uses_facebook_and_comma_scopes():
    session = _FakeSession()
    connection = await svc.create_pending_connection(
        session,
        organization_id=str(uuid4()),
        project_id=None,
        connected_by_user_id=str(uuid4()),
        vendor="meta",
        name="Shop pages",
        client_id="app-id",
        client_secret="app-secret",
        redirect_uri="https://aiser.example.com/api/connectors/oauth/meta/callback",
    )
    session._execute_result = _FakeResult(connection)
    cache = _FakeCache()
    url = await svc.build_authorize_url(session, cache, connection_id=str(connection.id), organization_id=connection.organization_id)
    assert url.startswith("https://www.facebook.com/v21.0/dialog/oauth?")
    assert "scope=pages_show_list%2Cpages_read_engagement" in url or "scope=pages_show_list,pages_read_engagement" in url
    assert "pages_manage_posts" not in url


@pytest.mark.asyncio
async def test_meta_exchanges_a_long_lived_token_and_stores_pages_encrypted():
    from src.modules.data.utils.credentials import encrypt_credentials

    connection = SimpleNamespace(
        id=uuid4(), organization_id=str(uuid4()), project_id=None, vendor="meta", name="Shop",
        connected_by_user_id=str(uuid4()), client_id="app-id",
        client_secret=encrypt_credentials({"token": "app-secret"})["token"],
        redirect_uri="https://aiser.example.com/cb", access_token=None, refresh_token=None,
        token_expires_at=None, instance_url=None, scopes=["pages_show_list"], is_sandbox=False,
        status="pending", last_error=None, extra_metadata={},
    )
    session = _FakeSession(execute_result=_FakeResult(connection))
    cache = _FakeCache()
    cache.store["oauth_connector_state:real-state"] = {
        "connection_id": str(connection.id), "organization_id": connection.organization_id,
    }
    responses = [
        SimpleNamespace(status_code=200, text="", json=lambda: {"access_token": "short", "expires_in": 3600}),
        SimpleNamespace(status_code=200, text="", json=lambda: {"access_token": "long-lived", "expires_in": 5184000}),
    ]

    async def post(self, url, data=None, headers=None):
        return responses.pop(0)

    pages = [{"id": "99", "name": "Shop", "fan_count": 10, "access_token": "page-secret",
              "instagram_business_account": {"id": "ig1", "username": "shop", "followers_count": 4}}]
    with patch("httpx.AsyncClient.post", post), patch(
        "ee.modules.data.services.meta_client.list_managed_pages", new=AsyncMock(return_value=pages)
    ):
        result = await svc.complete_authorization(session, cache, vendor="meta", code="abc", state="real-state")

    assert result.status == "active"
    assert result.access_token != "long-lived"
    assert result.refresh_token is None
    stored = result.extra_metadata["pages"][0]
    assert stored["page_token"] != "page-secret"
    assert stored["instagram_username"] == "shop"
    assert public_pages(result.extra_metadata)[0].get("page_token") is None


@pytest.mark.asyncio
async def test_meta_refresh_uses_the_current_token_not_a_refresh_token():
    from src.modules.data.utils.credentials import encrypt_credentials

    connection = SimpleNamespace(
        id=uuid4(), organization_id=str(uuid4()), vendor="meta", status="active",
        client_id="app-id", client_secret=encrypt_credentials({"token": "app-secret"})["token"],
        access_token=encrypt_credentials({"token": "old-long"})["token"],
        refresh_token=None, token_expires_at=datetime.now(timezone.utc) + timedelta(days=1),
        instance_url="https://graph.facebook.com/v21.0", extra_metadata={"pages": []},
    )
    session = _FakeSession(execute_result=_FakeResult(connection))
    seen = {}

    async def post(self, url, data=None, headers=None):
        seen.update(data or {})
        return SimpleNamespace(status_code=200, text="", json=lambda: {"access_token": "newer", "expires_in": 5184000})

    with patch("httpx.AsyncClient.post", post), patch(
        "ee.modules.data.services.meta_client.list_managed_pages", new=AsyncMock(return_value=[])
    ):
        token, _ = await svc.get_valid_access_token(
            session, connection_id=str(connection.id), organization_id=connection.organization_id
        )
    assert seen.get("grant_type") == "fb_exchange_token"
    assert seen.get("fb_exchange_token") == "old-long"
    assert "refresh_token" not in seen
    assert token == "newer"


@pytest.mark.asyncio
async def test_cloud_connect_uses_the_platform_app_and_returns_to_connections(monkeypatch):
    monkeypatch.setenv("DRIVE_META_CLIENT_ID", "cloud-app")
    monkeypatch.setenv("DRIVE_META_CLIENT_SECRET", "cloud-secret")
    monkeypatch.setenv("OAUTH_CONNECTOR_PUBLIC_URL", "https://api.aicser.test")

    class _Rows:
        def __init__(self, rows):
            self._rows = rows

        def scalars(self):
            return self

        def all(self):
            return list(self._rows)

        def scalar_one_or_none(self):
            return self._rows[0] if self._rows else None

    class _Session:
        def __init__(self):
            self.rows = []

        def add(self, obj):
            self.rows.append(obj)

        async def commit(self):
            return None

        async def refresh(self, obj):
            return None

        async def execute(self, _stmt):
            return _Rows(self.rows)

    session = _Session()
    _connection, url = await svc.start_customer_connection(
        session, _FakeCache(),
        organization_id=str(uuid4()), project_id=None, connected_by_user_id=str(uuid4()), vendor="meta",
    )
    assert session.rows[0].client_id == "cloud-app"
    assert session.rows[0].redirect_uri == "https://api.aicser.test/api/connectors/oauth/meta/callback"
    assert url.startswith("https://www.facebook.com/v21.0/dialog/oauth?")
    assert "client_id=cloud-app" in url
    returned = svc.browser_return_url(vendor="meta", result="connected")
    assert returned.endswith("/settings?tab=integrations&section=apps&oauth=connected&vendor=meta")

    from ee.modules.data.services.oauth_connector_configs import list_supported_vendors

    meta = next(item for item in list_supported_vendors("app") if item["vendor"] == "meta")
    assert meta["category"] == "app"
    assert meta["platform_app"] is True
    assert meta["redirect_uri"].endswith("/api/connectors/oauth/meta/callback")


@pytest.mark.asyncio
async def test_cloud_connect_says_when_the_app_is_not_configured(monkeypatch):
    monkeypatch.delenv("DRIVE_META_CLIENT_ID", raising=False)
    monkeypatch.delenv("DRIVE_META_CLIENT_SECRET", raising=False)

    async def not_registered(_vendor):
        return None  # no Meta app registered on this deployment (src/modules/drives/app_registrations.py)

    monkeypatch.setattr("src.modules.drives.app_registrations.credentials", not_registered)
    with pytest.raises(svc.OAuthConnectorError, match="Not yet registered for Meta"):
        await svc.start_customer_connection(
            _FakeSession(), _FakeCache(),
            organization_id=str(uuid4()), project_id=None, connected_by_user_id=str(uuid4()), vendor="meta",
        )


def test_meta_page_performance_is_a_read_skill():
    from ee.modules.ai.services.action_policy_engine import ActionRiskTier, get_action_tier
    from ee.modules.ai.skills.registry import _REGISTRY

    assert get_action_tier("meta_page_performance") == ActionRiskTier.L0_AUTO
    skill = _REGISTRY["meta_page_performance"]
    assert skill.requires_approval is False
    assert skill.permission_code == "data:view"
    assert "budget" in skill.description


def test_tables_keep_post_copy_and_ad_spend():
    from ee.modules.data.services.meta_client import ad_day_row
    from ee.modules.data.services.meta_insights import ads_summary, build_tables

    day = ad_day_row(
        {"id": "act_1", "name": "Shop ads", "currency": "USD"},
        {"ad_id": "a", "ad_name": "Mug", "campaign_name": "Nov", "adset_name": "Lookalike",
         "date_start": "2026-11-01", "impressions": "100", "clicks": "3", "spend": "12.50", "reach": "80", "ctr": "3.0"},
    )
    assert day["spend"] == 12.5
    assert "access_token" not in day
    tables = build_tables(
        page_days=[{"page_id": "p", "channel": "facebook", "page_name": "Shop", "day": "2026-11-01",
                    "impressions": 3, "reach": 2, "engagements": 1}],
        content=[{"content_id": "c", "channel": "facebook", "page_id": "p", "created_time": "2026-11-01T00:00:00+0000",
                  "text": "Buy the blue mug today", "permalink": "https://facebook.com/p/1",
                  "reactions": 4, "comments": 1, "shares": 0, "media_type": "photo", "media_url": None}],
        ad_days=[day],
        creatives=[{"ad_id": "a", "account_id": "act_1", "name": "Mug", "title": "Blue mug",
                    "body": "Handmade, ships Friday", "call_to_action": "SHOP_NOW",
                    "thumbnail_url": "https://cdn.example/mug.jpg", "status": "ACTIVE"}],
    )
    assert tables["social_meta_content"][0]["text"] == "Buy the blue mug today"
    assert tables["social_meta_ad_creative"][0]["body"] == "Handmade, ships Friday"
    assert "token" not in tables["social_meta_ad_creative"][0]
    summary = ads_summary(
        [{"id": "act_1", "name": "Shop ads", "currency": "USD"}],
        [day, {**day, "spend": 5.0, "clicks": 1, "impressions": 20, "reach": 10},
         {**day, "ad_id": "b", "spend": 1.0, "clicks": 0, "impressions": 10, "reach": 8}],
        tables["social_meta_ad_creative"],
    )
    assert summary["accounts"][0]["spend"] == 18.5
    assert summary["accounts"][0]["top_ads"][0]["ad_id"] == "a"
    assert summary["accounts"][0]["top_ads"][0]["body"] == "Handmade, ships Friday"
