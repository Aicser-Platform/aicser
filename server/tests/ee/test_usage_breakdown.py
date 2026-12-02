"""Billing > Usage reads every model call, names only the organization's own models on the hosted service."""
import os
import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import text

from ee.modules.pricing.usage_tracker import PLATFORM_AI, get_usage_breakdown, without_platform_models


def test_aicsers_models_read_as_one_and_own_models_keep_their_name():
    def row(model, tokens, **more):
        return {"model": model, "provider": "Openrouter", "requests": 1, "tokens": tokens, "prompt_tokens": tokens,
                "completion_tokens": 0, "cost_usd": 0.5, **more}

    out = without_platform_models({"by_model": [row("glm-x", 10), row("deepseek-y", 5), row("gemini-mine", 7)],
                                   "daily_trend_by_model": [row("glm-x", 1, date="2026-11-20"), row("deepseek-y", 2, date="2026-11-20")],
                                   "by_user": [1]}, {"gemini-mine"})
    assert [(r["model"], r["tokens"], r["cost_usd"]) for r in out["by_model"]] == [(PLATFORM_AI, 15, 1.0), ("gemini-mine", 7, 0.5)]
    assert [(r["model"], r["tokens"]) for r in out["daily_trend_by_model"]] == [(PLATFORM_AI, 3)]
    assert out["by_user"] == [1]


@pytest.mark.skipif(os.getenv("SANDBOX_TEST_DATABASE") != "1", reason="needs the test database")
async def test_agent_calls_count_with_their_price_and_calls_without_one_at_list_price():
    from src.db import session as S

    await S.async_engine.dispose()
    org = str(uuid.uuid4())
    async with S.async_session() as db:
        for rid, cost, tokens in (("agent:1", 0.25, 100), ("agent:1", None, 1000), ("chat-2", 0.0, 10)):
            await db.execute(text("""INSERT INTO llm_audit_log (organization_id, user_id, request_id, provider, model,
                prompt_tokens, completion_tokens, total_tokens, cost_usd, success, valid_output, is_final, created_at)
                VALUES (:o, 'u', :r, 'OpenAI', 'gpt-4o-mini', :t, 0, :t, :c, true, true, true, :n)"""),
                {"o": org, "r": rid, "t": tokens, "c": cost, "n": datetime.now(timezone.utc)})
        await db.flush()
        out = await get_usage_breakdown(org, db, days=7)
        await db.rollback()
    await S.async_engine.dispose()
    assert out["by_model"][0]["tokens"] == 1110 and out["by_model"][0]["requests"] == 2
    assert out["by_model"][0]["cost_usd"] > 0.25  # the unpriced call is counted at its list price
    assert out["daily_trend"][0]["tokens"] == 1110 and out["by_user"][0]["tokens"] == 1110
