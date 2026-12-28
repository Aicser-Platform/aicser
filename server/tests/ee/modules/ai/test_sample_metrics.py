"""The sample shop starts with certified metrics that say what they count."""

import pytest

import ee.modules.ai.services.semantic_layer_db as S
from ee.modules.ai.sample_metrics import SAMPLE_METRICS, seed_sample_metrics
from src.shared.sql_expression_validator import validate_sql_expression


def test_every_sample_metric_is_a_valid_expression_and_says_what_it_leaves_out():
    for spec in SAMPLE_METRICS["ecommerce"]:
        validate_sql_expression(spec["expression"], label=spec["name"])
        assert "paid and shipped" in spec["description"]


@pytest.mark.asyncio
async def test_seeding_adds_and_certifies(monkeypatch):
    calls = []

    class Fake:
        async def upsert_metric(self, **kw):
            calls.append(("upsert", kw["name"], kw["data_source_id"]))
            return {"success": True, "id": kw["name"]}

        async def certify_metric(self, metric_id, owner=None):
            calls.append(("certify", metric_id))
            return {"success": True}

    monkeypatch.setattr(S, "SemanticLayerDBService", Fake)
    assert await seed_sample_metrics("ds1", "ecommerce") == 3
    assert ("certify", "revenue") in calls
    assert await seed_sample_metrics("ds1", "banking") == 0
