"""A trial kept with another sign-in: the ticket also rides in a browser cookie, for a sign-up confirmed
from an email link in another tab."""

import pytest
from fastapi import HTTPException
from starlette.requests import Request
from starlette.responses import Response

from src.modules.sandbox.router import CLAIM_COOKIE, KEEP_COOKIE, TicketBody, _forget_claim, _held_ticket


def _request(cookie: str = "") -> Request:
    headers = [(b"cookie", cookie.encode())] if cookie else []
    return Request({"type": "http", "method": "POST", "path": "/sandbox/claim", "headers": headers})


def test_the_tab_ticket_wins_then_the_browser_cookie_and_nothing_else():
    tab, browser = "t" * 43, "b" * 43
    assert _held_ticket(TicketBody(ticket=tab), _request(f"{CLAIM_COOKIE}={browser}")) == tab
    assert _held_ticket(TicketBody(), _request(f"{CLAIM_COOKIE}={browser}")) == browser
    with pytest.raises(HTTPException) as missing:
        _held_ticket(TicketBody(), _request())
    assert missing.value.detail["code"] == "no_ticket"
    with pytest.raises(HTTPException):
        _held_ticket(TicketBody(), _request(f"{CLAIM_COOKIE}=bad;ticket"))


def test_keeping_or_going_back_clears_both_cookies():
    response = Response()
    _forget_claim(response)
    cleared = [v.decode() for k, v in response.raw_headers if k == b"set-cookie"]
    assert any(c.startswith(f"{CLAIM_COOKIE}=") and "Path=/api/sandbox" in c and "Max-Age=0" in c for c in cleared)
    assert any(c.startswith(f"{KEEP_COOKIE}=") and "Path=/" in c and "Max-Age=0" in c for c in cleared)
