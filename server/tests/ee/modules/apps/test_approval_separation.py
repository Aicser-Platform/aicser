"""Whoever asked for something doesn't approve it themselves, unless they are an owner or admin."""
import asyncio

from ee.modules.apps import work as W


def _patch(monkeypatch, *, admin_ids=(), admins=("boss@co.com",)):
    async def email_of(uid):
        return {"u-asker": "asker@co.com", "u-boss": "boss@co.com"}.get(uid)

    async def is_admin(uid, org):
        return uid in admin_ids

    async def admin_emails(org):
        return list(admins)

    monkeypatch.setattr(W, "email_of", email_of)
    monkeypatch.setattr(W, "is_org_admin", is_admin)
    monkeypatch.setattr(W, "_org_admin_emails", admin_emails)


def run(coro):
    return asyncio.run(coro)


def test_the_requester_is_not_asked_when_someone_else_can_approve(monkeypatch):
    _patch(monkeypatch)
    assert run(W._without_requester(["asker@co.com", "fin@co.com"], "u-asker", "org")) == ["fin@co.com"]


def test_a_lone_requester_hands_the_approval_to_the_admins(monkeypatch):
    _patch(monkeypatch)
    assert run(W._without_requester(["asker@co.com"], "u-asker", "org")) == ["boss@co.com"]


def test_owners_and_admins_may_approve_their_own(monkeypatch):
    _patch(monkeypatch, admin_ids=("u-asker",))
    assert run(W._without_requester(["asker@co.com"], "u-asker", "org")) == ["asker@co.com"]


def test_nobody_else_means_no_approval_rather_than_self_approval(monkeypatch):
    _patch(monkeypatch, admins=("asker@co.com",))
    assert run(W._without_requester(["asker@co.com"], "u-asker", "org")) == []


def test_unknown_requester_changes_nothing(monkeypatch):
    _patch(monkeypatch)
    assert run(W._without_requester(["a@co.com"], "", "org")) == ["a@co.com"]
