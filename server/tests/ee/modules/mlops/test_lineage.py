"""What a version was built from: the libraries that wrote its file and the Prepare recipe that made
its training table. Both surface as review warnings, never as silent surprises in production."""

from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest

from src.modules.mlops import lineage, promotion, training


def test_major_minor_library_changes_are_named_patch_releases_are_not():
    saved = {"python": "3.11.9", "sklearn": "1.5.2", "numpy": "1.26.4", "pandas": "2.2.3"}
    assert lineage.runtime_differences(saved, {**saved, "sklearn": "1.5.9", "python": "3.11.12"}) == []
    out = lineage.runtime_differences(saved, {**saved, "sklearn": "1.7.0", "numpy": "2.1.0"})
    assert len(out) == 2 and "scikit-learn 1.5.2" in out[0] and "NumPy 1.26.4" in out[1]
    assert lineage.runtime_differences(None) == []  # older versions without a stamp: nothing to say


def test_the_model_file_carries_the_runtime_that_wrote_it(tmp_path, monkeypatch):
    monkeypatch.setattr(training, "model_dir", lambda: str(tmp_path))
    result = {"pipeline": None, "spec": [], "task": "classify", "classes": ["a", "b"]}
    path, digest = training.save_artifact(result, "o1", "m1", 1)
    art = training.load_artifact(path, digest)
    assert art["runtime"]["sklearn"] and art["runtime"]["python"] == lineage.runtime_stamp()["python"]


class _DB:
    def __init__(self, prepared=None, recipe=None):
        self.prepared, self.recipe = prepared, recipe

    async def execute(self, *a, **k):
        return SimpleNamespace(first=lambda: (self.prepared,))

    async def get(self, model, key):
        return self.recipe


@pytest.mark.asyncio
async def test_training_records_the_recipe_behind_a_clean_copy_table():
    rid = str(uuid.uuid4())
    db = _DB({"data_source_id": "raw", "tables": {"Orders": {"recipe_id": rid, "recipe_version": 3,
                                                            "source_table": "public.orders", "saved_at": "t"}}})
    got = await lineage.features_at_training(db, "copy1", "orders")
    assert got["recipe_id"] == rid and got["recipe_version"] == 3 and got["prepared_from"] == "raw"
    assert await lineage.features_at_training(_DB({}), "plain", "orders") is None


@pytest.mark.asyncio
async def test_a_republished_recipe_means_retrain_first():
    rid = str(uuid.uuid4())
    features = {"recipe_id": rid, "recipe_version": 3}
    assert await lineage.feature_warnings(_DB(recipe=SimpleNamespace(name="Orders", version=3)), features) == []
    out = await lineage.feature_warnings(_DB(recipe=SimpleNamespace(name="Orders", version=5)), features)
    assert "features changed since training" in out[0] and "version 5" in out[0]
    assert "deleted" in (await lineage.feature_warnings(_DB(recipe=None), features))[0]


@pytest.mark.asyncio
async def test_origin_warnings_reach_the_review_without_blocking():
    v = SimpleNamespace(id=uuid.uuid4(), version=2, status="ready", stage="draft", training_rows=50_000,
                        artifact_path="/x", metrics={"headline": {"metric": "auc", "value": 0.8, "baseline": 0.5},
                                                     "validation": {"method": "out_of_time"}},
                        profile={"runtime": {"sklearn": "0.1.0"}, "features": {"recipe_id": str(uuid.uuid4()),
                                                                               "recipe_version": 1},
                                 "inspection": {}})
    context = await lineage.context_warnings(_DB(recipe=SimpleNamespace(name="Orders", version=2)), v)
    m = SimpleNamespace(id=uuid.uuid4(), task="classify", settings={}, production_version_id=None, project_id=None)
    r = promotion.review(m, v, None, context)
    assert r["verdict"] == "ready" and any("scikit-learn 0.1.0" in w for w in r["warnings"])
    assert any("features changed since training" in w for w in r["warnings"])


def test_older_files_report_the_scikit_learn_version_that_wrote_them():
    import warnings

    from sklearn.exceptions import InconsistentVersionWarning

    w = warnings.WarningMessage(InconsistentVersionWarning(estimator_name="Pipeline", current_sklearn_version="1.9.0",
                                                           original_sklearn_version="1.5.2"), UserWarning, "f", 1)
    assert lineage.runtime_from_warnings([w]) == {"sklearn": "1.5.2", "inferred": True}
    import sklearn

    assert lineage.runtime_from_warnings([])["sklearn"] == sklearn.__version__


@pytest.mark.asyncio
async def test_backfill_adds_lineage_only_when_the_copy_predates_training(monkeypatch):
    from datetime import datetime, timezone

    trained = datetime(2026, 11, 1, tzinfo=timezone.utc)
    model = SimpleNamespace(task="classify", data_source_id="copy1", table_name="orders")

    async def found(db, ds, table):
        return {"recipe_id": "r1", "recipe_version": 2, "saved_at": saved}

    monkeypatch.setattr(lineage, "features_at_training", found)
    saved = "2026-10-30T00:00:00+00:00"
    v = SimpleNamespace(id="v1", profile={"runtime": {"sklearn": "1.9.0"}}, created_at=trained, artifact_path=None,
                        status="ready")
    assert await lineage.backfill_version(None, model, v)
    assert v.profile["features"]["recipe_version"] == 2 and v.profile["features"]["inferred"]
    saved = "2026-11-05T00:00:00+00:00"  # re-saved after training: the version used then is unknown
    v2 = SimpleNamespace(id="v2", profile={"runtime": {}}, created_at=trained, artifact_path=None, status="ready")
    await lineage.backfill_version(None, model, v2)
    assert v2.profile["features"] is None
    assert not await lineage.backfill_version(None, model, v2)  # nothing left to fill
