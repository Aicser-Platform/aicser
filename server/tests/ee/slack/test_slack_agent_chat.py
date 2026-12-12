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
async def test_member_runs_through_channel_agent_in_thread_conversation():
    from ee.modules.agent import channel_chat as CC

    scope = {"id": "agent-1", "name": "Sales helper", "system_prompt": "x", "data_source_ids": ["ds-9"], "project_id": "p-1"}
    with patch.object(SC, "slack_email", AsyncMock(return_value="me@example.com")), \
         patch.object(SC, "member_by_email", AsyncMock(return_value="u-1")), patch.object(SC, "post", AsyncMock()) as posts, \
         patch.object(CC, "remember_handle", AsyncMock()) as remembered, \
         patch.object(CC, "_thread_runs", AsyncMock(return_value=[])), patch.object(CC, "_conversation", AsyncMock(return_value="conv-1")), \
         patch("ee.modules.embed.agents.run_scope", AsyncMock(return_value=scope)), \
         patch("src.modules.agent.service.start_task", AsyncMock(return_value={"id": "r"})) as start:
        await SC.handle(bound=BOUND, event=EVENT, question="sales last week")
    kw = start.call_args.kwargs
    assert kw["user_id"] == "u-1" and kw["trigger"] == "slack" and kw["data_source_id"] == "ds-9" and kw["project_id"] == "p-1"
    assert kw["conversation_id"] == "conv-1" and kw["record_turn"] is True
    ctx = kw["extra_context"]
    assert ctx["reply_on"] == "slack" and ctx["slack"] == {"channel": "C1", "thread_ts": "100.1", "team": None} and ctx["ai_agent_name"] == "Sales helper"
    assert ctx["thread_key"] == "slack:C1:100.1"
    remembered.assert_awaited_with("u-1", "slack", {"user": "U1"})
    assert "On it" in posts.call_args.args[1]


@pytest.mark.asyncio
async def test_follow_up_keeps_the_thread_conversation_and_reply_answers_question():
    from ee.modules.agent import channel_chat as CC

    earlier = SimpleNamespace(conversation_id="conv-7", status="completed", pending=None)
    with patch.object(CC, "_thread_runs", AsyncMock(return_value=[earlier])), \
         patch("src.modules.agent.service.start_task", AsyncMock(return_value={"id": "r"})) as start:
        await CC.chat_task(user_id="u-1", org_id="o", question="and by region?", channel="slack", where={}, thread_key="k")
    assert start.call_args.kwargs["conversation_id"] == "conv-7"
    asking = SimpleNamespace(conversation_id="conv-7", status="waiting_approval", pending={"type": "question"})
    with patch.object(CC, "_thread_runs", AsyncMock(return_value=[asking])), \
         patch("src.modules.agent.service.answer", AsyncMock()) as answered, \
         patch("src.modules.agent.service.start_task", AsyncMock()) as start:
        say = await CC.chat_task(user_id="u-1", org_id="o", question="Q3 only", channel="slack", where={}, thread_key="k")
    answered.assert_awaited_once() and start.assert_not_called()
    assert "carrying on" in say


@pytest.mark.asyncio
async def test_waiting_task_gets_buttons_in_its_thread_and_finished_answer():
    from ee.modules.agent import channel_chat as CC

    run = SimpleNamespace(id="r1", goal="Send the report", plan=None, status="completed", result={"answer": "Up 4%."},
                          context={"reply_on": "slack", "slack": {"channel": "C1", "thread_ts": "100.1"}}, user_id="u-1")
    with patch.object(SC, "post_to", AsyncMock(return_value=True)) as sent:
        await CC.notify_run(run, "waiting", {"type": "approval", "description": "Email the CFO"}, "https://x/task")
        await CC.notify_run(run, "finished", None, "https://x/task")
    where, text, buttons = sent.await_args_list[0].args
    assert where == {"channel": "C1", "thread_ts": "100.1"} and "Email the CFO" in text
    assert [b[1] for b in buttons] == ["ok", "no"] and buttons[0][2] == "r1"
    assert "Up 4%." in sent.await_args_list[1].args[1] and sent.await_args_list[1].args[2] is None


@pytest.mark.asyncio
async def test_button_acts_as_the_member_who_pressed():
    payload = {"actions": [{"value": "ok:r1"}], "user": {"id": "U1"}, "team": {"id": "T1"},
               "response_url": "https://hooks.slack.com/actions/x", "message": {"text": "This step needs your OK"}}
    with patch("ee.modules.slack.channel_ask.find_channel_ask", AsyncMock(return_value=BOUND)), \
         patch.object(SC, "slack_email", AsyncMock(return_value="me@example.com")), \
         patch.object(SC, "member_by_email", AsyncMock(return_value="u-1")), \
         patch("ee.modules.agent.channel_chat.act", AsyncMock(return_value="Allowed.")) as act, \
         patch("httpx.AsyncClient.post", AsyncMock()):
        await SC.on_button(payload)
    act.assert_awaited_once_with("r1", "ok", "u-1")


@pytest.mark.asyncio
async def test_unwatched_task_reaches_person_on_chosen_apps_only():
    from ee.modules.agent import channel_chat as CC

    run = SimpleNamespace(id="r2", goal="Morning brief", plan=None, status="completed", result={"answer": "Sales up."},
                          context={"schedule_id": "s"}, user_id="u-1", unattended=True, trigger="schedule")
    settings = {"chat_handles": {"slack": {"user": "U1"}, "teams": {"service_url": "https://smba.trafficmanager.net/x", "conversation_id": "a"}},
                "reach_on": ["slack"]}
    with patch.object(CC, "_settings", AsyncMock(return_value=settings)), \
         patch("src.db.session.async_session") as session, \
         patch.object(SC, "post_to", AsyncMock(return_value=True)) as slack_sent, \
         patch("ee.modules.teams.agent_chat.post_to", AsyncMock(return_value=True)) as teams_sent:
        db = AsyncMock()
        db.execute.return_value.scalar = lambda: None
        session.return_value.__aenter__.return_value = db
        await CC.notify_run(run, "finished", None, "https://x/task")
    assert slack_sent.await_args.args[0] == {"channel": "U1", "thread_ts": None, "team": None} and "Sales up." in slack_sent.await_args.args[1]
    teams_sent.assert_not_called()


@pytest.mark.asyncio
async def test_teams_stranger_is_refused():
    from ee.modules.teams import handlers as H

    activity = {"type": "message", "text": "sales?", "conversation": {"id": "c", "tenantId": "t"}, "from": {"id": "29:x"},
                "serviceUrl": "https://smba.trafficmanager.net/amer/"}
    replies = AsyncMock()
    with patch("ee.modules.slack.channel_ask.find_channel_ask", AsyncMock(return_value=BOUND)), \
         patch.object(H, "teams_email", AsyncMock(return_value="who@example.com")), \
         patch("ee.modules.agent.channel_chat.member_by_email", AsyncMock(return_value=None)), \
         patch.object(H, "reply_to_activity", replies), \
         patch("ee.modules.slack.channel_ask.run_channel_ask", AsyncMock()) as ask:
        await H.handle_teams_activity(activity)
    ask.assert_not_called()
    assert "members" in replies.call_args.args[1]


@pytest.mark.asyncio
async def test_thread_chatter_is_left_alone():
    with patch("ee.modules.agent.channel_chat.thread_waits", AsyncMock(return_value=False)), patch.object(SC, "post", AsyncMock()) as posts, \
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


@pytest.mark.asyncio
async def test_teams_member_gets_an_agent_task_and_card_buttons_work():
    from ee.modules.agent import channel_chat as CC
    from ee.modules.teams import agent_chat as TC

    activity = {"type": "message", "text": "sales?", "id": "a1", "serviceUrl": "https://smba.trafficmanager.net/amer/",
                "conversation": {"id": "conv-x", "conversationType": "personal"}, "from": {"id": "29:x"}}
    with patch.object(CC, "remember_handle", AsyncMock()) as remembered, \
         patch.object(CC, "chat_task", AsyncMock(return_value="On it.")) as task:
        say = await TC.handle(activity, bound=BOUND, user_id="u-1", text="sales?")
    assert say == "On it." and task.await_args.kwargs["thread_key"] == "teams:conv-x" and task.await_args.kwargs["channel"] == "teams"
    remembered.assert_awaited_once()
    with patch.object(CC, "remember_handle", AsyncMock()), patch.object(CC, "act", AsyncMock(return_value="Allowed.")) as act:
        say = await TC.handle({**activity, "text": "", "value": {"aicser_agent": "ok", "run": "r1"}}, bound=BOUND, user_id="u-1", text="")
    act.assert_awaited_once_with("r1", "ok", "u-1") and None
    assert say == "Allowed."
    card = TC._card("Needs your OK", [("Allow", "ok", "r1")])
    assert card["content"]["actions"][0]["data"] == {"aicser_agent": "ok", "run": "r1"}


@pytest.mark.asyncio
async def test_chat_files_only_from_the_apps_own_hosts_and_capped():
    from ee.modules.agent import channel_chat as CC

    assert await CC.fetch_file("https://evil.example/x.pdf", "x.pdf", allowed_hosts=("files.slack.com",), token="t") is None
    assert await CC.fetch_file("http://files.slack.com/x.pdf", "x.pdf", allowed_hosts=("files.slack.com",), token="t") is None
    assert await CC.fetch_file("https://files.slack.com.evil.example/x", "x", allowed_hosts=("files.slack.com",)) is None

    class Stream:
        status_code = 200
        headers = {"content-type": "application/pdf"}

        def __init__(self, parts):
            self.parts = parts

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def aiter_bytes(self):
            for p in self.parts:
                yield p

    with patch("httpx.AsyncClient.stream", lambda *a, **k: Stream([b"%PDF-1.4 hi"])):
        got = await CC.fetch_file("https://files.slack.com/f/x.pdf", "x.pdf", allowed_hosts=("files.slack.com",), token="t")
    assert got["name"] == "x.pdf" and got["mime_type"] == "application/pdf" and got["base64"]
    with patch("httpx.AsyncClient.stream", lambda *a, **k: Stream([b"x" * (CC.MAX_FILE_BYTES + 1)])):
        assert await CC.fetch_file("https://files.slack.com/f/big", "big", allowed_hosts=("files.slack.com",)) is None


@pytest.mark.asyncio
async def test_teams_channel_uses_its_ai_agent():
    from ee.modules.agent import channel_chat as CC
    from ee.modules.teams import agent_chat as TC

    bound = {**BOUND, "channel_agents": {"19:chan@thread.tacv2": "agent-7"}}
    activity = {"type": "message", "text": "pipeline?", "id": "a1", "serviceUrl": "https://smba.trafficmanager.net/amer/",
                "conversation": {"id": "19:chan@thread.tacv2;messageid=1", "conversationType": "channel"},
                "channelData": {"channel": {"id": "19:chan@thread.tacv2", "name": "Sales"}, "team": {"name": "Acme"}}}
    with patch.object(TC, "_seen_channel", AsyncMock()) as seen, patch.object(CC, "chat_task", AsyncMock(return_value="On it.")) as task:
        await TC.handle(activity, bound=bound, user_id="u-1", text="pipeline?")
    assert task.await_args.kwargs["agent_id"] == "agent-7"
    seen.assert_awaited_once()


@pytest.mark.asyncio
async def test_finished_chart_goes_into_the_thread():
    from ee.modules.agent import channel_chat as CC

    run = SimpleNamespace(id="r1", goal="Chart sales", plan=None, status="completed", result={"answer": "Here it is."},
                          context={"reply_on": "slack", "slack": {"channel": "C1", "thread_ts": "1.0"}}, user_id="u-1")
    with patch.object(SC, "post_to", AsyncMock(return_value=True)), \
         patch.object(CC, "chart_images", AsyncMock(return_value=[("Sales", b"png")])), \
         patch.object(SC, "post_image", AsyncMock(return_value=True)) as image:
        await CC.notify_run(run, "finished", None, "https://x")
    image.assert_awaited_once_with({"channel": "C1", "thread_ts": "1.0"}, "Sales", b"png")


@pytest.mark.asyncio
async def test_teams_tenant_claimed_only_by_one_orgs_admin():
    import json
    import uuid

    import sqlalchemy as sa
    from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session
    from ee.modules.teams.handlers import _claim_tenant

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    org, user, tenant = str(uuid.uuid4()), str(uuid.uuid4()), f"tenant-{uuid.uuid4().hex[:8]}"
    made_role, role = False, None
    email = f"admin-{user[:8]}@example.com"
    try:
        async with engine.begin() as c:
            await c.execute(sa.text("INSERT INTO organizations (id, name, settings) VALUES (:o, 'T', CAST(:s AS jsonb))"),
                            {"o": org, "s": json.dumps({"channel_ask": {"data_source_id": "ds"}})})
            await c.execute(sa.text("INSERT INTO users (id, user_id, email, username, is_active) VALUES (:u, :u, :e, :e, true)"),
                            {"u": user, "e": email})
            role = (await c.execute(sa.text("SELECT id FROM roles WHERE name = 'org_admin' LIMIT 1"))).scalar()
            made_role = role is None  # an unseeded test database: the role this check reads
            if made_role:
                scope = (await c.execute(sa.text("SELECT udt_name FROM information_schema.columns "
                                                 "WHERE table_name = 'roles' AND column_name = 'scope'"))).scalar()
                role = (await c.execute(sa.text(f"INSERT INTO roles (name, display_name, scope) VALUES ('org_admin', "
                                                f"'Organization admin', CAST('organization' AS {scope})) RETURNING id"))).scalar()
            await c.execute(sa.text("INSERT INTO user_roles (id, user_id, role_id, organization_id, is_active, is_deleted) "
                                    "VALUES (gen_random_uuid(), :u, :r, :o, true, false)"), {"u": user, "r": role, "o": org})
        async with AsyncSession(engine) as db:
            assert await _claim_tenant(db, tenant, "someone-else@example.com") is None
            got = await _claim_tenant(db, tenant, email)
            assert got and got["organization_id"] == org and got["teams_tenant_id"] == tenant
            assert await _claim_tenant(db, tenant, email) is None  # taken: never moved or claimed twice
    finally:
        async with engine.begin() as c:
            await c.execute(sa.text("DELETE FROM user_roles WHERE user_id = :u"), {"u": user})
            await c.execute(sa.text("DELETE FROM users WHERE id = :u"), {"u": user})
            await c.execute(sa.text("DELETE FROM organizations WHERE id = :o"), {"o": org})
            if made_role:
                await c.execute(sa.text("DELETE FROM roles WHERE id = :r"), {"r": role})
        await engine.dispose()


@pytest.mark.asyncio
async def test_each_workspace_uses_its_own_install_and_state_is_signed():
    from ee.modules.slack import router as SR

    SC._TOKENS.clear()
    with patch("src.db.session.async_session") as session, patch.dict("os.environ", {"SLACK_BOT_TOKEN": "xoxb-server"}), \
         patch("src.modules.data.utils.credentials.decrypt_text", lambda v: "xoxb-" + v):
        db = AsyncMock()
        db.execute.return_value.scalar = lambda: "acme"
        session.return_value.__aenter__.return_value = db
        assert await SC.token_for("T-acme") == "xoxb-acme"
        assert await SC.token_for(None) == "xoxb-server"
    state = SR._state("org-1", "user-1")
    assert SR._check_state(state) == ("org-1", "user-1")
    import base64

    org, user, exp, sig = base64.urlsafe_b64decode(state).decode().split(":")
    forged = base64.urlsafe_b64encode(f"org-2:{user}:{exp}:{sig}".encode()).decode()
    assert SR._check_state(forged) is None
    assert SR._public({"slack_bot_token": "sealed", "slack_team_id": "T1"}) == {"slack_team_id": "T1", "installed": True}


@pytest.mark.asyncio
async def test_a_workspace_taken_by_another_organization_cannot_be_claimed():
    from fastapi import HTTPException

    from ee.modules.slack import router as SR

    db = AsyncMock()
    db.execute.return_value.first = lambda: (1,)
    with patch.object(SR, "_require_admin", AsyncMock(return_value="u-1")), \
         patch.object(SR, "_org_id", lambda p: "11111111-1111-1111-1111-111111111111"):
        with pytest.raises(HTTPException) as err:
            await SR.put_slack_settings(SR.ChannelAskSettings(teams_tenant_id="tenant-of-someone-else"), db=db, payload={})
    assert err.value.status_code == 409


def test_slack_addresses_say_when_slack_cannot_reach_them():
    from ee.modules.slack import router as SR

    with patch.dict("os.environ", {"PUBLIC_URL": "https://abc.ngrok-free.app/"}):
        a = SR.addresses()
    assert a == {"events": "https://abc.ngrok-free.app/api/slack/events",
                 "interactions": "https://abc.ngrok-free.app/api/slack/interactions",
                 "redirect": "https://abc.ngrok-free.app/api/slack/oauth/callback", "reachable": True}
    for local in ("http://localhost:3001", "https://localhost:3001", "https://192.168.1.5", "https://aicser.local"):
        with patch.dict("os.environ", {"PUBLIC_URL": local}):
            assert SR.addresses()["reachable"] is False, local
