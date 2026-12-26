"""Pay for finished work: a task that fails on Aicser's side gives its credits back, once."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from ee.modules.agent import workspace as W


def _run(credits=7, trigger=None, org="org-1"):
    return SimpleNamespace(organization_id=org, user_id="u-1", usage={"credits": credits}, trigger=trigger)


@pytest.mark.asyncio
@pytest.mark.parametrize("code", [None, "model_unavailable"])
async def test_a_task_that_fails_on_our_side_gives_its_credits_back(code):
    charge = AsyncMock(return_value=(True, True, "ok"))
    with patch.object(W, "get_run", AsyncMock(return_value=_run())), \
         patch("src.modules.pricing.usage_tracker.track_ai_credits_idempotent", charge):
        assert await W.refund_failed("run-1", code) == 7
    args = charge.await_args.args
    assert args[0] == "org-1" and args[1] == -7 and args[2] == "agent:run-1:refund"


@pytest.mark.asyncio
@pytest.mark.parametrize("code", ["budget_exceeded", "out_of_credits", "model_daily_limit"])
async def test_a_task_stopped_by_the_customers_own_limit_keeps_its_credits(code):
    charge = AsyncMock()
    with patch.object(W, "get_run", AsyncMock(return_value=_run())), \
         patch("src.modules.pricing.usage_tracker.track_ai_credits_idempotent", charge):
        assert await W.refund_failed("run-1", code) == 0
    charge.assert_not_awaited()


@pytest.mark.asyncio
async def test_nothing_to_give_back_and_repeats_are_free():
    with patch.object(W, "get_run", AsyncMock(return_value=_run(credits=0))):
        assert await W.refund_failed("run-1", None) == 0
    with patch.object(W, "get_run", AsyncMock(return_value=_run(trigger="eval"))):
        assert await W.refund_failed("run-1", None) == 0
    with patch.object(W, "get_run", AsyncMock(return_value=_run())), \
         patch("src.modules.pricing.usage_tracker.track_ai_credits_idempotent", AsyncMock(return_value=(True, False, "dup"))):
        assert await W.refund_failed("run-1", None) == 0
