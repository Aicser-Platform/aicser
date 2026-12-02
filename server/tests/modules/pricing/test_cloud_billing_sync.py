"""Cloud billing sync: each organization's paid plan is mirrored to the license server."""

import json
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest

from src.modules.pricing import cloud_billing_sync as billing

NOW = datetime.now(timezone.utc)


def _row(slug="team", status="active", provider="stripe", ends_at=NOW + timedelta(days=30), **sub_overrides):
    org = SimpleNamespace(id=uuid.uuid4(), name="DataTicon")
    sub = SimpleNamespace(status=status, provider=provider, ends_at=ends_at, trial_ends_at=None,
                          period_starts_at=NOW - timedelta(days=1), created_at=NOW - timedelta(days=90))
    for key, value in sub_overrides.items():
        setattr(sub, key, value)
    return sub, SimpleNamespace(slug=slug), org


def test_paid_team_is_sent_as_team():
    payload = billing.build_payload(*_row())
    assert payload["plan"] == "team" and payload["status"] == "active"
    assert payload["provider"] == "stripe" and payload["name"] == "DataTicon"
    assert payload["ends_at"].startswith(str((NOW + timedelta(days=30)).date()))


def test_free_sandbox_and_lapsed_plans_are_sent_as_free():
    assert billing.build_payload(*_row(slug="free", ends_at=None))["plan"] == "free"
    assert billing.build_payload(*_row(slug="sandbox", ends_at=None))["plan"] == "free"
    lapsed = _row(status="canceled", ends_at=NOW - timedelta(days=1))
    assert billing.build_payload(*lapsed)["plan"] == "free"


def test_trial_ends_when_the_trial_does():
    ends = NOW + timedelta(days=10)
    payload = billing.build_payload(*_row(status="trialing", provider="internal", ends_at=None, trial_ends_at=ends))
    assert payload["status"] == "trialing" and payload["plan"] == "team"
    assert payload["ends_at"] == ends.isoformat()


@pytest.mark.asyncio
async def test_push_rows_puts_each_org_and_counts_failures():
    good, bad = _row(), _row()
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path, json.loads(request.content)))
        return httpx.Response(500 if str(bad[2].id) in request.url.path else 200, json=None)

    async with httpx.AsyncClient(base_url="http://license", transport=httpx.MockTransport(handler)) as http:
        result = await billing.push_rows(http, [good, bad])
    assert result["synced"] == 1 and result["failed"] == 1
    assert ("PUT", f"/api/v1/service/organizations/{good[2].id}/billing") in [(m, p) for m, p, _ in seen]


def test_commit_hook_collects_written_subscriptions_and_mark_changed(monkeypatch):
    monkeypatch.setattr(billing, "enabled", lambda: True)
    session = SimpleNamespace(info={}, new=[SimpleNamespace(__tablename__="organization_subscriptions",
                                                             organization_id="org-1")],
                              dirty=[SimpleNamespace(__tablename__="users", organization_id="x")])
    billing._collect(session, None)
    billing.mark_changed(SimpleNamespace(sync_session=session), "org-2")
    assert session.info[billing._PENDING_KEY] == {"org-1", "org-2"}
    billing._after_rollback(session)
    assert billing._PENDING_KEY not in session.info
