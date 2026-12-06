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


# ── {authority}: the delegation of authority picks the approvers ─────────────

def _authority(monkeypatch, groups):
    from types import SimpleNamespace

    from src.core import authority

    seen = {}

    async def decide(org, requester, area, amount):
        seen.update(requester=requester, area=area, amount=amount)
        return authority.Decision(area=area, amount=amount, groups=groups)

    async def email_of(uid):
        return f"{uid}@co.com"

    monkeypatch.setattr(authority, "decide", decide)
    monkeypatch.setattr(W, "email_of", email_of)
    return SimpleNamespace(organization_id="org", created_by=None), seen


def test_authority_names_everyone_one_decider_may_be(monkeypatch):
    app, seen = _authority(monkeypatch, [["owner1", "owner2"]])
    act = {"area": "purchases", "amount_field": "total"}
    assert run(W._authority_approvers(app, act, {"total": "1200.5"}, "u-asker")) == (["owner1@co.com", "owner2@co.com"], False)
    assert seen == {"requester": "u-asker", "area": "purchases", "amount": 1200.5}


def test_authority_dual_control_takes_one_of_each_and_needs_both(monkeypatch):
    app, _ = _authority(monkeypatch, [["head"], ["cfo", "owner1"]])
    out = run(W._authority_approvers(app, {"area": "contracts"}, {}, "u-asker"))
    assert out == (["head@co.com", "cfo@co.com"], True)


def test_within_authority_needs_nobody(monkeypatch):
    app, seen = _authority(monkeypatch, [])
    assert run(W._authority_approvers(app, {"area": "purchases", "amount_field": "total"}, {"total": "n/a"}, "u")) is None
    assert seen["amount"] is None  # unreadable amount: decided as the top band


def test_authority_approval_step_is_checked():
    import pytest
    from types import SimpleNamespace

    f = lambda name, type, choices=(): SimpleNamespace(name=name, type=type, choices=list(choices))  # noqa: E731
    entity = SimpleNamespace(name="Orders", fields=[f("status", "choice", ["Open", "Approved", "Rejected"]),
                                                    f("total", "money"), f("note", "text")])
    base = {"approvers": ["{authority}"], "field": "status", "approved": "Approved", "rejected": "Rejected"}
    W.check_approve_action({**base, "area": "purchases", "amount_field": "total"}, entity)
    with pytest.raises(ValueError):
        W.check_approve_action({**base, "area": "nonsense"}, entity)
    with pytest.raises(ValueError):
        W.check_approve_action({**base, "area": "purchases", "amount_field": "note"}, entity)
