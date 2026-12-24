"""Updates in Ask: alerts and scheduled tasks set up from a conversation report back into it."""

import uuid

import pytest

from src.modules.agent import conversation_updates as CU
from src.modules.alerts.notification_service import NotificationService


@pytest.mark.asyncio
async def test_alert_event_posts_into_its_conversation(monkeypatch):
    posted = []

    async def fake_post(conversation_id, user_id, text, **kw):
        posted.append((conversation_id, user_id, text, kw["kind"], kw.get("href")))
        return True

    monkeypatch.setattr(CU, "post_update", fake_post)
    conv = str(uuid.uuid4())
    rule = {"id": "r1", "name": "Revenue drop", "created_by": "u1", "channels": [],
            "source": {"kind": "answer", "conversation_id": conv}}
    await NotificationService()._post_to_conversation(rule, "e1", "Revenue is 90 (below 100)")
    assert posted and posted[0][0] == conv and posted[0][1] == "u1"
    assert posted[0][3] == "alert" and posted[0][4] == "/chat?alert_event_id=e1"


@pytest.mark.asyncio
async def test_alert_without_a_conversation_posts_nothing(monkeypatch):
    posted = []

    async def fake_post(*a, **kw):
        posted.append(a)
        return True

    monkeypatch.setattr(CU, "post_update", fake_post)
    await NotificationService()._post_to_conversation({"created_by": "u1", "source": {"kind": "table"}}, "e1", "x")
    await NotificationService()._post_to_conversation({"created_by": "u1", "source": None}, "e1", "x")
    assert posted == []


@pytest.mark.asyncio
async def test_named_conversation_needs_access(monkeypatch):
    conv = str(uuid.uuid4())

    async def no_access(conversation_id, user_id):
        return False

    async def access(conversation_id, user_id):
        return True

    monkeypatch.setattr(CU, "_can_write", no_access)
    assert await CU.conversation_of_caller(None, "u1", conv) is None
    monkeypatch.setattr(CU, "_can_write", access)
    assert await CU.conversation_of_caller(None, "u1", conv) == conv
    assert await CU.conversation_of_caller(None, "u1", "not-a-uuid") is None
    assert await CU.conversation_of_caller(None, None, conv) is None


@pytest.mark.asyncio
async def test_post_update_never_raises_without_access(monkeypatch):
    async def no_access(conversation_id, user_id):
        return False

    monkeypatch.setattr(CU, "_can_write", no_access)
    assert await CU.post_update(str(uuid.uuid4()), "u1", "hello", kind="alert") is False
    assert await CU.post_update(None, "u1", "hello", kind="alert") is False
