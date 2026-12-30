"""The morning digest goes by email and to the chat apps a person chose; only to people who turned it on."""
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest

from src.modules.notifications import digest as D


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


@pytest.fixture
def world(monkeypatch):
    sent = {"email": [], "chat": []}
    people = {"u1": {"daily_digest": True}, "u2": {"daily_digest": True, "email_notifications": False},
              "u3": {"daily_digest": False}, "u4": {"daily_digest": True}}
    waiting = {"u1": 2, "u2": 1, "u3": 1, "u4": 0}

    class _Db:
        async def execute(self, *_a, **_k):
            return _Rows([(u, f"{u}@example.com") for u in people])

    @asynccontextmanager
    async def session():
        yield _Db()

    async def prefs(user_id):
        return people[user_id]

    async def inbox(_db, *, user_id, **_k):
        return [SimpleNamespace(needs_me=True, title=f"Approve {n}", due_at=None) for n in range(waiting[user_id])]

    async def email(to, subject, body):
        sent["email"].append((to[0], subject))

    async def chat(user_id, text):
        sent["chat"].append((user_id, text.splitlines()[0]))
        return ["telegram"]

    monkeypatch.setattr(D, "async_session", session)
    monkeypatch.setattr("src.modules.notifications.preferences.load_notification_prefs_merged", prefs)
    monkeypatch.setattr("src.modules.notifications.inbox_service.build_inbox", inbox)
    monkeypatch.setattr("src.modules.notifications.inbox_state.get_dismissed_tip_keys", lambda _u: _none())
    monkeypatch.setattr("src.modules.pricing.feature_gate.get_user_organization_id", lambda *_a: _none())
    monkeypatch.setattr("src.shared.transactional_email.send_transactional_email", email)

    async def to_chat(user_id, count, lines, link):
        return bool(await chat(user_id, f"{D._things(count)} for you today:\n{lines}"))

    monkeypatch.setattr(D, "_to_chat_apps", to_chat)
    return sent


async def _none():
    return None


@pytest.mark.asyncio
async def test_only_people_who_turned_it_on_and_have_something_waiting(world):
    out = await D.send_digests()
    assert out == {"sent": 2}
    assert world["email"] == [("u1@example.com", "2 things wait for you in Aicser")]  # u2 turned email off
    assert world["chat"] == [("u1", "2 things wait for you today:"), ("u2", "1 thing waits for you today:")]


@pytest.mark.asyncio
async def test_no_chat_apps_in_this_edition_means_email_only(monkeypatch):
    import builtins

    real = builtins.__import__

    def no_agent(name, *a, **k):
        if name == "src.modules.agent.channel_chat":
            raise ImportError(name)
        return real(name, *a, **k)

    monkeypatch.setattr(builtins, "__import__", no_agent)
    assert await D._to_chat_apps("u1", 1, "• Approve", "https://x/my-work") is False
