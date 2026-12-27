"""Dashboards: charts named for what they compute, only certain currencies, plain reasons for charts left out."""

import json
import uuid
from unittest.mock import AsyncMock, patch

import pytest

from ee.modules.ai.services import dashboard_generation_service as G
from ee.modules.ai.services.dashboard_llm_planner import regenerate_executive_copy_from_real_data

SCHEMA = {"tables": [{"name": "T03_AGRMT", "columns": [{"name": n} for n in ("AGR_ID", "ORIG_AMT", "PROV", "CCY")]}],
          "understanding": {"values": {"T03_AGRMT.CCY": {"values": ["USD"], "complete": True}}}}


def test_specs_get_titles_from_their_query():
    specs = [
        {"chart_type": "bar", "name": "Distribution",
         "chart_query": {"tableName": "T03_AGRMT", "x": "PROV", "yMetrics": [{"field": "ORIG_AMT", "aggregation": "sum"}]}},
        {"chart_type": "stat", "name": "Total Original Amount",
         "chart_query": {"tableName": "T03_AGRMT", "yMetrics": [{"field": "ORIG_AMT", "aggregation": "sum"}]}},
        {"chart_type": "text", "name": "Executive summary", "chart_query": {}},
    ]
    G._title_specs(specs, SCHEMA, None)
    assert [s["name"] for s in specs] == ["Total original amount (USD) by province", "Total Original Amount (USD)",
                                          "Executive summary"]


@pytest.mark.parametrize("error,want", [
    ("No relationship between T03_AGRMT and T05_POS", "its tables have no known link"),
    ("Chart returned no renderable series", "no data matched it"),
    ("Refusing to read column-secured source without an identity", "you can't see the data it needs"),
    ("psycopg: canceling statement due to statement timeout", "its query took too long"),
    ("KeyError: 'x'", "its data couldn't be read"),
])
def test_reasons_are_plain(error, want):
    assert G._plain_drop_reason(error) == want


def test_board_subject_from_the_main_table():
    assert G._dashboard_subject("public.T03_AGRMT") == "Agreements overview"
    assert G._dashboard_subject("t1") is None


@pytest.mark.asyncio
@pytest.mark.parametrize("stored,want", [({"country": "KH", "currency": "khr"}, "KHR"),
                                         ({"country": None, "currency": "USD"}, None)])
async def test_currency_only_when_the_country_was_set(stored, want):
    with patch("ee.modules.organizations.country.profile", new=AsyncMock(return_value={"profile": stored})):
        assert await G._known_currency("org1") == want
    assert await G._known_currency(None) is None


@pytest.mark.asyncio
@pytest.mark.parametrize("currency,phrase", [("USD", "Money amounts are in USD."),
                                             (None, "never name a currency")])
async def test_the_summary_is_told_the_currency_or_to_name_none(currency, phrase):
    completion = AsyncMock(return_value={"success": True, "content": json.dumps(
        {"key_insight": "Phnom Penh holds 41% of the original amount.", "story_arc": "x"})})
    with patch("ee.modules.ai.services.litellm_service.LiteLLMService.generate_completion", new=completion):
        await regenerate_executive_copy_from_real_data(
            [{"title": "Original amount by province", "status": "complete", "data": [{"PROV": "PP", "s": 8.7e6}]}],
            currency=currency)
    system = completion.await_args.kwargs.get("messages", completion.await_args.args[0] if completion.await_args.args
                                              else [])[0]["content"]
    assert phrase in system


# ── The whole build: charts that fail their check are taken off, the summary is written again without them ──


class _Obj:
    def __init__(self, **kw):
        self.__dict__.update(kw)


class _FakeDashboards:
    def __init__(self, _db):
        self.updates = []

    async def available_name(self, _project, title):
        return title

    async def create(self, data):
        return _Obj(id=uuid.uuid4(), config=dict(data.get("config") or {}))

    async def update(self, _id, data):
        self.updates.append(data)

    async def get_by_id(self, _id):
        return None


class _FakeCharts:
    made: dict = {}
    deleted: list = []

    def __init__(self, _db):
        self.chart_service = self

    async def create(self, dashboard_id, chart_payload, layout):
        cid = uuid.uuid4()
        _FakeCharts.made[str(cid)] = _Obj(id=cid, **{k: chart_payload[k] for k in
                                                      ("chart_type", "title", "chart_query", "chart_options")})
        return _FakeCharts.made[str(cid)]

    async def get_chart(self, _dash, cid):
        return _FakeCharts.made.get(str(cid))

    async def execute(self, chart, identity=None):
        if "BROKEN" in str(chart.chart_query):
            raise RuntimeError("No relationship between T03_AGRMT and T05_POS")
        return {"x": ["a"], "y": [1], "series": [{"data": [1]}]}

    async def update(self, chart, data):
        for k, v in data.items():
            setattr(chart, k, v)
        return chart

    async def delete(self, _dash, cid):
        _FakeCharts.deleted.append(cid)


@pytest.mark.asyncio
async def test_unverified_charts_are_removed_and_the_summary_rewritten_without_them():
    from types import SimpleNamespace

    _FakeCharts.made, _FakeCharts.deleted = {}, []
    q = lambda field, agg="sum", x=None: {"tableName": "T03_AGRMT", **({"x": x} if x else {}),  # noqa: E731
                                          "yMetrics": [{"field": field, "aggregation": agg}]}
    specs = [
        {"chart_type": "text", "name": "Executive summary",
         "chart_options": {"content": "<p>Province totals lead, PP at 8.7M.</p>"},
         "chart_query": {"text": "Province totals lead, PP at 8.7M."}},
        {"chart_type": "stat", "name": "Agreements", "chart_query": q("AGR_ID", "count")},
        {"chart_type": "bar", "name": "Original amount by province",
         "chart_query": {**q("ORIG_AMT", x="PROV"), "compiled_semantic_sql": "SELECT BROKEN"}},
        {"chart_type": "bar", "name": "Distribution", "chart_query": q("ORIG_AMT", "avg", "PROV")},
        {"chart_type": "stat", "name": "Total original amount", "chart_query": q("ORIG_AMT")},
    ]
    state = {"dashboard_executed_sections": [
        {"title": "Original amount by province", "status": "complete", "data": [{"PROV": "PP", "s": 8.7e6}]},
        {"title": "Agreements", "status": "complete", "data": [{"n": 4200}]},
    ]}
    regen = AsyncMock(return_value=SimpleNamespace(succeeded=True, key_insight="4,200 agreements in all.",
                                                   story_arc="4,200 agreements in all."))
    valid = SimpleNamespace(valid=True, reason=None)
    db = SimpleNamespace(scalar=AsyncMock(return_value=None), commit=AsyncMock())
    with patch("src.modules.charts.services.v2.dashboard_service.DashboardService", _FakeDashboards), \
            patch("src.modules.charts.services.v2.dashboard_chart_service.DashboardChartService", _FakeCharts), \
            patch("src.modules.data.services.project_scope.ensure_source_in_project", new=AsyncMock()), \
            patch.object(G, "_load_semantic_hints", new=AsyncMock(return_value=("", []))), \
            patch.object(G, "_create_dashboard_pages", new=AsyncMock(return_value=({}, None, None))), \
            patch.object(G, "_emit_dashboard_progress", new=AsyncMock()), \
            patch.object(G, "_known_currency", new=AsyncMock(return_value="USD")), \
            patch("src.modules.dashboards.operations.assert_widget_quota_for_batch", new=AsyncMock()), \
            patch("src.modules.dashboards.operations.enforce_widget_create_limit", new=AsyncMock()), \
            patch("src.modules.dashboards.build_session.upsert_build_session", new=AsyncMock()), \
            patch("src.modules.dashboards.build_session.emit_dashboard_build_sse", new=AsyncMock()), \
            patch("src.modules.dashboards.build_session.finalize_build_session", new=AsyncMock()), \
            patch("src.modules.dashboards.chart_data_validation.validate_chart_data", return_value=valid), \
            patch("ee.modules.ai.services.dashboard_pesd_service.emit_dashboard_widget_ready", new=AsyncMock()), \
            patch("ee.modules.ai.services.dashboard_widget_validator.validate_widgets", side_effect=lambda s, *a, **k: (s, [])), \
            patch("ee.modules.ai.services.dashboard_llm_planner.regenerate_executive_copy_from_real_data", new=regen):
        out = await G.create_dashboard_from_plan(
            db, user_id=str(uuid.uuid4()), project_id=str(uuid.uuid4()), data_source_id="ds1",
            prompt="loan portfolio", schema=SCHEMA, data_source_name="Bureau", workflow_state=state,
            prebuilt_widget_specs=specs, prebuilt_plan_meta={"key_insight": "Province totals lead, PP at 8.7M.",
                                                             "story_arc": "Province totals lead, PP at 8.7M."},
            organization_id="org1",
        )
    assert len(_FakeCharts.deleted) == 1
    assert [o["title"] for o in out["omitted_sections"]] == ["Original amount by province (USD)"]
    assert out["omitted_sections"][0]["error"] == "its tables have no known link"
    assert out["status"] == "partial" and out["widget_count"] == 4
    names = [w["name"] for w in out["widgets"]]
    assert "Average original amount (USD) by province" in names and "Total original amount (USD)" in names
    # The summary no longer speaks of the province chart: written again from the sections that stayed.
    assert [s["title"] for s in regen.await_args.args[0]] == ["Agreements"]
    assert regen.await_args.kwargs["currency"] == "USD"
    assert out["key_insight"] == "4,200 agreements in all."
    text = next(c for c in _FakeCharts.made.values() if c.chart_type == "text")
    assert text.chart_options["content"] == "<p>4,200 agreements in all.</p>"
    db.commit.assert_awaited()


@pytest.mark.asyncio
async def test_the_summary_stays_when_the_dropped_chart_was_not_in_it():
    regen = AsyncMock()
    meta = {"key_insight": "kept"}
    with patch("ee.modules.ai.services.dashboard_llm_planner.regenerate_executive_copy_from_real_data", new=regen):
        await G._summary_without({"Padding chart"}, db=None, chart_svc=None, dashboard_id=None, plan_meta=meta,
                                 widget_previews=[], prompt="", data_source_name="", model_id=None, user_id=None,
                                 currency=None, workflow_state={"dashboard_executed_sections": [
                                     {"title": "Agreements", "status": "complete", "data": [{"n": 1}]}]})
    regen.assert_not_awaited()
    assert meta == {"key_insight": "kept"}
