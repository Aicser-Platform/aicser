"""Repeated failed sign-ins lock the account for a while, counted by email (registered or not)."""
import asyncio

from src.shared import login_guard as G


def run(c):
    return asyncio.run(c)


def test_locks_after_the_limit_and_success_resets(monkeypatch):
    monkeypatch.setattr(G, "_redis", lambda: None)
    G._local.clear()
    for _ in range(G.MAX_FAILURES - 1):
        assert run(G.record_failure("A@x.com")) is False
    assert run(G.locked_for("a@x.com")) == 0
    assert run(G.record_failure("a@x.com")) is True
    assert run(G.locked_for(" A@X.com ")) > 0  # same account however it is typed


def test_a_good_sign_in_clears_the_count(monkeypatch):
    monkeypatch.setattr(G, "_redis", lambda: None)
    G._local.clear()
    for _ in range(G.MAX_FAILURES - 1):
        run(G.record_failure("b@x.com"))
    run(G.clear("b@x.com"))
    assert run(G.record_failure("b@x.com")) is False


def test_old_failures_fall_out_of_the_window(monkeypatch):
    monkeypatch.setattr(G, "_redis", lambda: None)
    G._local.clear()
    now = [1000.0]
    monkeypatch.setattr(G.time, "time", lambda: now[0])
    for _ in range(G.MAX_FAILURES - 1):
        run(G.record_failure("c@x.com"))
    now[0] += G.WINDOW_S + 1
    assert run(G.record_failure("c@x.com")) is False
