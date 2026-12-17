"""Cloud user sync: users and their organizations are pushed to the license server."""

import json
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from src.modules.pricing import cloud_user_sync as sync


def _user(**overrides):
    values = dict(id=uuid.uuid4(), user_id=uuid.uuid4(), email="Ann@Example.com", first_name="Ann", last_name="Lee",
                  username="ann", status="active", is_active=True, is_deleted=False, deleted_at=None, updated_at=None)
    values.update(overrides)
    return SimpleNamespace(**values)


class _Db:
    def __init__(self, rows=(), live=()):
        self.rows, self.live = list(rows), list(live)

    async def execute(self, _stmt):
        result = MagicMock()
        result.all.return_value = list(self.rows)
        result.scalars.return_value.all.return_value = list(self.live)
        return result


def _http(handler):
    return httpx.AsyncClient(base_url="https://license.test", transport=httpx.MockTransport(handler))


def test_ref_prefers_the_auth_provider_id():
    user = _user()
    assert sync.cloud_user_ref(user) == str(user.user_id)
    assert sync.cloud_user_ref(_user(user_id=None, id=user.id)) == str(user.id)


def test_payload_cleans_and_maps_fields():
    payload = sync.build_payload(_user(first_name="Ann\n", status="banned"), [{"ref": "o", "name": "O", "role": "member"}] * 60)
    assert payload["email"] == "ann@example.com"
    assert payload["name"] == "Ann Lee"
    assert payload["status"] == "disabled"
    assert len(payload["organizations"]) == sync.MAX_ORGANIZATIONS
    assert "email" not in sync.build_payload(_user(email=None), [])


@pytest.mark.asyncio
async def test_memberships_match_either_id_and_keep_the_strongest_role():
    user = _user()
    org = uuid.uuid4()
    rows = [(user.user_id, org, "Acme", "org_member"), (user.id, org, "Acme", "org_owner"),
            (user.user_id, uuid.uuid4(), "Beta", "analyst")]
    found = await sync._memberships(_Db(rows), [user])
    by_name = {m["name"]: m["role"] for m in found[sync.cloud_user_ref(user)]}
    assert by_name == {"Acme": "owner", "Beta": "member"}


@pytest.mark.asyncio
async def test_push_puts_active_users_and_deletes_deleted_ones():
    seen = []

    def handler(request):
        seen.append((request.method, request.url.path, json.loads(request.content) if request.content else None))
        return httpx.Response(404 if request.method == "DELETE" else 200, json={})

    active, gone = _user(), _user(is_deleted=True)
    result = sync.SyncResult()
    with patch.object(sync, "_memberships", AsyncMock(return_value={})):
        async with _http(handler) as http:
            await sync.push_users(_Db(), [active, gone], result, http)

    assert (result.synced, result.deleted, result.failed) == (1, 1, 0)
    methods = {(m, p) for m, p, _ in seen}
    assert ("PUT", f"/api/v1/service/cloud-users/{active.user_id}") in methods
    assert ("DELETE", f"/api/v1/service/cloud-users/{gone.user_id}") in methods
    put_body = next(b for m, _, b in seen if m == "PUT")
    assert put_body["organizations"] == [] and put_body["status"] == "active"


@pytest.mark.asyncio
async def test_one_failure_is_counted_and_a_bad_token_stops_the_run():
    bad = _user()

    def flaky(request):
        return httpx.Response(500 if str(bad.user_id) in request.url.path else 200, json={})

    result = sync.SyncResult()
    with patch.object(sync, "_memberships", AsyncMock(return_value={})):
        async with _http(flaky) as http:
            await sync.push_users(None, [bad, _user()], result, http)
    assert (result.synced, result.failed) == (1, 1)

    async def batches():
        yield [_user(), _user()]

    with patch.object(sync, "_memberships", AsyncMock(return_value={})), \
            patch.object(sync, "_client", lambda: _http(lambda request: httpx.Response(401))):
        stopped = await sync._run(None, batches())
    assert stopped.synced == 0 and "401" in stopped.errors[0]


@pytest.mark.asyncio
async def test_off_by_default(monkeypatch):
    monkeypatch.setattr(sync.settings, "CLOUD_USER_SYNC_ENABLED", False, raising=False)
    monkeypatch.setattr(sync.settings, "LICENSE_ADMIN_TOKEN", "token")
    assert "skipped" in await sync.sync_recent()
    monkeypatch.setattr(sync.settings, "CLOUD_USER_SYNC_ENABLED", True, raising=False)
    monkeypatch.setattr(sync.settings, "LICENSE_ADMIN_TOKEN", "")
    assert "skipped" in await sync.sync_all()


@pytest.mark.asyncio
async def test_a_person_with_two_rows_is_sent_once_and_not_deleted_while_one_lives():
    seen = []

    def handler(request):
        seen.append(request.method)
        return httpx.Response(200, json={})

    person = uuid.uuid4()
    live, old = _user(user_id=person), _user(user_id=person, is_deleted=True)
    elsewhere = _user(is_deleted=True)  # its live twin is in another batch
    result = sync.SyncResult()
    with patch.object(sync, "_memberships", AsyncMock(return_value={})):
        async with _http(handler) as http:
            await sync.push_users(_Db(live=[elsewhere.user_id]), [old, live, elsewhere], result, http)
    assert seen == ["PUT"] and (result.synced, result.deleted) == (1, 0)


@pytest.mark.parametrize("email", ["admin@localhost", "a b@example.com", "x@example.c"])
def test_an_email_the_license_server_would_refuse_is_left_out(email):
    """The license server answers 422 for these, which would drop the whole user from the sync."""
    assert "email" not in sync.build_payload(_user(email=email), [])


def test_a_normal_email_is_sent_lowercased():
    assert sync.build_payload(_user(email="Ann.Lee+x@Example.co.uk"), [])["email"] == "ann.lee+x@example.co.uk"


@pytest.mark.asyncio
async def test_worker_start_queues_one_full_sync(monkeypatch):
    from src.shared.jobs import worker

    redis = MagicMock(enqueue_job=AsyncMock())
    monkeypatch.setattr(sync, "enabled", lambda: True)
    await worker._queue_startup_cloud_sync({"redis": redis})
    redis.enqueue_job.assert_awaited_once_with("sync_cloud_users_all", _job_id="cloud_user_sync_startup")

    redis.enqueue_job.reset_mock()
    monkeypatch.setattr(sync, "enabled", lambda: False)
    await worker._queue_startup_cloud_sync({"redis": redis})
    redis.enqueue_job.assert_not_awaited()
