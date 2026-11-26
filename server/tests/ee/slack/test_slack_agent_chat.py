"""Slack asks run as the matching Aicser member, through the channel's AI agent, and reply in the thread."""
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from ee.modules.slack import agent_chat as SC

BOUND = {"organization_id": "11111111-1111-1111-1111-111111111111", "data_source_id": "ds-1", "channel_agents": {"C1": "agent-1"}}
EVENT = {"channel": "C1", "ts": "100.1", "user": "U1"}


def test_channel_agent():
    assert SC.channel_agent(BOUND, "C1") == "agent-1"
    assert SC.channel_agent(BOUND, "C2") is None
    assert SC.channel_agent({}, "C1") is None


@pytest.mark.asyncio
async def test_stranger_is_refused_and_nothing_runs():
    posts = AsyncMock(return_value=True)
    with patch.object(SC, "slack_email", AsyncMock(return_value="who@example.com")), \
         patch.object(SC, "member_by_email", AsyncMock(return_value=None)), patch.object(SC, "post", posts), \
         patch("src.modules.agent.service.start_task", AsyncMock()) as start:
        await SC.handle(bound=BOUND, event=EVENT, question="sales last week")
    start.assert_not_called()
    assert "members" in posts.call_args.args[1]


@pytest.mark.asyncio
async def test_member_runs_through_channel_agent_and_replies_in_thread():
    scope = {"id": "agent-1", "name": "Sales helper", "system_prompt": "x", "data_source_ids": ["ds-9"], "project_id": "p-1"}
    with patch.object(SC, "slack_email", AsyncMock(return_value="me@example.com")), \
         patch.object(SC, "member_by_email", AsyncMock(return_value="u-1")), patch.object(SC, "post", AsyncMock()), \
         patch.object(SC, "_waiting_question", AsyncMock(return_value=None)), \
         patch("ee.modules.embed.agents.run_scope", AsyncMock(return_value=scope)), \
         patch("src.modules.agent.service.start_task", AsyncMock(return_value={"id": "r"})) as start:
        await SC.handle(bound=BOUND, event=EVENT, question="sales last week")
    kw = start.call_args.kwargs
    assert kw["user_id"] == "u-1" and kw["trigger"] == "slack" and kw["data_source_id"] == "ds-9" and kw["project_id"] == "p-1"
    ctx = kw["extra_context"]
    assert ctx["reply_on"] == "slack" and ctx["slack"] == {"channel": "C1", "thread_ts": "100.1"} and ctx["ai_agent_name"] == "Sales helper"


@pytest.mark.asyncio
async def test_finished_reply_goes_to_thread():
    posts = AsyncMock(return_value=True)
    run = SimpleNamespace(status="completed", result={"answer": "Up 4%."}, context={"reply_on": "slack", "slack": {"channel": "C1", "thread_ts": "100.1"}})
    with patch.object(SC, "post", posts):
        await SC.send_finished(run, "https://x/task")
    assert posts.call_args.args[0] == "C1" and posts.call_args.args[2] == "100.1" and "Up 4%." in posts.call_args.args[1]


@pytest.mark.asyncio
async def test_teams_stranger_is_refused():
    from ee.modules.teams import handlers as H

    activity = {"type": "message", "text": "sales?", "conversation": {"id": "c", "tenantId": "t"}, "from": {"id": "29:x"},
                "serviceUrl": "https://smba.trafficmanager.net/amer/"}
    replies = AsyncMock()
    with patch("ee.modules.slack.channel_ask.find_channel_ask", AsyncMock(return_value=BOUND)), \
         patch.object(H, "teams_email", AsyncMock(return_value="who@example.com")), \
         patch("ee.modules.slack.agent_chat.member_by_email", AsyncMock(return_value=None)), \
         patch.object(H, "reply_to_activity", replies), \
         patch("ee.modules.slack.channel_ask.run_channel_ask", AsyncMock()) as ask:
        await H.handle_teams_activity(activity)
    ask.assert_not_called()
    assert "members" in replies.call_args.args[1]
