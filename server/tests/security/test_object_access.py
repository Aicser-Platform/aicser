"""Objects reached by id are reached only by people who may: found by a sweep of every route (2026-11-25)."""

import inspect
import re
import types
import uuid

import pytest
from fastapi import HTTPException

from src.core.route_catalog import api_routes

# Routes open on purpose: they authenticate by their own means (a signed link or webhook, a bearer secret, OAuth) or
# answer the same to everyone.
_OPEN = re.compile(
    r"^(/health|/ready|/metrics|/|/auth/|/api/auth|/authentication/|/oauth/|/\.well-known/|/mcp|/scim|/api/scim|.*/scim/|.*/webhook|.*/webhooks/|"
    r".*/public|.*/sandbox/|.*/embed|.*/onboarding/|.*/pricing/|.*/push/key|.*/share-links/open/|.*/links/\{slug\}/open|.*/remote/|"
    r".*/signing-guest/|.*/inbound/|.*/media/|.*/uploads?/|.*/client-error|.*/callback|.*/connectors/oauth/|.*/invitations/|"
    r".*/sample-data/|.*/schema/generate|.*/devices/policy-key|.*/fonts/|.*/shares/v1/|.*/mlops/models/|.*/notebook-runs/|.*/drives/download/|"
    r".*/dav|.*/telegram/|.*/slack/|.*/teams/|.*/iceberg|.*/v1/|.*/rbac/health|.*/ai/health|.*/api/ai/reports/|.*/reports/)")
_AUTH = re.compile(r"JWT|current_user|user_id|auth|payload|require|permission|token|principal|caller|bearer|api_key|member|admin|rbac|check", re.I)


def _dependencies(d, out):
    for x in d.dependencies:
        out.append(getattr(x.call, "__name__", None) or type(x.call).__name__)
        _dependencies(x, out)
    return out


def test_no_route_is_open_by_accident():
    from src.main import app

    inner = getattr(app, "other_asgi_app", app)
    open_routes = sorted({r.path for r in api_routes(inner) if not any(_AUTH.search(n or "") for n in _dependencies(r.dependant, []))
                          and not _OPEN.match(r.path)})
    assert not open_routes, "Routes anyone can call without signing in (add a sign-in, or list them in _OPEN with why):\n  " + "\n  ".join(open_routes)


async def test_a_chart_is_only_read_by_whoever_made_it(monkeypatch):
    from src.modules.charts import router as R

    owner = uuid.uuid4()

    async def chart(_id):
        return types.SimpleNamespace(user_id=owner, result={"secret": 1})

    monkeypatch.setattr(R.service, "get", chart)
    assert (await R.get("c1", {"id": str(owner)})).result
    for other in ({"id": str(uuid.uuid4())}, {"id": ""}, {}):
        with pytest.raises(HTTPException) as e:
            await R.get("c1", other)
        assert e.value.status_code == 404


@pytest.mark.parametrize("name", ["generate_yaml_schema", "get_schema_for_verification", "update_schema_from_verification", "export_schema"])
async def test_a_data_sources_schema_needs_access_to_it(monkeypatch, name):
    from src.modules.data import router as R

    asked = []

    async def refuse(db, user_id, data_source_id, permission, **_):
        from src.modules.data.services import data_source_access_service as A

        assert permission in (A.DATA_SOURCE_PERMISSION_VIEW, A.DATA_SOURCE_PERMISSION_EDIT)
        asked.append((user_id, data_source_id))
        raise HTTPException(status_code=403)

    monkeypatch.setattr(R, "_require_data_source_permission", refuse)
    fn = getattr(R, name)
    kwargs = {"current_token": {"id": "u1"}, "db": None}
    kwargs["request" if name == "generate_yaml_schema" else "data_source_id"] = {"data_source_id": "ds1"} if name == "generate_yaml_schema" else "ds1"
    if "request" in inspect.signature(fn).parameters and "request" not in kwargs:
        kwargs["request"] = {}
    with pytest.raises(HTTPException) as e:
        await fn(**kwargs)
    assert e.value.status_code == 403 and asked == [("u1", "ds1")]


async def test_a_job_shows_its_state_never_its_result():
    from src.shared.jobs import client

    assert '"result"' not in inspect.getsource(client.get_job_status)


@pytest.mark.parametrize("path,saas,ok", [
    ("/lakehouse/polaris/namespaces", True, False), ("/lakehouse/iceberg/read/a/b", True, False), ("/catalog/datahub/import/x", True, False),
    ("/bi/powerbi/import-status/1", True, False), ("/bi/powerbi/export/1", True, True), ("/lakehouse/tables", True, True),
    ("/lakehouse/polaris/namespaces", False, True)])
async def test_installation_wide_systems_arent_served_where_organizations_share_it(monkeypatch, path, saas, ok):
    from src.core import deployment_mode
    from src.core.installation_only import installation_only

    monkeypatch.setattr(deployment_mode, "is_saas_deployment", lambda: saas)
    request = types.SimpleNamespace(url=types.SimpleNamespace(path=path))
    if ok:
        await installation_only(request)
    else:
        with pytest.raises(HTTPException):
            await installation_only(request)
