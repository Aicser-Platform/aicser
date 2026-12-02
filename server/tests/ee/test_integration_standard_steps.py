"""Integration standard steps: secret expiry reminders, admin consent, and sign-ins revoked when someone leaves."""
from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from ee.modules.drives import app_registrations as R


def test_days_left_and_consent_link():
    assert R.days_left("2026-12-31", date(2026, 12, 1)) == 30
    assert R.days_left("bad") is None and R.days_left(None) is None
    url = R.admin_consent_url("microsoft", "abc-123", "https://app.example/api/drives/callback/onedrive")
    assert url.startswith("https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=abc-123")
    assert "graph.microsoft.com%2F.default" in url and "callback%2Fonedrive" in url
    assert R.admin_consent_url("google", "abc", "x") is None


@pytest.mark.asyncio
async def test_reminds_once_per_threshold():
    store = {"app_registration:microsoft": {"client_id": "c", "secret": "s", "expires_on": "2026-12-08"}}

    class Repo:
        async def get_setting(self, key):
            return SimpleNamespace(value=store[key]) if key in store else None

        async def set_setting(self, key, value, **_):
            store[key] = value

    mail = AsyncMock(return_value=True)
    with patch.object(R, "SystemSettingRepository", Repo), patch("src.shared.transactional_email.send_transactional_email", mail), \
         patch("ee.modules.connections.gateway.operator_emails", return_value={"ops@example.com"}):
        first = await R.remind_expiring(date(2026, 12, 1))   # 7 days left: the 30- and 7-day notice is one email
        again = await R.remind_expiring(date(2026, 12, 2))   # nothing new until 1 day left
        last = await R.remind_expiring(date(2026, 12, 7))
    assert [r["days_left"] for r in first["reminded"]] == [7] and again["reminded"] == [] and last["reminded"][0]["days_left"] == 1
    assert mail.await_count == 2 and "expires in 7 days" in mail.await_args_list[0].args[1]


@pytest.mark.asyncio
async def test_new_secret_resets_expiry():
    saved = {}

    class Repo:
        async def set_setting(self, key, value, **_):
            saved[key] = value

    with patch.object(R, "SystemSettingRepository", Repo), patch("src.modules.data.utils.credentials.encrypt_text", lambda s: "sealed"):
        await R.save("microsoft", "cid", "secret", "u", "2027-06-30")
    assert saved["app_registration:microsoft"] == {"client_id": "cid", "secret": "sealed", "expires_on": "2027-06-30"}


@pytest.mark.asyncio
async def test_leaver_loses_own_sign_ins_team_ones_marked(monkeypatch):
    import sys
    import uuid

    import sqlalchemy as sa
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.registry  # noqa: F401
    import src.db.session as session
    from ee.modules.drives import service as D
    from ee.modules.drives.models import DriveAccount
    from src.modules.data.models import OAuthConnectorConnection

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    original = session.async_session
    for mod in list(sys.modules.values()):
        if getattr(mod, "async_session", None) is original:
            monkeypatch.setattr(mod, "async_session", maker)
    org, user = uuid.uuid4(), uuid.uuid4()
    async with engine.begin() as c:
        await c.execute(sa.text("INSERT INTO organizations (id, name) VALUES (:o, 'Offboarding')"), {"o": str(org)})
        await c.execute(sa.text("INSERT INTO users (id, user_id, email, username, is_active) VALUES (:u, :u, :e, :e, true)"),
                        {"u": str(user), "e": f"leaver-{str(user)[:8]}@example.com"})
    try:
        async with maker() as db:
            mine = DriveAccount(organization_id=org, owner_id=user, provider="gmail", name="My mail", status="active")
            team = DriveAccount(organization_id=org, owner_id=user, provider="s3", name="Company bucket", status="active", shared=True)
            conn = OAuthConnectorConnection(organization_id=org, vendor="hubspot", name="CRM", connected_by_user_id=user,
                                            client_id="c", client_secret="s", redirect_uri="https://x", status="active")
            db.add_all([mine, team, conn])
            await db.commit()
        out = await D.offboard_member(str(user), str(org))
        assert out["revoked"] == 1 and {h["name"] for h in out["hand_on"]} == {"Company bucket", "CRM"}
        async with maker() as db:
            assert (await db.get(DriveAccount, mine.id)).deleted_at is not None
            assert (await db.get(DriveAccount, team.id)).deleted_at is None
            kept = await db.get(OAuthConnectorConnection, conn.id)
            assert kept.status == "active" and kept.extra_metadata.get("owner_left") and "left" in kept.last_error
    finally:
        async with engine.begin() as c:
            await c.execute(sa.text("DELETE FROM drive_accounts WHERE organization_id = :o"), {"o": str(org)})
            await c.execute(sa.text("DELETE FROM oauth_connector_connections WHERE organization_id = :o"), {"o": str(org)})
            await c.execute(sa.text("DELETE FROM users WHERE id = :u"), {"u": str(user)})
            await c.execute(sa.text("DELETE FROM organizations WHERE id = :o"), {"o": str(org)})
        await engine.dispose()
