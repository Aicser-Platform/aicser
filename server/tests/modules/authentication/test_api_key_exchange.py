"""POST /auth/token/api-key: an API key becomes a short session token for the CLI and scripts."""

from __future__ import annotations

import jwt
import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from src.core.config import settings
from src.modules.authentication.router import API_KEY_TOKEN_TTL_SECONDS
from src.modules.authentication.router import router as auth_router
from src.modules.user.api_keys import ApiKeyIdentity

USER = "8cf102a8-fd93-40d1-bed3-50e42158d62a"
ORG = "2b0b7a2e-5f3c-4c7d-9a49-0d9f2f3e8c11"
KEY = "aicser_" + "a" * 32 + "_secret"


def _app() -> FastAPI:
    from src.db.session import get_async_session

    app = FastAPI()
    app.include_router(auth_router)

    async def _no_db():
        class _Db:
            async def execute(self, *_a, **_k):
                class _R:
                    def first(self):
                        return ("ada@example.com",)
                return _R()
        yield _Db()

    app.dependency_overrides[get_async_session] = _no_db
    return app


@pytest.fixture
def gate(monkeypatch):
    state = {"identity": ApiKeyIdentity(key_id="k1", user_id=USER, organization_id=ORG),
             "member_of": ORG, "entitled": True}

    async def verify(raw):
        return state["identity"] if raw == KEY else None

    async def org_for(user_id, db, wanted=None):
        return state["member_of"]

    async def entitlement(org_id, db, feature):
        assert feature == "api_access"
        return (True, "") if state["entitled"] else (False, "API access isn't on the Free plan.")

    monkeypatch.setattr("src.modules.user.api_keys.verify_api_key", verify)
    monkeypatch.setattr("src.modules.pricing.feature_gate.get_user_organization_id", org_for)
    monkeypatch.setattr("src.modules.pricing.feature_gate.org_entitlement", entitlement)
    return state


async def _post(headers=None, **kw):
    async with AsyncClient(transport=ASGITransport(app=_app()), base_url="http://t") as client:
        return await client.post("/auth/token/api-key", headers=headers or {}, **kw)


@pytest.mark.asyncio
async def test_a_valid_key_gets_a_short_token_that_signs_in_as_its_owner(gate):
    resp = await _post({"Authorization": f"Bearer {KEY}"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["token_type"] == "bearer" and body["expires_in"] == API_KEY_TOKEN_TTL_SECONDS
    assert body["organization_id"] == ORG
    claims = jwt.decode(body["access_token"], settings.SECRET_KEY, algorithms=["HS256"])
    assert claims["sub"] == USER and claims["email"] == "ada@example.com"
    assert claims["amr"] == ["api_key"] and claims["key_id"] == "k1"
    assert claims["exp"] - claims["iat"] <= API_KEY_TOKEN_TTL_SECONDS

    from src.modules.authentication.service import decode_access_token

    assert decode_access_token(body["access_token"])["sub"] == USER


@pytest.mark.asyncio
async def test_the_key_is_only_accepted_in_the_authorization_header(gate):
    assert (await _post(json={"key": KEY})).status_code == 401
    assert (await _post(params={"api_key": KEY})).status_code == 401


@pytest.mark.asyncio
async def test_unknown_or_revoked_keys_are_refused(gate):
    resp = await _post({"Authorization": "Bearer aicser_" + "b" * 32 + "_nope"})
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_a_key_whose_owner_left_the_organization_is_refused(gate):
    gate["member_of"] = "another-org"
    assert (await _post({"Authorization": f"Bearer {KEY}"})).status_code == 401


@pytest.mark.asyncio
async def test_plans_without_api_access_are_told_why(gate):
    gate["entitled"] = False
    resp = await _post({"Authorization": f"Bearer {KEY}"})
    assert resp.status_code == 403
    assert "Free plan" in resp.json()["detail"]
