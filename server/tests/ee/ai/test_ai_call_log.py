"""The AI call log names people, splits tokens in and out, shows cost, and totals the period."""

import uuid

import pytest
from sqlalchemy import text


@pytest.mark.asyncio
async def test_names_tokens_cost_and_totals():
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.registry  # noqa: F401 - every model mapped, whatever ran first
    import src.db.session as session
    from ee.modules.ai.services.audit_log_service import get_llm_audit_log

    maker = async_sessionmaker(create_async_engine(session.async_engine.url, poolclass=NullPool), expire_on_commit=False)
    org, user = str(uuid.uuid4()), str(uuid.uuid4())
    async with maker() as db:
        await db.execute(text("INSERT INTO users (id, user_id, email, username, first_name, last_name, is_active) "
                              "VALUES (:u, :u, :e, :e, 'Dara', 'Sok', true)"), {"u": user, "e": f"d-{user[:8]}@example.com"})
        # The third call was logged without a price: it counts at its model's list rate, as billing counts it.
        for ok, tin, tout, cost, model in ((True, 1000, 120, 0.002, "glm"), (False, 300, 0, None, "glm"),
                                           (True, 1000, 0, None, "glm-5.3")):
            await db.execute(text(
                "INSERT INTO llm_audit_log (id, organization_id, user_id, request_id, provider, model, prompt_tokens, completion_tokens, "
                "total_tokens, success, outcome, cost_usd, node_name, created_at) VALUES (gen_random_uuid(), :o, :u, :r, 'openrouter', :m, "
                ":i, :x, :t, :ok, :out, :c, 'agent_step', now())"),
                {"o": org, "u": user, "r": f"agent:{uuid.uuid4()}", "i": tin, "x": tout, "t": tin + tout, "ok": ok,
                 "out": "success" if ok else "error", "c": cost, "m": model})
        await db.commit()
    try:
        out = await get_llm_audit_log(maker, organization_id=org, days=1)
        assert {r["user_name"] for r in out["items"]} == {"Dara Sok"}
        assert out["totals"] == {"calls": 3, "failed": 1, "prompt_tokens": 2300, "completion_tokens": 120, "cost_usd": 0.0021}
        costs = sorted((r["cost_usd"] for r in out["items"]), key=lambda c: (c is None, c))
        assert costs == [0.000074, 0.002, None]
        assert all(r["request_id"].startswith("agent:") and r["node_name"] == "agent_step" for r in out["items"])
    finally:
        async with maker() as db:
            await db.execute(text("DELETE FROM llm_audit_log WHERE organization_id = :o"), {"o": org})
            await db.execute(text("DELETE FROM users WHERE CAST(id AS text) = :u"), {"u": user})
            await db.commit()
