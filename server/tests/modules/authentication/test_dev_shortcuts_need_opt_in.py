"""Test-only sign-in shortcuts never work by accident.

``test-token`` and unverified claims need a development environment AND the explicit
ALLOW_UNVERIFIED_JWT_IN_DEV flag. A deployment that merely forgot ENVIRONMENT=production
(the default is development) must still refuse them; so must every non-sign-in token.
"""

from __future__ import annotations

import pytest
from fastapi import Depends, FastAPI
from httpx import ASGITransport, AsyncClient

from src.core.config import settings
from src.modules.authentication.deps.auth_bearer import JWTBearer, JWTCookieBearer


def _app() -> FastAPI:
    app = FastAPI()

    @app.get("/cookie")
    async def cookie(user: dict = Depends(JWTCookieBearer())):
        return user

    @app.get("/bearer")
    async def bearer(user: dict = Depends(JWTBearer())):
        return user

    return app


async def _get(path: str, token: str):
    async with AsyncClient(transport=ASGITransport(app=_app()), base_url="http://t") as client:
        return await client.get(path, headers={"Authorization": f"Bearer {token}"})


@pytest.mark.asyncio
@pytest.mark.parametrize("path", ["/cookie", "/bearer"])
async def test_test_token_needs_the_explicit_flag_not_just_a_dev_environment(monkeypatch, path):
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "ALLOW_UNVERIFIED_JWT_IN_DEV", False)
    assert (await _get(path, "test-token")).status_code in (401, 403)

    monkeypatch.setattr(settings, "ALLOW_UNVERIFIED_JWT_IN_DEV", True)
    assert (await _get(path, "test-token")).status_code == 200


@pytest.mark.asyncio
async def test_test_token_never_works_in_production_even_with_the_flag(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "ALLOW_UNVERIFIED_JWT_IN_DEV", True)
    assert (await _get("/cookie", "test-token")).status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["embed", "delegated"])
async def test_non_sign_in_tokens_are_refused_even_with_dev_fallbacks_on(monkeypatch, kind):
    import jwt as pyjwt

    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "ALLOW_UNVERIFIED_JWT_IN_DEV", True)
    token = pyjwt.encode({"sub": "8cf102a8-fd93-40d1-bed3-50e42158d62a", "type": kind,
                          "act": {"run": "r1"}, "scope": "route:invoke"}, settings.SECRET_KEY, algorithm="HS256")
    assert (await _get("/cookie", token)).status_code == 401


@pytest.mark.parametrize("cls", [JWTBearer, JWTCookieBearer])
def test_verify_helpers_have_no_test_or_demo_shortcuts(cls):
    helper = cls()
    assert helper.verify_jwt("test-token") is False
    assert helper.verify_jwt("demo_token_8cf102a8-fd93-40d1-bed3-50e42158d62a") is False
