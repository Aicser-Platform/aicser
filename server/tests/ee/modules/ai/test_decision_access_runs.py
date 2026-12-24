from types import SimpleNamespace as Obj
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects import postgresql

from ee.modules.ai.decisions import tool_router as R, tool_service as T
from src.db import session
from src.modules.project.service import ProjectService

pytestmark = pytest.mark.asyncio


def _db(monkeypatch, *responses):
    factory = MagicMock()
    db = factory.return_value.__aenter__.return_value
    db.add = MagicMock()
    db.execute = AsyncMock(side_effect=[_result(x) for x in responses])
    monkeypatch.setattr(session, "async_session", factory)
    return db


def _result(rows):
    res = MagicMock()
    res.scalars.return_value.first.return_value = rows[0] if rows else None
    res.scalars.return_value.all.return_value = rows
    res.scalars.return_value.__iter__.return_value = rows
    return res


async def test_project_and_personal_scope(monkeypatch):
    who = {"user_id": str(uuid4()), "organization_id": str(uuid4())}
    d = Obj(project_id=uuid4(), organization_id=who["organization_id"], visibility="project", created_by=uuid4())
    monkeypatch.setattr(ProjectService, "get_user_projects", AsyncMock(return_value=([], 0)))
    monkeypatch.setattr(R, "require_permission", AsyncMock())
    with pytest.raises(HTTPException) as denied:
        await R._authorize(d, who)
    assert denied.value.status_code == 403
    d.visibility = "organization"
    await R._authorize(d, who)
    with pytest.raises(HTTPException):
        await R._authorize(d, who, write=True)
    who["projects"].add(str(d.project_id))
    await R._authorize(d, who, write=True)
    R.require_permission.assert_awaited_with(who["user_id"], "query:save", organization_id=d.organization_id,
                                             project_id=str(d.project_id))
    d.project_id = d.organization_id = who["organization_id"] = None
    with pytest.raises(HTTPException):
        await R._authorize(d, who)
    d.created_by = who["user_id"]
    await R._authorize(d, who)


async def test_results_recheck_before_limit(monkeypatch):
    r = Obj(created_by="owner", source_sql="select note", data_source_id="ds", text_columns=["note"])
    who = {"user_id": "other", "organization_id": "org"}
    monkeypatch.setattr(T, "load_rows", AsyncMock(return_value=[{"note": "public"}]))
    q = select(R.AIDecisionResult)
    filtered = await R._visible_results(q, r, who)
    compiled = filtered.offset(1).limit(1).compile(dialect=postgresql.dialect())
    assert str(compiled).index("ANY") < str(compiled).index("LIMIT")
    assert [T.text_key("public")] in compiled.params.values()
    T.load_rows.assert_awaited_once_with("other", "org", "ds", "select note")
    T.load_rows.side_effect = T.DecisionToolError("denied")
    with pytest.raises(HTTPException):
        await R._visible_results(q, r, who)
    who["user_id"] = "owner"
    assert await R._visible_results(q, r, who) is q


async def test_threshold_preserves_version(monkeypatch):
    d = Obj(name="Test", question_type="noul", instructions="Is it good?", criteria={}, threshold=.7,
            allow_raw_text=False, version=2)
    _db(monkeypatch)
    monkeypatch.setattr(R, "_caller", AsyncMock(return_value={}))
    monkeypatch.setattr(R, "_load_definition", AsyncMock(return_value=d))
    monkeypatch.setattr(R, "_def_out", lambda x: x)
    body = R.DefinitionIn(name=d.name, instructions=d.instructions, question_type="noul", threshold=.9)
    await R.update_definition("id", body, None)
    assert d.version == 2 and d.threshold == .9
    body.instructions = "Is it bad?"
    await R.update_definition("id", body, None)
    assert d.version == 3


async def test_reuse_keeps_review_and_rebands(monkeypatch):
    run = Obj(id=uuid4(), definition_id=uuid4(), definition_version=3)
    x = Obj(text_key="k", value="true", reviewed_value="false", reviewed_by=uuid4(), reviewed_at=object(),
            confidence=.8, source="llm")
    db = _db(monkeypatch, [x])
    pending = await T._reuse(db, run, [("k", "safe"), ("new", "other")], {"k": ("raw", 4)}, .9)
    assert pending == [("new", "other")]
    saved = db.add.call_args.args[0]
    assert saved.reviewed_value == "false" and saved.reviewed_by == x.reviewed_by and saved.reviewed_at == x.reviewed_at
    assert saved.band == "surface" and saved.input_text == "safe" and saved.row_count == 4
    sql = str(db.execute.call_args.args[0].compile(dialect=postgresql.dialect()))
    assert "definition_version =" in sql and "definition_id =" in sql and "DISTINCT ON" in sql
    assert sql.index("reviewed_value IS NOT NULL DESC") < sql.index("created_at DESC")


@pytest.mark.parametrize("mode", ["pinned", "busy", "legacy", "missing"])
async def test_scheduler(monkeypatch, mode):
    owner = uuid4()
    run = Obj(created_by=owner, data_source_id="ds", source_sql="safe", text_columns=["note"])
    output = {"schedule": "daily", "dataset_id": "dataset", "owner": str(owner)}
    if mode in ("pinned", "busy"):
        output["source"] = T.run_source(run)
    d = Obj(id=uuid4(), version=1, organization_id=uuid4(), output=output, source={"sql": "unsafe"})
    db = _db(monkeypatch, [d], [run] if mode == "busy" else [], [run] if mode == "legacy" else [])
    monkeypatch.setattr(T, "process_run", AsyncMock(return_value={}))
    await T.run_due_decisions()
    if mode in ("busy", "missing"):
        db.add.assert_not_called()
        if mode == "missing":
            assert d.output["last_status"] == "failed"
        return
    queued = db.add.call_args.args[0]
    assert queued.created_by == owner and queued.source_sql == "safe" and T._matches_output(queued, d.output)
    queued.created_by = uuid4()
    assert not T._matches_output(queued, d.output)
    queued.created_by, queued.source_sql = owner, "unsafe"
    assert not T._matches_output(queued, d.output)


async def test_provider_dict_and_exception_stop_first_batch(monkeypatch):
    svc = Obj(generate_completion=AsyncMock(side_effect=[TimeoutError()] * 32 + [{"success": False, "error": "down"}] * 32))
    monkeypatch.setattr(T, "classifier", T._LLMClassifier)
    monkeypatch.setattr(T._LLMClassifier, "_service", lambda self: svc)
    monkeypatch.setattr(T, "concurrency", lambda: 8)
    q = T.question_set_for("noul", "Good?", {}, 1)
    with pytest.raises(T.DecisionToolError, match="32 of 32"):
        await T.classify_texts([(str(i), "text") for i in range(100)], q)
    assert svc.generate_completion.await_count == 64


@pytest.mark.parametrize("errors", [1, 2])
async def test_outage_cutoff(monkeypatch, errors):
    r = Obj(id=uuid4(), status="queued", organization_id=None, definition_id=uuid4(), definition_version=1,
            created_by=uuid4(), data_source_id="ds", source_sql="sql", text_columns=["note"], cost=0)
    d = Obj(is_active=True, version=2, name="Test", question_type="noul", instructions="Good?", criteria={}, threshold=.85,
            allow_raw_text=True)
    db = _db(monkeypatch, [r], [d], [], [], [r], [], [r], [r])
    db.get.return_value = r
    monkeypatch.setattr(T, "classifier_for", AsyncMock(return_value=Obj(name="llm")))
    monkeypatch.setattr(T, "load_rows", AsyncMock(return_value=[{"note": str(i)} for i in range(20)]))
    monkeypatch.setattr(T, "_finish", AsyncMock())
    monkeypatch.setattr(T, "refresh_output", AsyncMock())

    async def classify(items, *args, **kwargs):
        return {k: T.Answer("true", .95, "llm") for k, _ in items[errors:]}

    monkeypatch.setattr(T, "classify_texts", classify)
    await T.process_run(str(r.id))
    assert r.definition_version == 2
    if errors == 2:
        assert r.status == "failed" and "2 of 20" in r.error and db.add.call_count == 18
        T.refresh_output.assert_not_awaited()
        T._finish.assert_not_awaited()
    else:
        T.refresh_output.assert_awaited_once()
        assert db.add.call_count == 20 and db.add.call_args.args[0].band == "escalate"


async def test_schedule_verifies_and_pins_without_disclosing_sql(monkeypatch):
    who = {"user_id": str(uuid4()), "organization_id": str(uuid4())}
    d = R.AIDecisionDefinition(source={"data_source_id": "ds", "sql": "select note", "text_columns": ["note"]},
                               output={"dataset_id": "saved"})
    _db(monkeypatch)
    monkeypatch.setattr(R, "_caller", AsyncMock(return_value=who))
    monkeypatch.setattr(R, "_load_definition", AsyncMock(return_value=d))
    monkeypatch.setattr(T, "load_rows", AsyncMock(side_effect=T.DecisionToolError("denied")))
    with pytest.raises(HTTPException):
        await R.set_output("id", R.OutputIn(schedule="daily"), None)
    assert d.output == {"dataset_id": "saved"}
    T.load_rows.side_effect = None
    response = await R.set_output("id", R.OutputIn(schedule="daily"), None)
    d.source = {"sql": "different"}
    assert d.output["source"]["sql"] == "select note" and d.output["owner"] == who["user_id"]
    assert response["output"] == {"dataset_id": "saved", "schedule": "daily", "rule": None}


async def test_denied_preview_does_not_write_source(monkeypatch):
    d = Obj(source={"sql": "safe"})
    db = _db(monkeypatch)
    monkeypatch.setattr(R, "_caller", AsyncMock(return_value={"user_id": "u", "organization_id": "o"}))
    monkeypatch.setattr(R, "_require_plan", AsyncMock())
    monkeypatch.setattr(R, "_load_definition", AsyncMock(return_value=d))
    monkeypatch.setattr(T, "preview", AsyncMock(side_effect=T.DecisionToolError("denied")))
    with pytest.raises(HTTPException):
        await R.preview_definition("id", R.SourceIn(data_source_id="ds", sql="select bad", text_columns=["note"]), None)
    assert d.source == {"sql": "safe"}
    db.commit.assert_not_awaited()


@pytest.mark.parametrize("change", ["created_by", "source_sql", "data_source_id", "text_columns"])
async def test_manual_run_cannot_replace_dataset(monkeypatch, change):
    from src.modules.data.services import dataset_writer

    r = Obj(definition_id=uuid4(), status="completed", created_by=uuid4(), data_source_id="ds",
            source_sql="select note", text_columns=["note"])
    d = Obj(output={"source": T.run_source(r), "owner": str(r.created_by), "dataset_id": "saved"})
    setattr(r, change, "other")
    _db(monkeypatch, [r], [d])
    monkeypatch.setattr(dataset_writer, "refresh_dataset", AsyncMock())
    await T.refresh_output(uuid4())
    dataset_writer.refresh_dataset.assert_not_awaited()


async def test_list_runs_limits_to_authorized_definitions(monkeypatch):
    org = uuid4()
    who = {"user_id": str(uuid4()), "organization_id": str(org), "projects": set()}
    private = Obj(id=uuid4(), project_id=uuid4(), organization_id=org, visibility="project")
    shared = Obj(id=uuid4(), project_id=uuid4(), organization_id=org, visibility="organization")
    db = _db(monkeypatch, [private, shared], [])
    monkeypatch.setattr(R, "_caller", AsyncMock(return_value=who))
    monkeypatch.setattr(R, "require_permission", AsyncMock())
    await R.list_runs(None, limit=1)
    params = db.execute.call_args.args[0].compile().params
    assert [shared.id] in params.values()


@pytest.mark.parametrize("inline", [True, False])
async def test_inline_and_preview_report_outage(monkeypatch, inline):
    d = Obj(version=1, allow_raw_text=True, question_type="noul", instructions="Good?", criteria={}, threshold=.9)
    rows = [{"note": "hello"}]
    monkeypatch.setattr(T, "load_rows", AsyncMock(return_value=rows))
    clf = Obj(name="fake", ask=AsyncMock(side_effect=TimeoutError()))
    monkeypatch.setattr(T, "classifier_for", AsyncMock(return_value=clf))
    with pytest.raises(T.DecisionToolError, match="1 of 1"):
        if inline:
            await T.decide_rows(d, rows, ["note"], organization_id=None)
        else:
            await T.preview(d, user_id="u", organization_id=None, data_source_id="ds", sql="sql", text_columns=["note"])
    assert clf.ask.await_count == 2


async def test_retry_and_no_answer_are_distinct(monkeypatch):
    clf = Obj(name="fake", ask=AsyncMock(side_effect=[TimeoutError(), T.Answer(None, None, "fake")]))
    monkeypatch.setattr(T, "classifier_for", AsyncMock(return_value=clf))
    answers = await T.classify_texts([("k", "hello")], T.question_set_for("noul", "Good?", {}, 1))
    assert clf.ask.await_count == 2 and not answers["k"].failed and answers["k"].value is None


async def test_changing_a_schedule_keeps_whose_it_is_and_what_it_reads(monkeypatch):
    me, colleague = str(uuid4()), str(uuid4())
    saved = {"data_source_id": "ds", "sql": "select note", "text_columns": ["note"]}
    d = R.AIDecisionDefinition(source={**saved, "sql": "select previewed_by_someone"},
                               output={"dataset_id": "x", "schedule": "off", "owner": me, "source": saved})
    _db(monkeypatch)
    who = {"user_id": colleague, "organization_id": str(uuid4())}
    monkeypatch.setattr(R, "_caller", AsyncMock(return_value=who))
    monkeypatch.setattr(R, "_load_definition", AsyncMock(return_value=d))
    load = AsyncMock(return_value=[])
    monkeypatch.setattr(T, "load_rows", load)
    await R.set_output("id", R.OutputIn(schedule="weekly"), None)
    assert d.output == {"dataset_id": "x", "schedule": "weekly", "rule": None, "owner": me, "source": saved}
    who["user_id"] = me
    await R.set_output("id", R.OutputIn(schedule="daily"), None)
    assert d.output["owner"] == me and d.output["source"] == saved and load.await_args.args[3] == "select note"


@pytest.mark.parametrize("band,before,value,moves", [
    ("surface", None, "true", -1), ("surface", "true", "false", 0), ("surface", "true", None, 1),
    ("act", None, "true", 0), ("act", "true", None, 0),
])
async def test_review_can_be_taken_back(monkeypatch, band, before, value, moves):
    r = Obj(needs_review=5, definition_id=uuid4())
    x = Obj(id=uuid4(), run_id=uuid4(), band=band, reviewed_value=before, reviewed_by=uuid4(), reviewed_at=object())
    db = _db(monkeypatch, [x], [Obj(question_type="noul", criteria={})], [x.id])
    monkeypatch.setattr(R, "_caller", AsyncMock(return_value={"user_id": str(uuid4()), "organization_id": None}))
    monkeypatch.setattr(R, "_load_run", AsyncMock(return_value=r))
    monkeypatch.setattr(R, "_visible_results", AsyncMock(side_effect=lambda q, *_: q))
    await R.review_result(str(x.id), R.ReviewIn(value=value), None, None)
    assert x.reviewed_value == value and (x.reviewed_at is None) == (value is None)
    if moves:
        sql = str(r.needs_review.compile(dialect=postgresql.dialect()))
        assert ("+" in sql) == (moves > 0)
    else:
        assert r.needs_review == 5
    db.commit.assert_awaited_once()


async def test_review_page_says_how_many_are_left(monkeypatch):
    db = _db(monkeypatch)
    count = MagicMock()
    count.scalar.return_value = 48
    db.execute = AsyncMock(side_effect=[_result([]), count])
    monkeypatch.setattr(R, "_caller", AsyncMock(return_value={}))
    monkeypatch.setattr(R, "_load_run", AsyncMock(return_value=Obj(id=uuid4())))
    monkeypatch.setattr(R, "_visible_results", AsyncMock(side_effect=lambda q, *_: q))
    out = await R.run_results(str(uuid4()), None, review=True, audit=False, limit=200, offset=0, token=None)
    assert out == {"remaining": 48, "results": []}
    sql = str(db.execute.call_args.args[0].compile(dialect=postgresql.dialect()))
    assert sql.lower().startswith("select count(*)") and "reviewed_value IS NULL" in sql and "ORDER BY" not in sql
