"""Organization object-storage modes: platform vs dedicated/BYOB (public shape, validation)."""

from __future__ import annotations

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from src.modules.pipeline import org_storage as OS


def test_platform_default_is_public_and_secret_free():
    org = uuid.uuid4()
    out = OS.public_object_storage({}, org_id=org)
    assert out["mode"] == "platform"
    assert out["auth"] == "assume_role"
    assert out["org_prefix"] == f"orgs/{org}/"
    assert "access_key_id" not in out and "secret_access_key" not in out
    assert f"orgs/{org}/apps/" in out["apps_prefix_example"]


@pytest.mark.asyncio
async def test_dedicated_requires_bucket_and_role():
    org_id = uuid.uuid4()
    org = SimpleNamespace(id=org_id, settings={})
    session = AsyncMock()
    session.execute = AsyncMock(return_value=SimpleNamespace(scalar_one_or_none=lambda: org))
    session.flush = AsyncMock()

    with pytest.raises(ValueError, match="bucket"):
        await OS.merge_org_object_storage(session, org_id, {
            "mode": "dedicated",
            "auth": "assume_role",
            "role_arn": "arn:aws:iam::123456789012:role/aicser",
        })

    with pytest.raises(ValueError, match="role_arn"):
        await OS.merge_org_object_storage(session, org_id, {
            "mode": "byob",
            "auth": "assume_role",
            "bucket": "customer-lake",
        })


def test_byob_public_shape_hides_secrets():
    pub = OS.object_storage_from_org({
        "object_storage": {
            "mode": "byob",
            "auth": "assume_role",
            "bucket": "customer-lake",
            "role_arn": "arn:aws:iam::123456789012:role/aicser",
            "access_key_id": "encrypted-blob",
        }
    })
    assert pub["mode"] == "byob" and pub["bucket"] == "customer-lake"
    assert pub["has_access_key"] is True
    assert "encrypted-blob" not in str(OS.public_object_storage({"object_storage": {
        "mode": "byob", "bucket": "customer-lake", "role_arn": "arn:aws:iam::123456789012:role/aicser",
        "access_key_id": "encrypted-blob",
    }}))


def test_role_arn_shape_in_assume_helper(monkeypatch):
    class FakeSts:
        def assume_role(self, **kwargs):
            assert kwargs["RoleArn"].startswith("arn:aws:iam::")
            assert "Policy" in kwargs
            from datetime import datetime, timezone

            return {"Credentials": {
                "AccessKeyId": "ASIAxxx",
                "SecretAccessKey": "secret",
                "SessionToken": "token",
                "Expiration": datetime.now(timezone.utc),
            }}

    monkeypatch.setattr("boto3.client", lambda *a, **k: FakeSts())
    creds = OS.assume_role_session(
        "arn:aws:iam::123456789012:role/aicser-org",
        bucket="b",
        prefix="orgs/o1/",
    )
    assert creds["access_key_id"] == "ASIAxxx" and creds["session_token"] == "token"
