"""Setting up an app's sign-in: only whoever runs the installation, and never a secret back."""
import pytest
from fastapi import HTTPException

from src.modules.connections import gateway as G
from src.modules.connections import router as R


class _Caller:
    user_id, organization_id = "8d4d9610-c7e9-41fc-a364-e5a3c1ad1011", "o"


@pytest.fixture
def world(monkeypatch):
    state = {"self_host": False, "admin": False, "email": "op@example.org"}

    async def caller(token):
        return _Caller()

    async def admin(c):
        return state["admin"]

    class _Db:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return None

        async def scalar(self, q):
            return state["email"]

    monkeypatch.setattr(R, "_caller", caller)
    monkeypatch.setattr(R, "_is_admin", admin)
    monkeypatch.setattr(R, "async_session", lambda: _Db())
    monkeypatch.setattr("src.core.deployment_mode.is_self_host_deployment", lambda: state["self_host"])
    monkeypatch.setattr(G, "configured", lambda: True)
    return state


async def test_hosted_only_the_named_operators(world, monkeypatch):
    monkeypatch.delenv("AISER_OPERATOR_EMAILS", raising=False)
    world["admin"] = True  # an organization's admin is not who runs the service
    with pytest.raises(HTTPException) as e:
        await R._operator({})
    assert e.value.status_code == 404
    monkeypatch.setenv("AISER_OPERATOR_EMAILS", "someone@else.org, OP@example.org")
    assert (await R._operator({})).user_id == _Caller.user_id
    world["email"] = "visitor@example.org"
    with pytest.raises(HTTPException):
        await R._operator({})


async def test_self_hosted_the_organizations_admins(world, monkeypatch):
    monkeypatch.delenv("AISER_OPERATOR_EMAILS", raising=False)
    world["self_host"] = True
    with pytest.raises(HTTPException):
        await R._operator({})
    world["admin"] = True
    assert await R._operator({})


async def test_the_list_has_what_to_register_and_saving_keeps_the_secret_unless_given(monkeypatch):
    calls = []

    async def admin(method, path, body=None, *, ok=(200,)):
        calls.append((method, path, body))
        if path == "/api/oauth/configs":
            return [{"service": "airtable", "configured": True, "clientId": "abc", "expectedRedirectUri": "https://c/oauth/callback",
                     "auth": {"tokenEndpointAuthMethod": "client_secret_basic", "clientConfigFields": [{"key": "domain", "label": "Domain", "required": True}]},
                     "effectiveScopes": ["a"], "extra": {"domain": "x"}, "clientSecret": "never"},
                    {"service": "zoom", "configured": False, "auth": {"tokenEndpointAuthMethod": "none"}}]
        if path == "/api/providers":
            return [{"service": "airtable", "displayName": "Airtable", "homepageUrl": "https://airtable.com"}]
        return {}

    monkeypatch.setattr(G, "_admin", admin)
    apps = await G.sign_ins()
    assert [a["name"] for a in apps] == ["Airtable", "zoom"] and "never" not in str(apps)
    assert apps[0]["fields"][0]["key"] == "domain" and apps[0]["needs_secret"] and not apps[1]["needs_secret"]
    await G.set_sign_in("airtable", " id ", None, {"domain": "y"})
    assert calls[-1] == ("PUT", "/api/oauth/configs/airtable", {"clientId": "id", "extra": {"domain": "y"}})
    await G.set_sign_in("airtable", "id", "s", {})
    assert calls[-1][2]["clientSecret"] == "s"
    with pytest.raises(Exception):
        await G.set_sign_in("../x", "id", "s", {})
