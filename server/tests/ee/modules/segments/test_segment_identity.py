import os
import pickle
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pandas as pd
import pytest

from src.modules.segments import fitting, matching, service as S


def _artifact(names):
    return pickle.dumps({"extra": {"segments": [{"id": i, "name": n} for i, n in enumerate(names)]}})


def test_flipped_ids_and_changed_k_keep_only_clear_matches():
    previous = {"artifact": _artifact(["Low", "High"]),
                "segments": [{"key": "g1", "name": "Low", "color": "blue"},
                             {"key": "g2", "name": "My VIPs", "color": "green"}]}
    names = ["Higher", "Lower", "New"]
    result = {"members": pd.DataFrame({"key": list("abcdef"), "segment": ["g2", "g2", "g1", "g1", "g3", "g3"]}),
              "segments": [{"key": f"g{i+1}", "name": n} for i, n in enumerate(names)], "artifact": _artifact(names)}
    matching.align(result, dict(zip("abcdef", ["g1", "g1", "g2", "g2", "g1", "g2"])), ["g7"], previous)
    first, second, third = result["segments"]
    assert first == {"key": "g2", "name": "My VIPs", "color": "green", "auto_name": "Higher"}
    assert second["name"] == "Lower" and second["color"] == "blue"
    assert third["key"] == "g8"
    assert result["members"].segment.tolist() == ["g1", "g1", "g2", "g2", "g8", "g8"]
    art = pickle.loads(result["artifact"])
    assert [matching.group_key(art, i) for i in range(3)] == ["g2", "g1", "g8"]
    assert matching.group_key({}, 2) == "g3"


@pytest.mark.asyncio
async def test_spawned_fit_and_readable_error():
    assert await S._fit(os.getpid) != os.getpid()
    with pytest.raises(S.SegmentError, match="needs at least"):
        await S._fit(fitting.train, pd.DataFrame({"a": [1]}), ["a"], 2)
    df = pd.DataFrame({"a": range(60)})
    rules = await S._fit(S.E.rules_from_groups, df, ["g8"] * 30 + ["g2"] * 30, ["a"])
    assert {r["name"] for r in rules} == {"g8", "g2"}


@pytest.mark.asyncio
@pytest.mark.parametrize("method", ["ml", "rules"])
async def test_labels_only_do_not_recompute(monkeypatch, method):
    row = SimpleNamespace(method=method, config={}, key_column="id",
                          segments=[{"key": "g1", "name": "Old", "color": "blue",
                                     "conditions": [{"column": "spend", "op": "gt", "value": 10}]}])
    monkeypatch.setattr(S, "async_session", MagicMock())
    monkeypatch.setattr(S, "_get", AsyncMock(return_value=row))
    monkeypatch.setattr(S, "get", AsyncMock())
    monkeypatch.setattr(S, "refresh", AsyncMock())
    await S.update(None, "id", {"segments": [{"key": "g1", "name": "New", "color": "green"}]})
    assert row.segments[0]["name"] == "New"
    assert row.segments[0]["conditions"][0]["value"] == 10
    S.refresh.assert_not_awaited()


@pytest.mark.asyncio
async def test_preview_fit_and_rescore_with_persisted_mapping(monkeypatch):
    frame = pd.DataFrame({"id": range(200), "spend": [i % 10 + 100 * (i % 2) for i in range(200)]})
    monkeypatch.setattr(S, "_frame_for", AsyncMock(return_value=(frame, "id", {})))
    body = {"method": "ml", "table": "customers", "key_column": "id", "data_source_id": "ds",
            "config": {"features": ["spend"], "k": 2}}
    preview = await S.preview(None, body)
    assert len(preview["segments"]) == 2 and preview["member_count"] == 200
    result = await S.compute(None, body, train=True)
    matching.align(result, {}, ["g5"], {"segments": []})
    body.update(artifact=result["artifact"], segments=result["segments"])
    scored = await S.compute(None, body)
    assert set(scored["members"].segment) == {"g6", "g7"}
    assert scored["members"].equals(result["members"])


async def test_segments_read_every_member_not_the_first_ten_thousand(monkeypatch):
    from types import SimpleNamespace

    from src.modules.segments import service as S

    asked = []

    async def run_sql(_caller, _source, _sql, max_rows=None):
        asked.append(max_rows)
        return {"columns": ["id", "x"], "rows": [{"id": 1, "x": 2}]}

    async def source(*_a):
        return {}

    monkeypatch.setattr(S, "run_sql", run_sql)
    monkeypatch.setattr(S, "load_source_for", source)
    monkeypatch.setattr(S.E, "prepare_aggregates", lambda rows: rows)
    seg = {"data_source_id": "s", "table_name": "t", "key_column": "id", "config": {"date": "d"}}
    await S._columns(SimpleNamespace(), seg, ["x"])
    await S._aggregates(SimpleNamespace(), seg)
    assert asked == [S.MAX_MEMBERS, S.MAX_MEMBERS]


def test_the_project_can_come_from_the_address_or_the_header(monkeypatch):
    from fastapi import FastAPI, Request
    from fastapi.testclient import TestClient

    from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
    from src.modules.segments import router as R

    async def caller(_token, _org, project, _need):
        return SimpleNamespace(project_id=project or "none")

    async def list_all(who):
        return [who.project_id]

    async def signed_in(_self, request: Request):
        return {}

    monkeypatch.setattr(JWTCookieBearer, "__call__", signed_in)
    monkeypatch.setattr(R, "_caller", caller)
    monkeypatch.setattr(S, "list_all", list_all)
    app = FastAPI()
    app.include_router(R.router, prefix="/api/segments")
    client = TestClient(app)
    assert client.get("/api/segments?project_id=p1").json() == {"segmentations": ["p1"]}
    assert client.get("/api/segments?project_id=p1", headers={"X-Project-Id": "p2"}).json() == {"segmentations": ["p2"]}
    assert client.get("/api/segments").json() == {"segmentations": ["none"]}


@pytest.mark.asyncio
async def test_without_a_project_only_permitted_projects_are_seen(monkeypatch):
    from dataclasses import replace

    from fastapi import HTTPException

    from src.core import tool_access
    from src.modules.data.services import governed_sql
    from src.modules.segments import router as R

    caller = governed_sql.Caller(user_id="u", organization_id="o", project_id=None, payload={})

    async def allowed(who, _need):
        return who.project_id in (None, "mine")  # an organization role, and one of its projects

    async def resolve(who, _db, _org):
        return who

    async def project_of(_who, seg_id):
        return {"a": "mine", "b": "theirs"}.get(seg_id)

    async def list_all(_who):
        return [{"id": "a", "project_id": "mine"}, {"id": "b", "project_id": "theirs"}]

    class Db:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

    monkeypatch.setattr(tool_access, "has_permission", allowed)
    monkeypatch.setattr(governed_sql, "caller_from_token", lambda _t, project=None: replace(caller, project_id=project))
    monkeypatch.setattr(governed_sql, "resolve_organization", resolve)
    monkeypatch.setattr("src.db.session.async_session", lambda: Db())
    monkeypatch.setattr(S, "project_of", project_of)
    monkeypatch.setattr(S, "list_all", list_all)
    assert [s["id"] for s in (await R.list_segmentations({}, None, None))["segmentations"]] == ["a"]
    assert (await R._caller({}, None, None, R.VIEW, "a")).project_id == "mine"
    for seg, status in (("b", 403), ("gone", 404)):
        with pytest.raises(HTTPException) as refused:
            await R._caller({}, None, None, R.VIEW, seg)
        assert refused.value.status_code == status
