"""Dashboards: charts named for what they compute, only certain currencies, plain reasons for charts left out."""

import json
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
