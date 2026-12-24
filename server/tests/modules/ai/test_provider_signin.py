"""Signing in to OpenRouter or Google Cloud instead of pasting a key."""

import json

import httpx
import pytest

from ee.modules.ai.services import cloud_auth as CA
from ee.modules.ai.services import provider_signin as PS


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setenv("JWT_SECRET_KEY", "test-secret")
    monkeypatch.setenv("FRONTEND_URL", "https://app.example.com")
    monkeypatch.setenv("DRIVE_GOOGLE_CLIENT_ID", "cid.apps.googleusercontent.com")
    monkeypatch.setenv("DRIVE_GOOGLE_CLIENT_SECRET", "csecret")


def _mock(monkeypatch, handler):
    real = httpx.AsyncClient

    def client(*a, **kw):
        kw.pop("transport", None)
        return real(*a, transport=httpx.MockTransport(handler), **kw)

    monkeypatch.setattr(httpx, "AsyncClient", client)


def test_state_belongs_to_one_person_and_provider():
    state = PS.make_state("u1", "google")
    PS.check_state(state, "u1", "google")
    with pytest.raises(PS.SignInError):
        PS.check_state(state, "u2", "google")
    with pytest.raises(PS.SignInError):
        PS.check_state(state + "x", "u1", "google")


def test_google_start_returns_to_this_app_only():
    url = PS.google_start("u1")
    assert "redirect_uri=https%3A%2F%2Fapp.example.com%2Fsettings%2Fmodel-signin" in url
    assert "access_type=offline" in url and "cloud-platform" in url


@pytest.mark.asyncio
async def test_openrouter_code_becomes_a_key(monkeypatch):
    seen = []

    def handler(request):
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={"key": "sk-or-v1-abc"})

    _mock(monkeypatch, handler)
    assert await PS.openrouter_key("code1", "v" * 43) == "sk-or-v1-abc"
    assert seen[0]["code_challenge_method"] == "S256"


@pytest.mark.asyncio
async def test_google_sign_in_keeps_a_refresh_token_and_lists_projects(monkeypatch):
    def handler(request):
        if request.url.host == "oauth2.googleapis.com":
            return httpx.Response(200, json={"access_token": "at", "refresh_token": "rt",
                                             "scope": "https://www.googleapis.com/auth/cloud-platform openid"})
        assert request.headers["authorization"] == "Bearer at"
        return httpx.Response(200, json={"projects": [{"projectId": "acme-ai", "name": "Acme AI"}]})

    _mock(monkeypatch, handler)
    found = await PS.google_finish("code1")
    creds = json.loads(found["credentials"])
    assert creds["type"] == "authorized_user" and creds["refresh_token"] == "rt"
    assert found["projects"] == [{"id": "acme-ai", "name": "Acme AI"}]
    cloud = CA.clean_cloud("vertex", {"project": "acme-ai", "auth": "google_signin",
                                      "service_account_json": found["credentials"]})
    assert CA.litellm_kwargs("vertex", cloud)["vertex_credentials"] == found["credentials"]


@pytest.mark.asyncio
async def test_google_without_cloud_permission_says_so(monkeypatch):
    _mock(monkeypatch, lambda r: httpx.Response(200, json={"access_token": "at", "refresh_token": "rt", "scope": "openid"}))
    with pytest.raises(PS.SignInError, match="Google Cloud"):
        await PS.google_finish("code1")


def test_vertex_google_sign_in_needs_the_sign_in():
    with pytest.raises(ValueError, match="Sign in with Google"):
        CA.clean_cloud("vertex", {"project": "acme-ai", "auth": "google_signin"})
