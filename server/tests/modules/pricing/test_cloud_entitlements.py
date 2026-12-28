"""Plans granted in the license server's admin panel unlock features in Aicser Cloud."""

import time
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from src.modules.pricing import cloud_entitlements as ce
from src.modules.pricing import feature_gate as fg

ORG = "11111111-2222-3333-4444-555555555555"


@pytest.fixture(autouse=True)
def on(monkeypatch):
    monkeypatch.setattr(ce.settings, "CLOUD_USER_SYNC_ENABLED", True, raising=False)
    monkeypatch.setattr(ce.settings, "LICENSE_ADMIN_TOKEN", "token")
    monkeypatch.setattr(ce, "is_self_host_deployment", lambda: False)
    ce.clear_cache()
    yield
    ce.clear_cache()


def _serve(monkeypatch, handler):
    calls = []
    real = httpx.AsyncClient

    def client(**kwargs):
        def wrapped(request):
            calls.append(request)
            return handler(request)
        return real(transport=httpx.MockTransport(wrapped), **kwargs)

    monkeypatch.setattr(ce.httpx, "AsyncClient", client)
    return calls


def _body(tier="pro", status="active"):
    return {"status": status, "tier": tier, "source": "comp", "ends_at": "2027-01-27T00:00:00Z", "via": "user",
            "plan_code": "pro", "refresh_after": "2099-01-01T00:00:00Z"}


@pytest.mark.asyncio
async def test_a_grant_is_read_once_and_cached(monkeypatch):
    calls = _serve(monkeypatch, lambda r: httpx.Response(200, json=_body()))
    first = await ce.granted_plan(ORG)
    second = await ce.granted_plan(ORG)
    assert first.tier == "pro" and second is first and len(calls) == 1
    assert calls[0].url.path == f"/api/v1/service/entitlements/organizations/{ORG}"
    assert calls[0].headers["authorization"] == "Bearer token"
    assert first.as_dict()["source"] == "comp"


@pytest.mark.asyncio
async def test_no_grant_and_non_grantable_tiers_are_none(monkeypatch):
    _serve(monkeypatch, lambda r: httpx.Response(200, json=_body(status="none", tier=None)))
    assert await ce.granted_plan(ORG) is None
    ce.clear_cache()
    _serve(monkeypatch, lambda r: httpx.Response(200, json=_body(tier="free")))
    assert await ce.granted_plan(ORG) is None


@pytest.mark.asyncio
async def test_an_outage_keeps_a_known_grant_then_falls_back(monkeypatch):
    _serve(monkeypatch, lambda r: httpx.Response(200, json=_body()))
    await ce.granted_plan(ORG)
    ce._cache[ORG].refresh_at = 0  # due for a refresh
    _serve(monkeypatch, lambda r: httpx.Response(503))
    assert (await ce.granted_plan(ORG)).tier == "pro"  # stale but still usable

    ce._cache[ORG].refresh_at = ce._cache[ORG].usable_until = 0
    assert await ce.granted_plan(ORG) is None  # too old: back to the paid plan
    ce.clear_cache()
    assert await ce.granted_plan(ORG) is None  # never known: nothing granted


@pytest.mark.asyncio
async def test_off_or_self_host_never_calls_out(monkeypatch):
    calls = _serve(monkeypatch, lambda r: httpx.Response(200, json=_body()))
    monkeypatch.setattr(ce.settings, "CLOUD_USER_SYNC_ENABLED", False, raising=False)
    assert await ce.granted_plan(ORG) is None
    monkeypatch.setattr(ce.settings, "CLOUD_USER_SYNC_ENABLED", True, raising=False)
    monkeypatch.setattr(ce, "is_self_host_deployment", lambda: True)
    assert await ce.granted_plan(ORG) is None
    assert calls == []


@pytest.mark.asyncio
@pytest.mark.parametrize("billed, granted, expected", [
    ("free", "pro", "pro"), ("pro", "team", "team"), ("team", "pro", "team"),
    ("enterprise", "team", "enterprise"), ("sandbox", "pro", "sandbox"),
])
async def test_the_higher_plan_wins(monkeypatch, billed, granted, expected):
    monkeypatch.setattr(fg, "is_self_host_deployment", lambda: False)
    billing = AsyncMock(return_value=(billed, {"alerts": False}, {"lakehouse": True}))
    grant = ce.Grant(tier=granted, refresh_at=time.monotonic() + 60)
    with patch.object(fg, "_resolve_billing_plan_and_addons", billing), \
            patch.object(ce, "granted_plan", AsyncMock(return_value=grant)):
        slug, feats, addons = await fg._resolve_org_plan_and_addons(ORG, None)
    assert slug == expected and addons == {"lakehouse": True}
    assert feats == ({} if expected != billed else {"alerts": False})


@pytest.mark.asyncio
async def test_limits_follow_the_grant(monkeypatch):
    monkeypatch.setattr(fg, "is_self_host_deployment", lambda: False)
    with patch.object(fg, "_fetch_active_subscription", AsyncMock(return_value=None)), \
            patch.object(ce, "granted_plan", AsyncMock(return_value=ce.Grant(tier="team"))):
        assert await fg.get_organization_plan(ORG, None) == "team"
    with patch.object(fg, "_fetch_active_subscription", AsyncMock(return_value=None)), \
            patch.object(ce, "granted_plan", AsyncMock(return_value=None)):
        assert await fg.get_organization_plan(ORG, None) is None


@pytest.mark.asyncio
@pytest.mark.parametrize("billed, granted, expected, credits", [
    ("free", "team", "team", 900), ("team", "pro", "team", 900), ("free", None, "free", 100),
])
async def test_credits_and_quotas_follow_the_grant(monkeypatch, billed, granted, expected, credits):
    from src.modules.pricing import usage_tracker as ut
    from src.modules.pricing.plans import get_plan_limits

    monkeypatch.setattr(ut, "is_self_host_deployment", lambda: False)
    monkeypatch.setattr(ut, "granted_plan", AsyncMock(return_value=ce.Grant(tier=granted) if granted else None))
    db = AsyncMock()
    db.execute.side_effect = [MagicMock(first=lambda: (billed, get_plan_limits(billed))),
                              MagicMock(scalar_one_or_none=lambda: get_plan_limits(expected))]
    slug, limits = await ut._get_effective_plan_limits(ORG, db)
    assert slug == expected and limits["ai_credits_limit"] == credits
    assert limits["max_data_sources"] == get_plan_limits(expected)["max_data_sources"]


@pytest.mark.asyncio
async def test_a_new_grant_is_noticed_within_a_minute(monkeypatch):
    _serve(monkeypatch, lambda r: httpx.Response(200, json=_body(status="none", tier=None)))
    await ce.granted_plan(ORG)
    assert ce._cache[ORG].refresh_at <= time.monotonic() + ce.NO_GRANT_REFRESH_SECONDS
