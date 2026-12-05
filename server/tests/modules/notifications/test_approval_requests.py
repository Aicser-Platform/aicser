"""Approval requests are permanent: they read as expired once their time is up, and while waiting they sit in
the decider's My work as something that needs them."""

from __future__ import annotations

import types
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from src.modules.notifications import approval_requests as R
from src.modules.notifications import inbox_service


def _row(**kw):
    base = dict(id=uuid.uuid4(), organization_id=None, kind="mcp_change", decider_id="u1", requested_by="u1",
                title="Run pipeline p1 now", summary=None, href="/approvals/x", payload={"client": "Claude Code"},
                status="pending", decided_at=None, expires_at=None, created_at=datetime.now(timezone.utc))
    base.update(kw)
    return types.SimpleNamespace(**base)


def test_a_waiting_request_past_its_time_reads_as_expired():
    past = datetime.now(timezone.utc) - timedelta(minutes=1)
    assert R.to_dict(_row(expires_at=past))["status"] == "expired"
    assert R.to_dict(_row(expires_at=past, status="approved"))["status"] == "approved"  # decided stays decided
    assert R.to_dict(_row())["status"] == "pending"


@pytest.mark.asyncio
async def test_bad_ids_are_simply_not_found():
    assert await R.get("not-a-uuid") is None
    assert await R.decide("not-a-uuid", "u1", True) is None


class _Nested:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False


class _DB:
    def begin_nested(self):
        return _Nested()


@pytest.mark.asyncio
async def test_waiting_requests_show_in_my_work_as_needing_me(monkeypatch):
    request = R.to_dict(_row(expires_at=datetime.now(timezone.utc) + timedelta(minutes=30)))

    async def waiting_for(db, user_id, limit=30):
        return [request] if user_id == "u1" else []

    monkeypatch.setattr(R, "waiting_for", waiting_for)
    (item,) = await inbox_service.approval_request_notifications(_DB(), "u1")
    assert item.needs_me and item.title == "Claude Code · Approval needed" and item.message == "Run pipeline p1 now"
    assert item.href == "/approvals/x" and item.ref == {"type": "approval_request", "id": request["id"]} and item.due_at
    assert await inbox_service.approval_request_notifications(_DB(), "someone-else") == []


@pytest.mark.asyncio
async def test_my_work_still_loads_when_the_table_is_missing(monkeypatch):
    async def broken(db, user_id, limit=30):
        raise RuntimeError("relation approval_requests does not exist")

    monkeypatch.setattr(R, "waiting_for", broken)
    assert await inbox_service.approval_request_notifications(_DB(), "u1") == []
