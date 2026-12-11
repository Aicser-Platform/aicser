"""Stored secrets: new values are AES-256-GCM, older Fernet values still open, rotation moves them over."""

from __future__ import annotations

import pytest
from cryptography.fernet import Fernet, InvalidToken

from src.modules.data.utils import credentials as creds


@pytest.fixture
def keys(monkeypatch):
    new, old = Fernet.generate_key().decode(), Fernet.generate_key().decode()
    monkeypatch.setenv("ENCRYPTION_KEY", new)
    monkeypatch.setenv("ENCRYPTION_KEYS_OLD", old)
    return new, old


def test_new_values_are_aes_256_gcm_and_round_trip(keys):
    token = creds.encrypt_text("s3cret")
    assert token.startswith(creds.TOKEN_PREFIX)
    assert creds.decrypt_text(token) == "s3cret"
    assert creds.encrypt_text("s3cret") != token  # a fresh nonce every time


def test_older_fernet_values_still_open_under_any_key(keys):
    new, old = keys
    assert creds.decrypt_text(Fernet(new.encode()).encrypt(b"a").decode()) == "a"
    assert creds.decrypt_text(Fernet(old.encode()).encrypt(b"b").decode()) == "b"


def test_a_value_from_an_old_key_opens_after_rotation_to_a_new_one(keys, monkeypatch):
    new, old = keys
    monkeypatch.setenv("ENCRYPTION_KEY", old)
    monkeypatch.delenv("ENCRYPTION_KEYS_OLD")
    token = creds.encrypt_text("x")
    monkeypatch.setenv("ENCRYPTION_KEY", new)
    monkeypatch.setenv("ENCRYPTION_KEYS_OLD", old)
    cipher = creds._get_fernet()
    assert cipher.decrypt(token.encode()) == b"x" and not cipher.is_current(token.encode())
    moved = cipher.rotate(token.encode())
    assert cipher.is_current(moved) and cipher.decrypt(moved) == b"x"


def test_tampering_and_unknown_keys_are_refused(keys, monkeypatch):
    token = creds.encrypt_text("x")
    cipher = creds._get_fernet()
    flipped = token[:-3] + ("A" if token[-3] != "A" else "B") + token[-2:]
    with pytest.raises(InvalidToken):
        cipher.decrypt(flipped.encode())
    monkeypatch.setenv("ENCRYPTION_KEY", Fernet.generate_key().decode())
    monkeypatch.delenv("ENCRYPTION_KEYS_OLD")
    with pytest.raises(InvalidToken):
        creds._get_fernet().decrypt(token.encode())


def test_credentials_dict_round_trip(keys):
    stored = creds.encrypt_credentials({"host": "db", "password": "pw"})
    assert stored["password"].startswith(creds.TOKEN_PREFIX) and stored["host"] == "db"
    assert creds.decrypt_credentials(stored) == {"host": "db", "password": "pw"}


def test_rotator_moves_fernet_and_old_key_values_and_leaves_current_ones(keys):
    from src.core.rotate_encryption_key import Rotator

    new, old = keys
    r = Rotator()
    legacy = Fernet(old.encode()).encrypt(b"v").decode()
    current = creds.encrypt_text("w")
    moved = r.walk({"a": legacy, "b": [current, "plain"]})
    assert moved["a"].startswith(creds.TOKEN_PREFIX) and creds.decrypt_text(moved["a"]) == "v"
    assert moved["b"] == [current, "plain"] and r.unreadable == 0
