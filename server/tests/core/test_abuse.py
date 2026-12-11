"""Limits on public places: floods stop, people don't notice (src/shared/abuse.py and its users)."""

import asyncio
from types import SimpleNamespace

import pytest

from src.shared import abuse


@pytest.fixture(autouse=True)
def local(monkeypatch):
    monkeypatch.setattr(abuse, "_redis", lambda: None)
    abuse._local.clear()


def test_a_flood_stops_and_the_window_ends(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(abuse.time, "time", lambda: now[0])
    assert all(abuse.allow("x", (3, 60)) for _ in range(3)) and not abuse.allow("x", (3, 60))
    assert abuse.allow("someone-else", (3, 60))
    now[0] += 61
    assert abuse.allow("x", (3, 60))


def test_every_limit_holds():
    assert [abuse.allow("y", (5, 60), (2, 3600)) for _ in range(3)] == [True, True, False]


def test_once_and_again_after_a_failure():
    assert abuse.first("u", 60) and not abuse.first("u", 60)
    abuse.forget("u")
    assert abuse.first("u", 60)


def test_counting_trouble_never_locks_people_out(monkeypatch):
    class Broken:
        def set(self, *_a, **_k):
            raise RuntimeError("down")

    monkeypatch.setattr(abuse, "_redis", lambda: Broken())
    assert all(abuse.allow("z", (1, 60)) for _ in range(5))


def test_local_counts_stay_bounded(monkeypatch):
    monkeypatch.setattr(abuse, "_MAX_LOCAL", 100)
    for i in range(500):
        abuse.hits(f"k{i}", 60)
    assert len(abuse._local) <= 101


def test_visitors_behind_our_proxy_are_told_apart():
    def req(peer, forwarded):
        return SimpleNamespace(client=SimpleNamespace(host=peer), headers={"x-forwarded-for": forwarded} if forwarded else {})

    assert abuse.address(req("172.20.0.5", "203.0.113.9")) == "203.0.113.9"
    assert abuse.address(req("1.1.1.1", "203.0.113.9")) == "1.1.1.1"  # forged from outside
    assert abuse.address(None) == ""


def test_wrong_passwords_on_purpose_do_not_lock_the_owner_out(monkeypatch):
    from src.shared import login_guard as G

    monkeypatch.setattr(G, "_redis", lambda: None)
    G._local.clear()

    async def go():
        for _ in range(G.MAX_FAILURES):
            await G.record_failure("a@x.com", "203.0.113.9")
        assert await G.locked_for("a@x.com", "203.0.113.9") > 0
        assert await G.locked_for("a@x.com", "198.51.100.7") == 0
        for i in range(G.MAX_FROM_ANYWHERE):
            await G.record_failure("a@x.com", f"203.0.113.{i + 20}")
        assert await G.locked_for("a@x.com", "198.51.100.7") > 0

    asyncio.run(go())


def test_a_form_cannot_be_used_to_mail_bomb_someone():
    from src.modules.apps import forms

    forms._hits.clear()
    assert sum(forms.may_confirm("f", "victim@x.com", f"203.0.113.{i}") for i in range(20)) == 2
    assert sum(forms.may_confirm(f"f{i}", f"p{i}@x.com", "203.0.113.9") for i in range(40)) == 20


@pytest.mark.asyncio
async def test_a_shop_customer_writing_normally_is_never_slowed(monkeypatch):
    from src.modules.apps import shop_desk
    from src.modules.telegram import storefront_chat as C

    said = []

    async def reply(text):
        said.append(text)

    blocked = {"yes": False}

    async def is_blocked(*_a):
        return blocked["yes"]

    monkeypatch.setattr(shop_desk, "is_blocked", is_blocked)
    now = [1000.0]
    monkeypatch.setattr(abuse.time, "time", lambda: now[0])
    update = SimpleNamespace(effective_chat=SimpleNamespace(id=5), effective_message=SimpleNamespace(reply_text=reply))
    for _ in range(60):  # a message every ten seconds for ten minutes
        assert await C.admitted(update, SimpleNamespace(id="a"), "text")
        now[0] += 10
    assert said == []
    got = [await C.admitted(update, SimpleNamespace(id="a"), "text") for _ in range(50)]
    assert not all(got) and len(said) == 1  # told once
    blocked["yes"] = True
    now[0] += 90000
    assert not await C.admitted(update, SimpleNamespace(id="a"), "text") and len(said) == 1
