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

    from starlette.datastructures import URL

    class Url:  # the query string must not hide the path (it did: ?stream=false skipped the rule)
        url = URL("http://x/api/ai/analyze?stream=false")

    req = ChatRequestSchema(query="q", analysis_mode=mode, conversation_id="c", **fields)
    if refused:
        with pytest.raises(HTTPException) as e:
            _refuse_data_mode_without_data(req, Url())
        assert e.value.status_code == 422 and e.value.detail["code"] == "needs_data_source"
    else:
        _refuse_data_mode_without_data(req, Url())


def test_calls_from_inside_the_server_bring_their_own_scope():
    from src.modules.ai.api_streaming import ChatRequestSchema, _refuse_data_mode_without_data

    from starlette.datastructures import URL

    class Inside:
        url = URL("http://x/messaging?next=/analyze")

    _refuse_data_mode_without_data(ChatRequestSchema(query="q", analysis_mode="standard", conversation_id="c"), Inside())


def test_one_rule_says_where_a_question_goes():
    from src.modules.ai.question_route import decide

    assert decide("agent", has_data=False).route == "agent"
    assert decide("auto", has_data=False, files=["Plan.DOCX"]).route == "agent"
    assert decide("auto", has_data=False).route == "ask" and decide("auto", has_data=False).refused is None
    assert decide("predictive", has_data=False).refused == "needs_data_source"
    assert decide("predictive", has_data=False, files=["sales.csv"]).refused is None
    assert decide("standard", has_data=False, agent_can_act=True).route == "agent"
    assert decide("standard", has_data=False, agent_can_act=False, agent_has_data=True).mode == "auto"
    assert decide("standard", has_data=False, agent_can_act=False).mode == "ai_search"


def test_a_clear_drop_in_answer_quality_is_said_and_a_quiet_week_is_not():
    from src.modules.ai.quality_watch import drops

    before = {"total_turns": 200, "avg_grounding_score": 0.82, "thumbs_up_rate": 0.8, "error_rate": 0.02}
    worse = {"total_turns": 40, "avg_grounding_score": 0.65, "thumbs_up_rate": 0.6, "error_rate": 0.09}
    said = drops(worse, before)
    assert len(said) == 3 and "82% to 65%" in said[0]
    assert drops({**worse, "total_turns": 5}, before) == []
    assert drops({**before, "total_turns": 40}, before) == []


def test_the_cap_table_adds_up_by_shareholder_and_class():
    from src.modules.company.data_room import cap_table

    holders = {"a": {"name": "Sokha", "kind": "Founder"}, "b": {"name": "Seed Fund", "kind": "Investor"}}
    rows = cap_table(holders, [{"shareholder": "a", "share_class": "Ordinary", "shares": 600},
                               {"shareholder": "a", "share_class": "Ordinary", "shares": 200},
                               {"shareholder": "b", "share_class": "Preferred", "shares": 200}])
    assert rows[0] == {"shareholder": "Sokha", "kind": "Founder", "share_class": "Ordinary", "shares": 800.0, "ownership": "80.00%"}
    assert rows[1]["ownership"] == "20.00%"


def test_the_cap_table_template_is_a_valid_app():
    from src.modules.apps.spec import TEMPLATES, parse

    spec = parse(dict(TEMPLATES["cap_table"]))
    assert spec.entity("holdings") and spec.entity("shareholders")


@pytest.mark.asyncio
async def test_chat_app_buttons_decide_app_and_workflow_approvals_as_the_person(monkeypatch):
    from src.modules.agent import channel_chat as CC

    calls = []

    async def app_decide(item, user, decision, note=None):
        calls.append(("app", item, user, decision))

    async def wf_decide(aid, user, approve, note=None):
        calls.append(("workflow", aid, user, approve))

    monkeypatch.setattr("src.modules.apps.work.decide", app_decide)
    monkeypatch.setattr("src.modules.agent.workflow_engine.decide", wf_decide)
    assert await CC.act("a:item-1", "ok", "u1") == "Approved."
    assert await CC.act("w:appr-2", "no", "u1") == "Rejected."
    assert calls == [("app", "item-1", "u1", "approve"), ("workflow", "appr-2", "u1", False)]
    assert CC.buttons_for({"type": "decision"}) == [("Approve", "ok"), ("Reject", "no")]


@pytest.mark.parametrize("q,readable", [
    ("why did sales drop last month", True),
    ("ហេតុអ្វីបានជាការលក់ធ្លាក់ចុះខែមុន", False),   # Khmer
    ("ทำไมยอดขายลดลงเดือนที่แล้ว", False),          # Thai
    ("Tại sao doanh số giảm tháng trước?", False),  # Vietnamese
    ("¿Por qué bajaron las ventas?", False),
    ("revenue by region 2026", True),
])
def test_english_trigger_words_only_judge_english(q, readable):
    from src.modules.ai.utils.routing_utils import keywords_can_read

    assert keywords_can_read(q) is readable
