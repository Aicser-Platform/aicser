"""The headless browser gets no server secrets and reaches only what an export page needs."""

import os

import pytest

from src.shared import browser as B


class _Request:
    def __init__(self, url, nav=False):
        self.url, self._nav = url, nav

    def is_navigation_request(self):
        return self._nav


class _Route:
    def __init__(self, url, nav=False):
        self.request, self.did = _Request(url, nav), None

    async def continue_(self):
        self.did = "loaded"

    async def abort(self, *_):
        self.did = "refused"


class _Page:
    async def route(self, _pattern, handler):
        self.handler = handler


@pytest.mark.parametrize("url,nav,expected", [
    ("http://client:3000/embed/x", True, "loaded"), ("data:image/png;base64,x", False, "loaded"),
    ("https://tiles.example/1.png", False, "loaded"), ("https://tiles.example/", True, "refused"),
    ("https://inside.example/x", False, "refused"), ("http://tiles.example/1.png", False, "refused"),
    ("http://server:8000/api/users/me", False, "refused"), ("http://client:3001/", False, "refused"),
    ("file:///etc/passwd", True, "refused"), ("ws://client:3000/", False, "refused"),
])
async def test_pages_reach_only_the_frontend_and_public_https(monkeypatch, url, nav, expected):
    async def public(host):
        return host != "inside.example"

    monkeypatch.setattr(B, "_public", public)
    page = await B.guard(_Page(), allow="http://client:3000")
    route = _Route(url, nav)
    await page.handler(route)
    assert route.did == expected


async def test_the_browser_starts_without_the_servers_environment(monkeypatch):
    monkeypatch.setenv("SECRET_KEY", "must-not-leak")
    seen = {}

    class Chromium:
        executable_path = "/ms-playwright/chromium-1/chrome-linux64/chrome"

        async def launch(self, **kw):
            seen.update(kw)

    class Pw:
        chromium = Chromium()

    await B.launch_chromium(Pw())
    assert set(seen["env"]) <= set(B._KEEP_ENV) and "must-not-leak" not in str(seen)
    if seen.get("executable_path"):
        assert os.access(seen["executable_path"], os.X_OK) and "os_sandbox.py" in open(seen["executable_path"]).read()
