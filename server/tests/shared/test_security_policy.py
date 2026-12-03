"""Organization sign-in policy: cleaning, networks, strictest-of, and enforcement on a request."""

import time
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from src.shared import security_policy as SP


def test_clean_bounds_and_networks():
    assert SP.clean({"require_two_step": 1, "session_hours": 8, "ip_allowlist": ["10.0.0.0/8", " 203.0.113.7 ", ""]}) == {
        "require_two_step": True, "session_hours": 8, "ip_allowlist": ["10.0.0.0/8", "203.0.113.7/32"]}
    for bad in ({"session_hours": 0.5}, {"idle_minutes": 1}, {"ip_allowlist": ["not-an-ip"]}):
        with pytest.raises(ValueError):
            SP.clean(bad)


def test_networks_and_strictest():
    assert SP.ip_allowed("10.1.2.3", ["10.0.0.0/8"]) and not SP.ip_allowed("8.8.8.8", ["10.0.0.0/8"])
    assert SP.ip_allowed("8.8.8.8", [])
    s = SP.strictest([{"session_hours": 12, "ip_allowlist": ["10.0.0.0/8"]}, {"session_hours": 8, "require_two_step": True}])
    assert s == {"require_two_step": True, "session_hours": 8, "ip_allowlists": [["10.0.0.0/8"]]}


def _request(path="/api/charts", org=None, ip="10.0.0.5"):
    return SimpleNamespace(headers={"x-organization-id": org} if org else {}, query_params={},
                           url=SimpleNamespace(path=path), client=SimpleNamespace(host=ip))


@pytest.mark.asyncio
async def test_enforcement(monkeypatch):
    info = {"orgs": {"o1": {"require_two_step": True, "session_hours": 1, "ip_allowlist": ["10.0.0.0/8"]}},
            "two_step": False, "password": True}

    async def policies(user_id):
        return info

    monkeypatch.setattr(SP, "_policies_for", policies)
    monkeypatch.setattr("src.core.middleware.client_ip", lambda r: r.client.host)
    now = time.time()
    with pytest.raises(HTTPException) as e:  # no two-step sign-in yet: only set-up screens answer
        await SP.enforce(_request(), {"sub": "u1", "iat": now})
    assert e.value.detail["error"] == "two_step_required"
    await SP.enforce(_request("/auth/2fa/enroll/start"), {"sub": "u1", "iat": now})  # allowed
    with pytest.raises(HTTPException) as e:
        await SP.enforce(_request(ip="8.8.8.8"), {"sub": "u1", "iat": now})
    assert e.value.detail["error"] == "ip_not_allowed"
    info["two_step"] = True
    with pytest.raises(HTTPException) as e:
        await SP.enforce(_request(), {"sub": "u1", "iat": now - 7200})
    assert e.value.detail["error"] == "session_expired"
    await SP.enforce(_request(), {"sub": "u1", "iat": now})  # within policy
    info["password"], info["two_step"] = False, False  # single sign-on: their provider does two-step
    await SP.enforce(_request(), {"sub": "u1", "iat": now})
    await SP.enforce(_request(), {"sub": "u1", "iat": now - 7200, "amr": ["api_key"]})  # machine sessions skip time limits


@pytest.mark.asyncio
async def test_suspended_member_is_refused_but_can_sign_out(monkeypatch):
    async def info(_):
        return {"orgs": {}, "two_step": True, "password": True, "suspended": ["org-a"], "member_of": ["org-b"]}

    monkeypatch.setattr(SP, "_policies_for", info)
    with pytest.raises(HTTPException) as e:
        await SP.enforce(_request(org="org-a"), {"id": "u1"})
    assert e.value.detail["error"] == "account_suspended"
    await SP.enforce(_request(org="org-b"), {"id": "u1"})  # still a member elsewhere
    await SP.enforce(_request(path="/auth/logout", org="org-a"), {"id": "u1"})


def test_the_request_carries_the_organization_it_is_for():
    """Every route reads one organization: the one asked for when the person belongs to it, else their only
    one; never one they don't belong to, and no guess among several."""
    from src.shared.security_policy import _record_organization

    def pick(wanted, member_of, **payload):
        _record_organization(payload, wanted, member_of)
        return payload.get("organization_id")

    assert pick("o2", ["o1", "o2"]) == "o2"
    assert pick(None, ["o1"]) == "o1"
    assert pick(None, ["o1", "o2"]) is None
    assert pick("o9", ["o1"]) is None  # asked for another organization: not theirs
    assert pick(None, ["o1", "o2"], org="o1") == "o1"  # an agent run's organization
    assert pick("o2", ["o1", "o2"], organization_id="o1") == "o1"  # a verified claim stays
