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


@pytest.mark.asyncio
async def test_thread_chatter_is_left_alone():
    with patch.object(SC, "_thread_waits", AsyncMock(return_value=False)), patch.object(SC, "post", AsyncMock()) as posts, \
         patch.object(SC, "slack_email", AsyncMock()) as who:
        await SC.handle(bound=BOUND, event={**EVENT, "thread_ts": "99.0"}, question="lunch?", reply_only=True)
    who.assert_not_called()
    posts.assert_not_called()


@pytest.mark.asyncio
async def test_events_only_for_aicser():
    import json

    from fastapi import BackgroundTasks

    from ee.modules.slack import router as SR

    async def call(event):
        class Req:
            headers = {}

            async def body(self):
                return json.dumps({"type": "event_callback", "team_id": "T1", "event": event}).encode()

        tasks = BackgroundTasks()
        with patch("ee.modules.slack.verify.slack_request_valid", return_value=True), \
             patch.object(SR, "find_channel_ask", AsyncMock(return_value=BOUND)), \
             patch("src.shared.integration_access.allowed", AsyncMock(return_value=True)):
            await SR.slack_events(Req(), tasks, db=None)
        return [t.kwargs for t in tasks.tasks]

    assert await call({"type": "message", "channel_type": "channel", "text": "hello all", "channel": "C1", "ts": "1"}) == []
    assert await call({"type": "message", "channel_type": "channel", "text": "<@B> hi", "channel": "C1", "ts": "1"}) == []
    assert (await call({"type": "app_mention", "text": "<@B> sales?", "channel": "C1", "ts": "1"}))[0]["reply_only"] is False
    assert (await call({"type": "message", "channel_type": "im", "text": "sales?", "channel": "D1", "ts": "1"}))[0]["question"] == "sales?"
    assert (await call({"type": "message", "channel_type": "channel", "text": "yes, Q3", "channel": "C1", "ts": "2",
                        "thread_ts": "1"}))[0]["reply_only"] is True


@pytest.mark.asyncio
async def test_workspace_routes_only_to_its_own_organization():
    import json
    import uuid

    import sqlalchemy as sa
    from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session
    from ee.modules.slack.channel_ask import find_channel_ask

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    a, b, team = str(uuid.uuid4()), str(uuid.uuid4()), f"T{uuid.uuid4().hex[:8]}"
    try:
        async with engine.begin() as c:
            await c.execute(sa.text("INSERT INTO organizations (id, name, settings) VALUES (:o, 'A', CAST(:s AS jsonb))"),
                            {"o": a, "s": json.dumps({"channel_ask": {"data_source_id": "x", "slack_team_id": team}})})
        async with AsyncSession(engine) as db:
            assert (await find_channel_ask(db, slack_team_id=team))["organization_id"] == a
            with patch("src.core.deployment_mode.is_self_host_deployment", return_value=False):
                assert await find_channel_ask(db, slack_team_id="T-other") is None  # never the org bound elsewhere
        async with engine.begin() as c:  # a second organization claiming the same workspace: neither answers
            await c.execute(sa.text("INSERT INTO organizations (id, name, settings) VALUES (:o, 'B', CAST(:s AS jsonb))"),
                            {"o": b, "s": json.dumps({"channel_ask": {"data_source_id": "y", "slack_team_id": team}})})
        async with AsyncSession(engine) as db:
            assert await find_channel_ask(db, slack_team_id=team) is None
    finally:
        async with engine.begin() as c:
            await c.execute(sa.text("DELETE FROM organizations WHERE id IN (:a, :b)"), {"a": a, "b": b})
        await engine.dispose()
