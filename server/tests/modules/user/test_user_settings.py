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
