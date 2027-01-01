import os
from uuid import uuid4

import pytest

os.environ["DEBUG"] = "false"

from src.modules.authentication import service
from src.modules.authentication.models import PasswordResetToken
from src.modules.user.models import User


class _Recent:
    def __init__(self, row):
        self.row = row

    def one(self):
        return self.row


class FakeSession:
    def __init__(self, recent=(0, None)):
        self.added = []
        self.commits = 0
        self.executed = []
        self.recent = recent  # (reset emails in the last hour, when the last was asked for)

    async def execute(self, statement):
        self.executed.append(statement)
        return _Recent(self.recent)

    def add(self, obj):
        self.added.append(obj)

    async def commit(self):
        self.commits += 1


@pytest.mark.asyncio
async def test_request_password_reset_ignores_unknown_email(monkeypatch):
    async def fake_get_user_by_email(db, email):
        return None

    async def fake_send_transactional_email(*args, **kwargs):
        raise AssertionError("email should not be sent for unknown account")

    db = FakeSession()
    monkeypatch.setattr(service, "get_user_by_email", fake_get_user_by_email)
    monkeypatch.setattr(service, "send_transactional_email", fake_send_transactional_email)

    await service.request_password_reset(db, "missing@example.com")

    assert db.added == []
    assert db.commits == 0
    assert db.executed == []


@pytest.mark.asyncio
async def test_request_password_reset_emails_local_user_with_hashed_token(monkeypatch):
    user = User(
        id=uuid4(),
        email="owner@example.com",
        hashed_password="hashed-password",
        provider="ce",
    )
    sent = {}

    async def fake_get_user_by_email(db, email):
        assert email == "owner@example.com"
        return user

    async def fake_send_transactional_email(recipients, subject, body_text, *, body_html=None):
        sent["recipients"] = recipients
        sent["subject"] = subject
        sent["body_text"] = body_text
        sent["body_html"] = body_html
        return True

    db = FakeSession()
    monkeypatch.setattr(service, "get_user_by_email", fake_get_user_by_email)
    monkeypatch.setattr(service, "send_transactional_email", fake_send_transactional_email)

    await service.request_password_reset(db, "OWNER@example.com")

    assert len(db.added) == 1
    reset = db.added[0]
    assert isinstance(reset, PasswordResetToken)
    assert reset.email == "owner@example.com"
    assert len(reset.token_hash) == 64
    assert len(reset.code_hash) == 64
    assert reset.token_hash not in sent["body_text"]
    assert reset.code_hash not in sent["body_text"]
    assert sent["recipients"] == ["owner@example.com"]
    assert "Reset your Aicser password" == sent["subject"]


@pytest.mark.asyncio
async def test_reset_emails_for_one_account_are_capped_whoever_asks(monkeypatch):
    from datetime import datetime, timedelta, timezone

    user = User(id=uuid4(), email="owner@example.com", hashed_password="hashed-password", provider="ce")

    async def fake_get_user_by_email(db, email):
        return user

    async def no_email(*args, **kwargs):
        raise AssertionError("no email past the cap")

    monkeypatch.setattr(service, "get_user_by_email", fake_get_user_by_email)
    monkeypatch.setattr(service, "send_transactional_email", no_email)
    for recent in ((service.PASSWORD_RESET_EMAILS_PER_HOUR, None),
                   (1, datetime.now(timezone.utc) - timedelta(seconds=10))):
        db = FakeSession(recent=recent)
        await service.request_password_reset(db, "owner@example.com")
        assert db.added == [] and db.commits == 0  # held back, and the caller can't tell


@pytest.mark.asyncio
async def test_leaked_and_common_passwords_are_refused_without_sending_the_password(monkeypatch):
    import hashlib

    from src.shared import leaked_passwords as L

    assert await L.leaked("Password123") and await L.leaked("12345678")
    digest = hashlib.sha1(b"correct horse battery staple x").hexdigest().upper()
    asked = []

    class Res:
        status_code = 200
        text = f"{digest[5:]}:42\r\n0000000000000000000000000000000000A:0"

    class Client:
        def __init__(self, **kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def get(self, url, headers=None):
            asked.append(url)
            return Res()

    import httpx

    monkeypatch.setattr(httpx, "AsyncClient", Client)
    monkeypatch.setenv("LEAKED_PASSWORD_CHECK", "on")
    assert await L.leaked("correct horse battery staple x")
    assert asked == [f"https://api.pwnedpasswords.com/range/{digest[:5]}"]  # five characters of the hash, nothing else
    assert not L.found_in("0000000000000000000000000000000000A:0", "0000000000000000000000000000000000A")  # decoy
    monkeypatch.setenv("LEAKED_PASSWORD_CHECK", "off")
    assert not await L.leaked("correct horse battery staple x") and await L.leaked("password1")
    with pytest.raises(ValueError, match="data leak"):
        await L.refuse_if_leaked("qwertyuiop")


@pytest.mark.asyncio
async def test_the_apps_can_ask_whether_a_new_password_is_leaked_before_supabase_gets_it():
    from src.modules.authentication.router import PasswordCheckRequest, password_check

    bad = await password_check(PasswordCheckRequest(password="iloveyou1"))
    assert bad["leaked"] is True and "data leak" in bad["message"]
    assert await password_check(PasswordCheckRequest(password="a long and unusual phrase 7")) == {"leaked": False}
