"""Guarded agent task states, the AI balance warning threshold, and the server's own check on what can be asked."""

import pytest


def test_a_stopped_task_only_starts_again_through_a_follow_up():
    from src.modules.agent import states as S

    assert S.may("running", "cancelled") and S.may("cancelled", "cancelled")
    assert not S.may("cancelled", "waiting_event") and not S.may("cancelled", "running")
    assert S.may("cancelled", "queued") and S.may("completed", "queued")
    assert not S.may("completed", "failed") and not S.may("queued", "completed")
    assert "cancelled" not in S.sources("waiting_event") and "running" in S.sources("waiting_event")
    assert set(S.sources("queued")) == {"queued", "running", "waiting_approval", "waiting_event", "completed", "failed", "cancelled"}


def test_the_balance_warning_comes_before_the_money_runs_out():
    from src.modules.ai.provider_watch import is_low

    assert is_low(20, 1.5) and is_low(100, 15) and not is_low(100, 40) and not is_low(20, 10)


@pytest.mark.parametrize("mode,fields,refused", [
    ("standard", {}, True),
    ("predictive", {}, True),
    ("auto", {}, False),
    ("conversational", {}, False),
    ("standard", {"data_source_id": "ds1"}, False),
    ("standard", {"attachments": [{"type": "image"}]}, False),
    ("standard", {"agent_id": "a1"}, False),
])
def test_only_a_mode_built_on_data_needs_a_source(mode, fields, refused):
    from fastapi import HTTPException

    from src.modules.ai.api_streaming import ChatRequestSchema, _refuse_data_mode_without_data

    class Url:
        url = "http://x/api/ai/analyze"

    req = ChatRequestSchema(query="q", analysis_mode=mode, conversation_id="c", **fields)
    if refused:
        with pytest.raises(HTTPException) as e:
            _refuse_data_mode_without_data(req, Url())
        assert e.value.status_code == 422 and e.value.detail["code"] == "needs_data_source"
    else:
        _refuse_data_mode_without_data(req, Url())


def test_calls_from_inside_the_server_bring_their_own_scope():
    from src.modules.ai.api_streaming import ChatRequestSchema, _refuse_data_mode_without_data

    class Inside:
        url = "http://x/messaging"

    _refuse_data_mode_without_data(ChatRequestSchema(query="q", analysis_mode="standard", conversation_id="c"), Inside())
