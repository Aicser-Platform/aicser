"""Models read whole tables, scheduled scoring reads as the person who set it up, and what a batch run
shows first is what people act on."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest
from fastapi import HTTPException

from src.modules.data.services import governed_sql
from src.modules.data.services.multi_engine_query_service import MultiEngineQueryService
from src.modules.mlops import governance, promotion, service, training


def _model(task="classify", creator=None, org=None, **ops):
    return SimpleNamespace(id=uuid.uuid4(), task=task, target="churn", settings={"ops": ops}, created_by=creator or uuid.uuid4(),
                           organization_id=org, project_id=uuid.uuid4(), production_version_id=None, capture_rate=0.0)


def _version(value=0.8, baseline=0.5, number=2, **extra):
    return SimpleNamespace(id=uuid.uuid4(), version=number, status="ready", stage="draft", training_rows=9_000, profile={},
                           metrics={"headline": {"metric": "balanced_accuracy", "value": value, "baseline": baseline}, **extra})


# ── Reading tables ──────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_only_a_job_that_asks_reads_past_the_default_row_cap(monkeypatch):
    svc, ran = MultiEngineQueryService(), []

    async def unfiltered(query, source, **kw):
        ran.append((query, kw["optimization"]))
        return {"success": True, "data": [], "columns": []}

    async def same(query, *_a, **_k):
        return query, None

    async def nothing(*_a, **_k):
        return None

    monkeypatch.setattr(svc, "_execute_query_unfiltered", unfiltered)
    monkeypatch.setattr(svc, "_enforce_column_security", same)
    monkeypatch.setattr(svc, "_enforce_row_security", same)
    monkeypatch.setattr(svc, "_refuse_private_target", nothing)
    monkeypatch.setattr(svc, "_check_plugin_connector_gate", nothing)
    from src.modules.data.services import query_routing

    async def resolve(source):
        return source

    monkeypatch.setattr(query_routing, "resolve_query_source", resolve)
    source = {"id": "s", "type": "file"}
    await svc.execute_query("SELECT * FROM data LIMIT 300000", source)
    await svc.execute_query("SELECT * FROM data LIMIT 300000", source, max_rows=300_000)
    await svc.execute_query("SELECT * FROM data", source, max_rows=99_000_000)
    assert "LIMIT 10000" in ran[0][0] and ran[0][1] is True
    assert "LIMIT 300000" in ran[1][0] and ran[1][1] is False  # not kept in the result caches
    assert "LIMIT 1000000" in ran[2][0]


@pytest.mark.asyncio
@pytest.mark.parametrize("rows, source, expected", [
    (500, {"type": "file"}, 'SELECT * FROM "t" LIMIT 1000'),
    (5_000, {"type": "file"}, 'SELECT * FROM "t" ORDER BY random() LIMIT 1000'),
    (5_000, {"type": "database", "db_type": "mysql"}, 'SELECT * FROM "t" ORDER BY RAND() LIMIT 1000'),
    (5_000, {"type": "database", "db_type": "sqlserver"}, 'SELECT TOP 1000 * FROM "t" ORDER BY NEWID()'),
])
async def test_training_samples_a_table_that_is_too_large(monkeypatch, rows, source, expected):
    from src.modules.data.services import query_routing

    ran = []

    async def run_sql(_caller, _source, sql, max_rows=None):
        ran.append((sql, max_rows))
        return {"columns": ["n"], "rows": [{"n": rows}]} if "COUNT(*)" in sql else {"columns": ["a"], "rows": [{"a": 1}]}

    async def load(*_a):
        return source

    async def resolve(s):
        return s

    monkeypatch.setattr(governed_sql, "run_sql", run_sql)
    monkeypatch.setattr(governed_sql, "load_source_for", load)
    monkeypatch.setattr(query_routing, "resolve_query_source", resolve)
    await service.read_frame(None, "s", "t", None, 1000, sample=True)
    assert ran[-1] == (expected, 1000)


# ── Who may do what ─────────────────────────────────────────────────────────

def test_a_model_outside_any_organization_is_its_makers_alone():
    me, org = uuid.uuid4(), uuid.uuid4()
    mine, ours = _model(creator=me), _model(creator=me, org=org)
    assert service.same_workspace(mine, None, me) and not service.same_workspace(mine, None, uuid.uuid4())
    assert not service.same_workspace(mine, org, me)
    assert service.same_workspace(ours, org, uuid.uuid4()) and not service.same_workspace(ours, None, me)


class _Db:
    def __init__(self, rows):
        self.rows = rows

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False

    async def get(self, _cls, key):
        return self.rows.get(str(key))

    async def execute(self, _q):
        models = [m for m in self.rows.values() if hasattr(m, "capture_rate")]
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: models))

    async def commit(self):
        pass


async def _scheduled_run(monkeypatch, job, *, dataset_owner=None, denied=()):
    from src.modules.authentication.rbac import guard
    from src.modules.data.services import dataset_writer

    model = _model(creator=uuid.uuid4(), org=uuid.uuid4())
    version = _version()
    model.production_version_id = version.id
    job = {"schedule": "daily", "data_source_id": "src", "table": "customers", "dataset_id": "ds",
           "last_run_at": (datetime.now(timezone.utc) - timedelta(days=2)).isoformat(), **job}
    service.set_ops(model, score=job)
    rows = {str(model.id): model, str(version.id): version, "ds": SimpleNamespace(user_id=dataset_owner or model.created_by)}
    seen = {"read_as": [], "wrote_as": []}

    async def read_frame(caller, source, *_a, **_k):
        seen["read_as"].append((caller.user_id, source))
        return pd.DataFrame({"a": [1]})

    async def refresh(_id, _t, *, organization_id, user_id):
        seen["wrote_as"].append(user_id)

    async def scored(*_a):
        import pyarrow as pa
        return pa.table({"a": [1]})

    async def allowed(user_id, permission, **_k):
        if user_id in denied:
            raise HTTPException(status_code=403, detail="Not allowed")

    monkeypatch.setattr(service, "async_session", lambda: _Db(rows))
    monkeypatch.setattr(service, "read_frame", read_frame)
    monkeypatch.setattr(service, "scored_table", scored)
    monkeypatch.setattr(dataset_writer, "refresh_dataset", refresh)
    monkeypatch.setattr(guard, "require_permission", allowed)
    return model, seen


@pytest.mark.asyncio
async def test_a_scheduled_run_reads_and_writes_as_the_person_who_set_it_up(monkeypatch):
    analyst = str(uuid.uuid4())
    model, seen = await _scheduled_run(monkeypatch, {"owner": analyst}, dataset_owner=analyst)
    assert await service.score_due_models() == {"scored": 1, "due": 1}
    assert {who for who, _ in seen["read_as"]} == {analyst} and seen["wrote_as"] == [analyst]
    assert str(model.created_by) != analyst


@pytest.mark.asyncio
async def test_a_person_who_lost_access_gets_no_more_rows(monkeypatch):
    analyst = str(uuid.uuid4())
    model, seen = await _scheduled_run(monkeypatch, {"owner": analyst}, dataset_owner=analyst, denied={analyst})
    assert (await service.score_due_models())["scored"] == 0
    assert not seen["read_as"] and not seen["wrote_as"]
    assert service.ops_settings(model)["score"]["last_status"] == "failed"


@pytest.mark.asyncio
async def test_an_old_schedule_runs_only_into_the_creators_own_dataset(monkeypatch):
    _, seen = await _scheduled_run(monkeypatch, {})
    assert (await service.score_due_models())["scored"] == 1
    model, seen = await _scheduled_run(monkeypatch, {}, dataset_owner=uuid.uuid4())
    assert (await service.score_due_models())["scored"] == 0 and not seen["read_as"]
    assert "Score the table again" in service.ops_settings(model)["score"]["last_error"]


@pytest.mark.asyncio
async def test_scheduling_and_retraining_need_the_right_to_change_the_model(monkeypatch):
    from src.modules.mlops import router as R

    model = _model()

    async def caller(*_a, **_k):
        return SimpleNamespace(user_id="u", organization_id=None, project_id=None)

    async def load(*_a):
        return model

    async def viewer(_user, permission, **_k):
        if permission == "query:save":
            raise HTTPException(status_code=403, detail="Not allowed")

    monkeypatch.setattr(R, "_caller", caller)
    monkeypatch.setattr(R, "_load", load)
    monkeypatch.setattr(R, "require_permission", viewer)
    body = {"data_source_id": "s", "table": "t", "name": "n"}
    with pytest.raises(HTTPException) as exc:
        await R.score_table("m", R.ScoreIn(**body, schedule="daily"), {}, None)
    assert exc.value.status_code == 403
    with pytest.raises(HTTPException) as exc:
        await R.score_table("m", R.ScoreIn(**body), {}, None)
    assert exc.value.status_code == 409  # scoring once is fine; this model just has no version live
    with pytest.raises(HTTPException) as exc:
        await R.retrain("m", {}, None)
    assert exc.value.status_code == 403


def test_the_page_never_sees_who_owns_a_schedule():
    from src.modules.mlops.router import _ops_json

    model = _model(score={"schedule": "daily", "dataset_id": "d", "table": "t", "owner": "someone"},
                   last_scored={"dataset_id": "d", "rows": 3, "owner": "someone", "table": "t", "data_source_id": "s"})
    ops = _ops_json(model)
    assert ops["score"] == {"schedule": "daily", "dataset_id": "d", "table": "t"} and ops["last_scored"] == {"dataset_id": "d", "rows": 3}


# ── Going live by itself ────────────────────────────────────────────────────

@pytest.mark.asyncio
@pytest.mark.parametrize("value, production, profile, live", [
    (0.80, None, "general", True),
    (0.40, None, "general", False),  # worse than guessing: the first version isn't waved through
    (0.80, 0.70, "general", True),
    (0.80, 0.80, "general", False),
    (0.80, 0.70, "banking_credit", False),  # needs an independent validation first
])
async def test_auto_approval_holds_to_the_same_review_as_a_person(monkeypatch, value, production, profile, live):
    model, version = _model(auto_promote=True), _version(value)
    champion = _version(production, number=1) if production else None
    model.production_version_id = champion.id if champion else None

    async def get_profile(_org):
        return governance.resolve({"profile": profile})

    monkeypatch.setattr(governance, "get_profile", get_profile)
    assert await service._auto_promote(_Db({str(champion.id): champion} if champion else {}), model, version) is live
    assert (model.production_version_id == version.id) is live and (version.stage == "production") is live
    assert promotion.review(model, version, None)["verdict"] == ("blocked" if value < 0.5 else "ready")


# ── What is an input, and what gives the answer away ────────────────────────

def test_a_date_or_exact_decimal_is_not_mistaken_for_the_answer():
    from decimal import Decimal

    rng = np.random.default_rng(3)
    n = 400
    amount = rng.normal(100, 20, n).round(2)
    df = pd.DataFrame({"placed_at": pd.date_range("2025-01-01", periods=n, freq="7h"),
                       "discount": [Decimal(str(round(v, 2))) for v in rng.uniform(0, 30, n)],
                       "amount_with_tax": [Decimal(str(round(v * 1.1, 4))) for v in amount], "amount": amount})
    info = training.inspect(df, "amount")
    assert {f["name"] for f in info["features"]} == {"placed_at", "discount"}
    assert info["dropped"] == [{"name": "amount_with_tax", "reason": "leaks_answer"}]


def test_a_copy_of_a_class_is_still_caught():
    df = pd.DataFrame({"churn": ["yes", "no"] * 100, "status": ["closed", "open"] * 100, "fee": range(200)})
    assert {"name": "status", "reason": "leaks_answer"} in training.inspect(df, "churn")["dropped"]


def test_a_numeric_customer_number_splits_by_customer_and_is_never_learned():
    rng = np.random.default_rng(5)
    rows = [{"customer_id": 10_000 + c, "store_id": c % 7, "visits_paid": int(rng.integers(0, 40)), "basket": rng.normal(50, 10),
             "repeat": "yes" if c % 2 else "no"} for c in range(100) for _ in range(6)]
    df = pd.DataFrame(rows)
    info = training.inspect(df, "repeat")
    assert {"name": "customer_id", "reason": "identifier"} in info["dropped"]
    assert {"store_id", "visits_paid", "basket"} <= {f["name"] for f in info["features"]}
    res = training.train(df, "repeat", None, {"algorithm": "linear"})
    assert res["metrics"]["validation"]["group_column"] == "customer_id"


# ── Predictions people act on ───────────────────────────────────────────────

class _Pipe:
    classes_ = np.array(["no", "yes"])

    def __init__(self, out):
        self.out = np.asarray(out, dtype=float)

    def predict_proba(self, _X):
        return np.c_[1 - self.out, self.out]

    def predict(self, _X):
        return self.out


def test_the_likeliest_churners_come_first_not_the_surest_stayers():
    art = {"task": "classify", "spec": [], "pipeline": _Pipe([0.01, 0.9, 0.4, 0.6]), "extra": {"positive_class": "yes"}}
    preds = service._predict_sync(art, pd.DataFrame({"id": [1, 2, 3, 4]}))
    table = pd.DataFrame([{"id": i + 1, **service.output_fields("predicted_churn", p)} for i, p in enumerate(preds)])
    out = service.score_results(table, "predicted_churn")
    assert out["order"] == "predicted_churn_score" and [r["id"] for r in out["preview"]] == [2, 4, 3, 1]
    assert [r["predicted_churn_score"] for r in out["preview"]] == [0.9, 0.6, 0.4, 0.01]


def test_people_an_offer_would_put_off_come_last():
    table = pd.DataFrame({"who": list("abc"), "uplift_buy": [-0.4, 0.2, 0.05], "uplift_buy_confidence": [0.4, 0.2, 0.05]})
    assert [r["who"] for r in service.score_results(table, "uplift_buy")["preview"]] == ["b", "c", "a"]


def test_a_range_covers_the_actuals_when_errors_lean_one_way():
    rng = np.random.default_rng(1)
    pred = rng.normal(100, 10, 20_000)
    err = rng.gamma(2, 5, 20_000) - 3  # the model mostly guesses too high
    actual = pred - err
    q = {"p10": float(np.quantile(err, 0.1)), "p90": float(np.quantile(err, 0.9))}
    out = service._predict_sync({"task": "predict_number", "spec": [], "pipeline": _Pipe(pred), "extra": {"residual_quantiles": q}},
                                pd.DataFrame(index=range(len(pred))), explain=False)
    low, high = np.array([o["lower"] for o in out]), np.array([o["upper"] for o in out])
    assert (low <= pred + 1e-5).all() and (pred - 1e-5 <= high).all()
    assert (actual < low).mean() == pytest.approx(0.1, abs=0.01) and (actual > high).mean() == pytest.approx(0.1, abs=0.01)


# ── Monitoring ──────────────────────────────────────────────────────────────

def test_live_quality_counts_only_answers_that_arrived_after_the_prediction():
    n = 100
    scored = pd.DataFrame({"customer_id": range(n), "churn": ["yes"] * 40 + [None] * 60,
                           "predicted_churn": ["yes"] * 40 + ["no"] * 60})
    current = pd.DataFrame({"customer_id": [str(i) for i in reversed(range(n))],
                            "churn": [None] * 20 + ["yes"] * 10 + ["no"] * 30 + ["yes"] * 40})
    out = service.outcome_quality("classify", "churn", "predicted_churn", scored, current, ["customer_id"])
    # 40 rows were already answered when scored and 20 still wait: 40 count, 30 of them right.
    assert out["labeled_rows"] == 40 and out["accuracy"] == 0.75
    few = service.outcome_quality("classify", "churn", "predicted_churn", scored, current.assign(churn=None), ["customer_id"])
    assert few == {"labeled_rows": 0, "status": "waiting"}
    assert service.outcome_quality("classify", "churn", "predicted_churn", scored.drop(columns="customer_id"), current) is None


@pytest.mark.asyncio
async def test_a_large_batch_is_always_sampled_for_drift(monkeypatch):
    kept = []

    class Db(_Db):
        def add(self, row):
            kept.append(row)

    async def general(_m):
        return governance.resolve(None)

    monkeypatch.setattr(service, "_loaded", lambda _v: {"spec": [{"name": "a", "kind": "numeric"}]})
    monkeypatch.setattr(service, "_predict_sync", lambda _a, frame, _e: [{"prediction": v * 2} for v in frame["a"]])
    monkeypatch.setattr(service, "_governance", general)
    monkeypatch.setattr(service, "async_session", lambda: Db({}))
    monkeypatch.setattr(service.random, "random", lambda: 0.99)
    model = _model()
    for rate, rows in ((0.1, 5_000), (0.1, 3), (0.0, 5_000)):
        model.capture_rate = rate
        await service.predict(model, _version(), [{"a": i} for i in range(rows)], "batch")
    batch, small, off = (k.sample for k in kept)
    assert len(batch) == service.BULK_SAMPLE and small is None and off is None
    assert all(s["output"] == s["input"]["a"] * 2 for s in batch) and max(s["input"]["a"] for s in batch) > 1_000


@pytest.mark.asyncio
async def test_drift_does_not_retrain_every_day_while_a_version_waits(monkeypatch):
    model = _model(drift_retrain=True)
    prod, waiting = _version(number=1), _version(number=2)
    prod.profile, waiting.profile = {"inputs": "old"}, {"inputs": "new"}
    for v in (prod, waiting):
        v.created_at = datetime.now(timezone.utc) - timedelta(days=3)
    model.production_version_id = prod.id
    latest, started = {"v": waiting}, []

    class Db(_Db):
        async def execute(self, q):
            out = await super().execute(q)
            return SimpleNamespace(scalars=out.scalars, scalar_one_or_none=lambda: latest["v"])

    async def monitoring(_m, version, **_k):
        return {"drift": [{"status": "changed", "psi": 1.0}] if version is prod else []}

    async def start(_db, m):
        started.append(m)

    monkeypatch.setattr(service, "async_session", lambda: Db({str(model.id): model, str(prod.id): prod}))
    monkeypatch.setattr(service, "monitoring", monitoring)
    monkeypatch.setattr(service, "start_training", start)
    assert await service.drift_retrain_models() == {"started": 0}
    latest["v"] = prod
    assert await service.drift_retrain_models() == {"started": 1}


def test_a_missing_model_file_says_to_retrain(monkeypatch, tmp_path):
    from src.modules.mlops import training

    monkeypatch.setattr(training, "model_dir", lambda: str(tmp_path))
    with pytest.raises(training.TrainingError, match="retrain the model"):
        training.load_artifact(str(tmp_path / "gone.joblib"), "0" * 64)


@pytest.mark.parametrize("answers, chosen, expected", [
    (["yes"] * 7 + ["no"] * 3, None, "yes"),        # most people said yes: still the one to look for
    (["yes"] * 3 + ["no"] * 7, None, "yes"),
    ([True] * 7 + [False] * 3, None, "True"),
    ([1.0] * 7 + [0.0] * 3, None, "1.0"),
    (["active"] * 7 + ["churned"] * 3, None, "churned"),
    (["yes"] * 7 + ["no"] * 3, "no", "no"),         # the person's choice wins
    (["yes"] * 5 + ["no"] * 3 + ["maybe"], None, "maybe"),
])
def test_the_score_follows_yes_however_common_it_is(answers, chosen, expected):
    from src.modules.mlops import training

    assert training.event_class(answers, chosen) == expected


def test_results_name_the_answer_their_score_is_for():
    df = pd.DataFrame({"p": ["no", "yes"], "p_score": [0.1, 0.9], "id": [1, 2]})
    out = service.score_results(df, "p", "yes")
    assert out["score_of"] == "yes" and out["preview"][0]["id"] == 2
    assert service.score_results(pd.DataFrame({"p": [1.0, 2.0]}), "p", "yes")["score_of"] is None


def test_a_sample_with_database_values_can_be_stored():
    import json
    from decimal import Decimal

    raw = [{"input": {"fee": Decimal("12.50"), "bad": Decimal("NaN"), "gap": float("nan"), "n": np.int64(3), "day": datetime(2026, 1, 2),
                      "none": pd.NaT, "flag": np.bool_(True)}, "output": "yes"}]
    assert json.loads(json.dumps(service._storable(raw), allow_nan=False)) == [
        {"input": {"fee": 12.5, "bad": None, "gap": None, "n": 3, "day": "2026-01-02 00:00:00", "none": None, "flag": True}, "output": "yes"}]


def test_outcomes_match_on_any_column_that_identifies_rows():
    n = 60
    scored = pd.DataFrame({"fee": [i + 0.5 for i in range(n)], "customer_ref": range(100, 100 + n), "p": ["yes"] * n})
    current = scored.drop(columns="p").assign(churned=["yes"] * 45 + ["no"] * 15).sample(frac=1, random_state=1)
    out = service.outcome_quality("classify", "churned", "p", scored, current)
    assert out["labeled_rows"] == n and out["accuracy"] == 0.75
    amounts_only = service.outcome_quality("classify", "churned", "p", scored.drop(columns="customer_ref"),
                                           current.drop(columns="customer_ref"))
    assert amounts_only is None
