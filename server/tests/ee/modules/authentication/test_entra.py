"""Microsoft Entra ID sign-in: signature, issuer, tenant and audience all checked; the stable
object id identifies the person; app roles come through."""

import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from ee.modules.authentication import token_exchange as T

TENANT, CLIENT = "11111111-2222-3333-4444-555555555555", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"


@pytest.fixture
def key(monkeypatch):
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    monkeypatch.setenv("ENTRA_TENANT_ID", TENANT)
    monkeypatch.setenv("ENTRA_CLIENT_ID", CLIENT)

    class Jwks:
        def __init__(self, url):
            assert url == f"https://login.microsoftonline.com/{TENANT}/discovery/v2.0/keys"

        def get_signing_key(self, kid):
            return type("K", (), {"key": private.public_key()})()

    monkeypatch.setattr(jwt, "PyJWKClient", Jwks)
    return private


def _token(private, **over):
    claims = {"iss": f"https://login.microsoftonline.com/{TENANT}/v2.0", "aud": CLIENT, "tid": TENANT,
              "oid": "0f0f0f0f-1111-2222-3333-444444444444", "sub": "per-app-subject", "preferred_username": "an@nestle.com",
              "roles": ["Aicser.Admin"], "exp": int(time.time()) + 600, **over}
    return jwt.encode(claims, private, algorithm="RS256", headers={"kid": "k1"})


def test_a_valid_token_from_the_tenant(key):
    c = T.validate_entra_token(_token(key))
    assert c["sub"] == "0f0f0f0f-1111-2222-3333-444444444444" and c["email"] == "an@nestle.com"
    assert c["realm_roles"] == ["Aicser.Admin"] and c["email_verified"]


@pytest.mark.parametrize("over, message", [
    ({"aud": "someone-else"}, "Invalid Entra"),
    ({"iss": "https://login.microsoftonline.com/other/v2.0"}, "Invalid Entra"),
    ({"tid": "other-tenant"}, "different Entra tenant"),
    ({"exp": int(time.time()) - 10}, "Invalid Entra"),
])
def test_tokens_for_others_are_refused(key, over, message):
    with pytest.raises(ValueError, match=message):
        T.validate_entra_token(_token(key, **over))
