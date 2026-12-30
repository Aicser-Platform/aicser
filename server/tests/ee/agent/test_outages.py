"""An AI model that can't answer pauses the task; it carries on by itself and fails only when it lasts too long."""

from datetime import datetime, timedelta, timezone

import pytest

from src.modules.agent import loop as L
from src.modules.agent import outages as O
from tests.ee.agent.test_agent_loop import LLM, _ctx, _tools, store  # noqa: F401  (fixtures)
from ee.modules.ai.services.litellm_service import _provider_down, _try_later

NOW = datetime(2026, 11, 25, 9, 0, tzinfo=timezone.utc)


class Flaky(LLM):
    """Fails its next ``down`` calls, then answers."""

    def __init__(self, script, down, **fail):
        super().__init__(script)
        self.down, self.fail = down, {"success": False, "error": "Connection error.", **fail}

    async def generate_completion_with_tools(self, **kw):
        if self.down:
            self.down -= 1
            return dict(self.fail)
        return await super().generate_completion_with_tools(**kw)


@pytest.fixture(autouse=True)
def _fast(monkeypatch):
    import src.modules.agent.notify as N

    async def quiet(*a, **k):
        return None

    monkeypatch.setattr(N, "notify_outage", quiet)
    monkeypatch.setattr(L, "MODEL_RETRY_WAIT_S", 0)


def test_tries_again_further_apart_and_gives_up_after_the_limit():
    ctx = {}
    waits = []
    now = NOW
    for _ in range(8):
        p = O.pending_for(ctx, code="model_unavailable", error="x", now=now)
        waits.append(round((datetime.fromisoformat(p["until"]) - now).total_seconds() / 60))
        now = datetime.fromisoformat(p["until"])
    assert waits == [1, 2, 5, 10, 15, 30, 30, 30]
    assert O.pending_for(ctx, code="model_unavailable", error="x", now=NOW + timedelta(hours=25)) is None
    assert O.back(ctx) is True and O.back(ctx) is False
    assert O.pending_for({}, code="provider_out_of_credit", error="x", now=NOW)["until"] == (NOW + timedelta(minutes=10)).isoformat()


def test_waiting_is_not_counted_as_working():
    ctx = {}
    O.shift_clock(ctx, NOW, (NOW + timedelta(minutes=1)).isoformat(), now=NOW + timedelta(minutes=41))
    assert ctx["segment_started"] == (NOW + timedelta(minutes=40)).isoformat()


def test_which_failures_are_worth_trying_elsewhere_or_later():
    assert _provider_down("litellm.APIConnectionError: Connection error.")
    assert _provider_down("Error code: 402 - insufficient credits", 402)
    assert _provider_down("upstream", 503)
    # A gateway refusing the whole account is an outage, not a bad request.
    assert _provider_down("Request path cannot be relayed", 400) and _try_later("Request path cannot be relayed", 400)
    assert not _provider_down("context_length_exceeded", 400)
    assert _try_later("Connection error.") and _try_later("rate limit", 429)
    assert not _try_later("This model's maximum context length is 8192", 400)
    assert not _try_later("AuthenticationError: incorrect api key", 401)


@pytest.mark.asyncio
async def test_pauses_then_carries_on_where_it_was(store, monkeypatch):  # noqa: F811
    _ctx(monkeypatch)
    rid = store.new_run()
    llm = Flaky([("Revenue is 435.", [])], down=3)
    assert await L.run_agent(rid, llm) == "waiting_event"
    run = store.runs[rid]
    assert run.pending["kind"] == "outage" and run.pending["until"]
    # Said once, not at every try.
    llm.down = 3
    first = run.pending["call_id"]
    assert await L.run_agent(rid, llm, decided={"type": "wait", "call_id": first, "woke": "time"}) == "waiting_event"
    assert sum(1 for s in store.steps[rid] if s.get("status") == "waiting") == 1
    assert await L.run_agent(rid, llm, decided={"type": "wait", "call_id": run.pending["call_id"], "woke": "message",
                                               "event": {"text": "Only 2026 please"}}) == "completed"
    assert {"role": "user", "content": "Only 2026 please"} in llm.seen[-1]
    assert "outage" not in (store.runs[rid].context or {})


@pytest.mark.asyncio
@pytest.mark.parametrize("fail,code", [({"try_later": False}, "model_unavailable"), ({"error_code": "BUDGET_EXCEEDED"}, "budget_exceeded")])
async def test_a_refusal_or_a_limit_is_final(store, monkeypatch, fail, code):  # noqa: F811
    _ctx(monkeypatch)
    rid = store.new_run()
    assert await L.run_agent(rid, Flaky([], down=9, **fail)) == "failed"
    assert store.runs[rid].status == "failed"


@pytest.mark.asyncio
async def test_a_finished_answer_is_shown_when_only_its_check_could_not_run(store, monkeypatch):  # noqa: F811
    """The dashboard was built and the answer written; the model then failed on the rewrite and the task said "failed"."""
    import src.modules.agent.answer_check as AC

    _ctx(monkeypatch)
    monkeypatch.setattr(AC, "answer_problems", lambda text: ["Say it more plainly."])
    rid = store.new_run()

    class OutAfterTheAnswer(Flaky):
        async def generate_completion_with_tools(self, **kw):
            if self.seen:  # the first answer was given: nothing answers any more
                return dict(self.fail)
            return await super().generate_completion_with_tools(**kw)

    assert await L.run_agent(rid, OutAfterTheAnswer([("Your dashboard is ready.", [])], down=0)) == "completed"
    assert "Your dashboard is ready." in str(store.runs[rid].result)


@pytest.mark.asyncio
async def test_best_available_moves_to_the_next_model_but_a_picked_one_stays(store, monkeypatch):  # noqa: F811
    _ctx(monkeypatch)

    class Two(Flaky):
        asked: list = []

        def next_model_id(self, failed):
            return "backup"

        async def generate_completion_with_tools(self, **kw):
            self.asked.append(kw.get("model_id"))
            return await super().generate_completion_with_tools(**kw)

    llm = Two([("Done.", [])], down=2)
    llm.asked = []
    assert await L.run_agent(store.new_run(), llm) == "completed"
    assert llm.asked[-1] == "backup" and llm.asked[0] != "backup"

    llm = Two([("Done.", [])], down=2)
    llm.asked = []
    rid = store.new_run()
    store.runs[rid].context = {**(store.runs[rid].context or {}), "model_id": "mine"}
    assert await L.run_agent(rid, llm) == "completed"
    assert "backup" not in llm.asked
