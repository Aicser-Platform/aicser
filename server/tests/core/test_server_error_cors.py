"""A crash's answer must be readable by the app's own origins, and by no other."""

import pytest
from starlette.requests import Request

from src import main


@pytest.mark.asyncio
@pytest.mark.parametrize("origin, allowed", [("http://localhost:3001", True), ("https://other.example", False)])
async def test_a_server_error_reaches_allowed_origins_only(monkeypatch, origin, allowed):
    monkeypatch.setattr(main, "allowed_origins", ["http://localhost:3001"])
    request = Request({"type": "http", "method": "GET", "path": "/x", "query_string": b"", "headers": [(b"origin", origin.encode())]})
    res = await main.exception_handler(request, RuntimeError("boom"))
    assert res.status_code == 500
    assert res.headers.get("access-control-allow-origin") == (origin if allowed else None)
