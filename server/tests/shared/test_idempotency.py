"""Idempotency keys (src/shared/middleware/idempotency.py): a change sent twice happens once."""

import asyncio

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.shared.middleware import idempotency as I


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(I, "STORE", I._Store())
    monkeypatch.setattr(I._Store, "_redis", lambda self: None)
    app = FastAPI()
    app.state.count = 0

    @app.post("/orders")
    async def create(body: dict):
        app.state.count += 1
        return {"n": app.state.count, "got": body}

    @app.post("/boom")
    async def boom():
        app.state.count += 1
        raise RuntimeError("down")

    app.add_middleware(I.IdempotencyMiddleware)
    return TestClient(app, raise_server_exceptions=False), app


AUTH = {"Authorization": "Bearer abc"}


def test_same_key_runs_once_and_replays(client):
    c, app = client
    h = {**AUTH, "Idempotency-Key": "k1"}
    first = c.post("/orders", json={"x": 1}, headers=h)
    again = c.post("/orders", json={"x": 1}, headers=h)
    assert first.json() == again.json() == {"n": 1, "got": {"x": 1}}
    assert again.headers.get("idempotent-replayed") == "true" and app.state.count == 1


def test_other_key_other_session_and_no_key_run(client):
    c, app = client
    c.post("/orders", json={}, headers={**AUTH, "Idempotency-Key": "k"})
    c.post("/orders", json={}, headers={**AUTH, "Idempotency-Key": "k2"})
    c.post("/orders", json={}, headers={"Authorization": "Bearer other", "Idempotency-Key": "k"})
    c.post("/orders", json={}, headers=AUTH)
    assert app.state.count == 4


def test_reused_key_with_another_body_is_refused(client):
    c, _ = client
    h = {**AUTH, "Idempotency-Key": "k3"}
    c.post("/orders", json={"x": 1}, headers=h)
    assert c.post("/orders", json={"x": 2}, headers=h).status_code == 422


def test_a_server_error_frees_the_key_for_a_retry(client):
    c, app = client
    h = {**AUTH, "Idempotency-Key": "k4"}
    assert c.post("/boom", headers=h).status_code == 500
    assert c.post("/boom", headers=h).status_code == 500
    assert app.state.count == 2


def test_running_key_is_held():
    s = I._Store()
    s._redis = lambda: None
    assert s.reserve("a", "x", 60) and not s.reserve("a", "y", 60)
