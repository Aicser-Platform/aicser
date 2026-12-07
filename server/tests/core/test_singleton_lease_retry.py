"""A container-wide job whose lease is still held by a replaced container starts once that lease expires."""

import asyncio

import pytest

from src.core import lifespan as L


@pytest.mark.asyncio
async def test_a_held_lease_is_retried_until_it_frees_then_the_job_starts_once(monkeypatch):
    answers = iter([False, False, True])
    started = []

    monkeypatch.setattr(L, "_try_acquire_singleton_lease", lambda name: next(answers))
    monkeypatch.setattr(L, "_SINGLETON_LEASE_RENEW_SECONDS", 0)

    async def heartbeat(name):
        return None

    monkeypatch.setattr(L, "_singleton_lease_heartbeat", heartbeat)

    async def job():
        started.append(1)

    await L._run_singleton("telegram_bot", job, "Telegram bot")
    assert started == []
    for _ in range(20):
        await asyncio.sleep(0)
    assert started == [1]


@pytest.mark.asyncio
async def test_a_free_lease_starts_the_job_right_away(monkeypatch):
    monkeypatch.setattr(L, "_try_acquire_singleton_lease", lambda name: True)

    async def heartbeat(name):
        return None

    monkeypatch.setattr(L, "_singleton_lease_heartbeat", heartbeat)
    started = []

    async def job():
        started.append(1)

    await L._run_singleton("trial_jobs", job, "Trial jobs")
    assert started == [1]
