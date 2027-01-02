"""A routine speaks when it has something to say: a new result, or a failure the first time."""

from types import SimpleNamespace

import pytest

from src.modules.agent import notify as N


@pytest.fixture
def told(monkeypatch):
    state: dict = {}

    async def worth_it(user_id, topic, fp, **_k):
        return state.get((user_id, topic)) != fp

    async def noted(user_id, topic, fp, **_k):
        state[(user_id, topic)] = fp

    monkeypatch.setattr("src.modules.notifications.attention.worth_it", worth_it)
    monkeypatch.setattr("src.modules.notifications.attention.noted", noted)
    return state


def run(status="completed", answer="Sales are up 4%.", schedule="s1"):
    return SimpleNamespace(status=status, user_id="u1", result={"answer": answer},
                           context={"schedule_id": schedule} if schedule else {})


@pytest.mark.asyncio
async def test_the_same_result_is_not_sent_again_and_a_new_one_is(told):
    assert await N._worth_saying(run())
    assert not await N._worth_saying(run(answer="Sales  are up 4%."))
    assert await N._worth_saying(run(answer="Sales are up 6%."))
    assert await N._worth_saying(run(schedule=None))  # someone asked: always answered


@pytest.mark.asyncio
async def test_a_failure_is_said_once_until_it_recovers(told):
    assert await N._worth_saying(run(status="failed"))
    assert not await N._worth_saying(run(status="failed"))
    assert await N._worth_saying(run(answer="Back to normal."))
    assert await N._worth_saying(run(status="failed"))
