"""Tests for user settings theme validation."""

import uuid
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.user.router import router as user_router


def _build_app():
    app = FastAPI()
    app.include_router(user_router, prefix="/api/users")

    async def fake_db():
        yield AsyncMock()

    app.dependency_overrides[get_async_session] = fake_db
    return app


async def _fake_auth(self, request=None):
    return {"sub": str(uuid.uuid4())}


def test_patch_settings_rejects_invalid_theme():
    client = TestClient(_build_app())
    with patch.object(JWTCookieBearer, "__call__", _fake_auth):
        resp = client.patch("/api/users/settings", json={"theme": "purple"})
    assert resp.status_code == 422


def test_patch_settings_accepts_auto_theme():
    client = TestClient(_build_app())
    with (
        patch.object(JWTCookieBearer, "__call__", _fake_auth),
        patch("src.modules.user.router._user_settings_repo") as mock_repo,
        patch(
            "src.modules.user.router.get_user_settings",
            AsyncMock(return_value={"settings": {"theme": "auto"}}),
        ),
    ):
        mock_repo.set_setting = AsyncMock()
        resp = client.patch("/api/users/settings", json={"theme": "auto"})
    assert resp.status_code == 200
    assert resp.json()["settings"]["theme"] == "auto"
    mock_repo.set_setting.assert_awaited_once()


@pytest.mark.parametrize(
    "payload",
    [
        {"timezone": "Mars/Base"},
        {"language": "klingon"},
        {"dateFormat": "whenever"},
        {"timeFormat": "25h"},
        {"currency": "usd"},
        {"currency": "DOLLAR"},
    ],
)
def test_patch_settings_rejects_invalid_values(payload):
    client = TestClient(_build_app())
    with (
        patch.object(JWTCookieBearer, "__call__", _fake_auth),
        patch("src.modules.user.router._user_settings_repo") as mock_repo,
    ):
        mock_repo.set_setting = AsyncMock()
        resp = client.patch("/api/users/settings", json=payload)
    assert resp.status_code == 422
    assert resp.json()["detail"][0]["loc"][-1] == next(iter(payload))
    mock_repo.set_setting.assert_not_awaited()


@pytest.mark.parametrize(
    "payload",
    [
        {"timezone": "Asia/Jakarta"},
        {"language": "id"},
        {"currency": "IDR"},
        # every option the General tab offers
        {"dateFormat": "MM/DD/YYYY"},
        {"dateFormat": "DD/MM/YYYY"},
        {"dateFormat": "YYYY-MM-DD"},
        {"dateFormat": "DD.MM.YYYY"},
    ],
)
def test_patch_settings_accepts_valid_values(payload):
    client = TestClient(_build_app())
    with (
        patch.object(JWTCookieBearer, "__call__", _fake_auth),
        patch("src.modules.user.router._user_settings_repo") as mock_repo,
        patch(
            "src.modules.user.router.get_user_settings",
            AsyncMock(return_value={"settings": payload}),
        ),
    ):
        mock_repo.set_setting = AsyncMock()
        resp = client.patch("/api/users/settings", json=payload)
    assert resp.status_code == 200
    mock_repo.set_setting.assert_awaited_once()


def test_get_settings_does_not_leak_exception_text():
    client = TestClient(_build_app())
    with (
        patch.object(JWTCookieBearer, "__call__", _fake_auth),
        patch("src.modules.user.router._user_settings_repo") as mock_repo,
    ):
        mock_repo.get_all_settings = AsyncMock(side_effect=RuntimeError("password=hunter2"))
        resp = client.get("/api/users/settings")
    assert resp.status_code == 500
    assert "hunter2" not in resp.text
    assert resp.json()["detail"]["code"] == "settings_load_failed"
