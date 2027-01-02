"""Human check, desktop sign-in through the browser, and passkeys."""

import base64
import hashlib
import secrets
import time
from types import SimpleNamespace
from uuid import uuid4

import jwt
import pytest
from fastapi import HTTPException

from src.modules.authentication import desktop_handoff as H
from src.modules.authentication import passkeys as P
from src.shared import captcha


def _pair():
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


# --- human check -------------------------------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_captcha_is_off_without_a_secret(monkeypatch):
    monkeypatch.delenv("TURNSTILE_SECRET_KEY", raising=False)
    assert not captcha.enabled()
    await captcha.require(None, None)


@pytest.mark.asyncio
async def test_captcha_refuses_a_missing_token_and_fails_closed(monkeypatch):
    monkeypatch.setenv("TURNSTILE_SECRET_KEY", "secret")
    with pytest.raises(HTTPException) as err:
        await captcha.require(None, "1.2.3.4")
    assert err.value.detail["error"] == "captcha_required"

    import httpx

    class Broken:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, *a, **k):
            raise httpx.ConnectError("down")

    monkeypatch.setattr(httpx, "AsyncClient", Broken)
    assert await captcha.passed("token", None) is False


@pytest.mark.asyncio
async def test_captcha_passes_when_turnstile_says_so(monkeypatch):
    monkeypatch.setenv("TURNSTILE_SECRET_KEY", "secret")
    import httpx

    sent = {}

    class Ok:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, data=None, **k):
            sent.update(data)
            return SimpleNamespace(json=lambda: {"success": True})

    monkeypatch.setattr(httpx, "AsyncClient", Ok)
    await captcha.require("token", "1.2.3.4")
    assert sent == {"secret": "secret", "response": "token", "remoteip": "1.2.3.4"}


# --- desktop handoff ---------------------------------------------------------------------------------------------

def test_handoff_redirect_must_be_the_apps_loopback_address():
    assert H.valid_redirect("http://127.0.0.1:53121/auth/callback")
    for bad in ("http://127.0.0.1:80/auth/callback", "https://127.0.0.1:53121/auth/callback",
                "http://localhost:53121/auth/callback", "http://127.0.0.1:53121/auth/callback?x=1",
                "http://evil.example/auth/callback", "http://127.0.0.1:99999/auth/callback", ""):
        assert not H.valid_redirect(bad), bad


def test_handoff_code_redeems_once_with_the_matching_verifier():
    verifier, challenge = _pair()
    code = H.issue("u1", "a@b.c", challenge, ["webauthn"])
    with pytest.raises(H.HandoffError):
        H.redeem(code, _pair()[0])
    claims = H.redeem(code, verifier)
    assert claims["sub"] == "u1" and claims["amr"] == ["webauthn"]
    with pytest.raises(H.HandoffError):
        H.redeem(code, verifier)


def test_handoff_refuses_a_bad_challenge_and_an_expired_code():
    with pytest.raises(H.HandoffError):
        H.issue("u1", "a@b.c", "short")
    verifier, challenge = _pair()
    stale = jwt.encode({"kind": "desktop_handoff", "sub": "u1", "ch": challenge, "exp": int(time.time()) - 5,
                        "jti": uuid4().hex}, H._key(), algorithm="HS256")
    with pytest.raises(H.HandoffError):
        H.redeem(stale, verifier)


def test_a_handoff_code_never_passes_as_a_session():
    from src.modules.authentication.service import create_access_token, decode_access_token

    _, challenge = _pair()
    with pytest.raises(jwt.PyJWTError):
        decode_access_token(H.issue("u1", "a@b.c", challenge))
    # Even signed with the session key, a token of another kind is refused.
    from src.core.config import settings

    forged = jwt.encode({"kind": "desktop_handoff", "sub": "u1", "exp": int(time.time()) + 60},
                        settings.SECRET_KEY, algorithm="HS256")
    with pytest.raises(jwt.PyJWTError):
        decode_access_token(forged)
    assert decode_access_token(create_access_token(str(uuid4()), "a@b.c"))["email"] == "a@b.c"


@pytest.mark.asyncio
async def test_handoff_route_refuses_a_foreign_redirect():
    from src.modules.authentication.router import HandoffRequest, desktop_handoff

    _, challenge = _pair()
    with pytest.raises(HTTPException) as err:
        await desktop_handoff(HandoffRequest(code_challenge=challenge, redirect_uri="http://evil.example:5000/auth/callback"),
                              SimpleNamespace())
    assert err.value.status_code == 400


# --- passkeys ----------------------------------------------------------------------------------------------------

def test_passkey_relying_party_follows_the_environment(monkeypatch):
    monkeypatch.setenv("WEBAUTHN_RP_ID", "aicser.com")
    monkeypatch.setenv("WEBAUTHN_ORIGINS", "https://aicser.com, https://app.aicser.com/")
    assert P.rp() == ("aicser.com", ["https://aicser.com", "https://app.aicser.com"])
    monkeypatch.delenv("WEBAUTHN_RP_ID")
    monkeypatch.delenv("WEBAUTHN_ORIGINS")
    rp_id, origins = P.rp()
    assert rp_id and origins and origins[0].startswith("http")


def test_passkey_challenges_are_used_once():
    cid = P._keep({"purpose": "login", "challenge": "abc"})
    assert P._take(cid) == {"purpose": "login", "challenge": "abc"}
    assert P._take(cid) is None


def test_login_options_ask_for_the_person_not_only_the_device():
    out = P.login_options()
    assert out["options"]["userVerification"] == "required"
    assert out["options"]["challenge"] and out["challenge_id"]


class _Rows:
    def __init__(self, row=None):
        self._row = row

    def mappings(self):
        return self

    def first(self):
        return self._row


class _Db:
    def __init__(self, row):
        self.row, self.sql, self.committed = row, [], False

    async def execute(self, statement, params=None):
        self.sql.append((str(statement), params))
        return _Rows(self.row)

    async def commit(self):
        self.committed = True


@pytest.mark.asyncio
async def test_passkey_sign_in_checks_the_signature_and_moves_the_counter(monkeypatch):
    import webauthn

    seen = {}

    def verify(**kw):
        seen.update(kw)
        return SimpleNamespace(new_sign_count=8)

    monkeypatch.setattr(webauthn, "verify_authentication_response", verify)
    user_id = str(uuid4())
    db = _Db({"id": uuid4(), "user_id": user_id, "public_key": b"key", "sign_count": 7})
    cid = P._keep({"purpose": "login", "challenge": "AAAA"})
    assert await P.login(db, cid, {"id": "cred-1"}) == user_id
    assert seen["require_user_verification"] is True and seen["credential_current_sign_count"] == 7
    assert any("sign_count" in sql and params["n"] == 8 for sql, params in db.sql[1:]) and db.committed
    # The challenge is gone after one try.
    with pytest.raises(P.PasskeyError):
        await P.login(db, cid, {"id": "cred-1"})


@pytest.mark.asyncio
async def test_passkey_sign_in_with_an_unknown_passkey_says_so_calmly():
    cid = P._keep({"purpose": "login", "challenge": "AAAA"})
    with pytest.raises(P.PasskeyError) as err:
        await P.login(_Db(None), cid, {"id": "nope"})
    assert "isn't on any account" in str(err.value)


@pytest.mark.asyncio
async def test_a_register_challenge_never_signs_anyone_in():
    cid = P._keep({"purpose": "register", "user": "u1", "challenge": "AAAA"})
    with pytest.raises(P.PasskeyError):
        await P.login(_Db(None), cid, {"id": "x"})


@pytest.mark.asyncio
async def test_a_failed_passkey_check_gives_one_plain_answer(monkeypatch):
    import webauthn

    def boom(**kw):
        raise ValueError("raw library detail")

    monkeypatch.setattr(webauthn, "verify_authentication_response", boom)
    cid = P._keep({"purpose": "login", "challenge": "AAAA"})
    with pytest.raises(P.PasskeyError) as err:
        await P.login(_Db({"id": uuid4(), "user_id": "u", "public_key": b"k", "sign_count": 0}), cid, {"id": "c"})
    assert "raw library detail" not in str(err.value)


# --- organization policy -----------------------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_a_passkey_sign_in_meets_a_two_step_rule(monkeypatch):
    from src.shared import security_policy as S

    org = str(uuid4())

    async def policies(user_id):
        return {"orgs": {org: {"require_two_step": True}}, "two_step": False, "password": True, "suspended": [],
                "member_of": [org]}

    monkeypatch.setattr(S, "_policies_for", policies)
    request = SimpleNamespace(url=SimpleNamespace(path="/api/dashboards"), headers={}, query_params={})
    user = str(uuid4())
    with pytest.raises(HTTPException) as err:
        await S.enforce(request, {"sub": user})
    assert err.value.detail["error"] == "two_step_required"
    await S.enforce(request, {"sub": user, "amr": ["webauthn"]})


# --- one account per person ---------------------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_passkeys_work_on_a_supabase_server_but_not_behind_an_organizations_own_sign_in(monkeypatch):
    from src.modules.authentication.router import passkeys_login_options

    monkeypatch.setenv("AUTH_PROVIDER", "supabase")
    assert (await passkeys_login_options())["challenge_id"]
    monkeypatch.setenv("AUTH_PROVIDER", "keycloak")
    with pytest.raises(HTTPException) as err:
        await passkeys_login_options()
    assert err.value.status_code == 400


@pytest.mark.asyncio
async def test_a_new_password_account_keeps_one_spelling_of_its_email(monkeypatch):
    from src.modules.authentication import service

    added = []

    class _Result:
        def scalars(self):
            return self

        def first(self):
            return None

    class _Db:
        async def execute(self, *a, **k):
            return _Result()

        def add(self, row):
            added.append(row)

        async def commit(self):
            pass

        async def refresh(self, row):
            pass

    monkeypatch.setattr(service, "hash_password", lambda p: "hashed")
    await service.register_user(_Db(), "  Ada@Example.COM ", "ada", "a long password")
    assert added[0].email == "ada@example.com"
