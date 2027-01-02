"""AI talks: a person starts two assistants talking in a thread; each turn is a task posted under the assistant's name;
the talk ends when one says it's done or the turns run out; people stop and continue it; the organization can turn
talks off. Activity lists a finished talk once, never each turn."""
import uuid
from types import SimpleNamespace

import pytest
import pytest_asyncio
from sqlalchemy import text

from ee.modules.channels import service as S
from ee.modules.channels import talks as T
from src.db.session import async_session

pytestmark = pytest.mark.asyncio(loop_scope="session")


@pytest_asyncio.fixture(autouse=True, loop_scope="session")
async def _fresh_pool():
    from src.db.session import async_engine

    await async_engine.dispose()
    yield


@pytest.fixture
def engine(monkeypatch):
    """The Agent engine stands still: tasks are made, not run. The test plays each turn's end."""
    from ee.modules.embed import agents as A
    from src.modules.agent import service as AS
    from src.modules.channels import realtime

    queued = []

    async def scope(db, agent_id, user_id, org, draft=False):
        return {"id": agent_id, "name": "x", "tools": [], "rules": {}, "project_id": None}

    async def entitled(org, feature):
        return True, ""

    async def enqueue(run_id, decided=None, job_suffix="start"):
        queued.append(run_id)

    async def nothing(*a, **k):
        return None

    monkeypatch.setattr(A, "run_scope", scope)
    monkeypatch.setattr(A, "agent_task_context", lambda s: {"agent_id": s["id"], "ai_agent_name": s["name"]})
    monkeypatch.setattr(AS, "_entitled", entitled)
    monkeypatch.setattr(AS, "_enqueue", enqueue)
    monkeypatch.setattr(realtime, "message", nothing)
    return queued


async def _role(db) -> str:
    found = (await db.execute(text("SELECT id FROM roles WHERE name = 'org_member'"))).scalar()
    if found is None:
        scope = (await db.execute(text("SELECT udt_name FROM information_schema.columns "
                                       "WHERE table_name = 'roles' AND column_name = 'scope'"))).scalar()
        found = (await db.execute(text(f"INSERT INTO roles (name, display_name, scope) VALUES ('org_member', 'org_member', "
                                       f"CAST('organization' AS {scope})) RETURNING id"))).scalar()
    return str(found)


@pytest_asyncio.fixture(loop_scope="session")
async def org():
    org, ana, bo = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    sales, finance = str(uuid.uuid4()), str(uuid.uuid4())
    tag = uuid.uuid4().hex[:8]
    async with async_session() as db:
        await db.execute(text("INSERT INTO organizations (id, name, slug) VALUES (CAST(:o AS uuid), :n, :n)"),
                         {"o": org, "n": f"talks-{tag}"})
        role = await _role(db)
        for uid, who in ((ana, "ana"), (bo, "bo")):
            await db.execute(text("INSERT INTO users (id, email, username, first_name) VALUES (CAST(:u AS uuid), :e, :e, :n)"),
                             {"u": uid, "e": f"{who}-{tag}@example.com", "n": who.title()})
            await db.execute(text("INSERT INTO user_roles (user_id, role_id, organization_id) VALUES "
                                  "(CAST(:u AS uuid), CAST(:r AS uuid), CAST(:o AS uuid))"), {"u": uid, "r": role, "o": org})
        for aid, name in ((sales, "Sales lead"), (finance, "Finance lead")):
            await db.execute(text("INSERT INTO embed_assistants (id, name, organization_id) VALUES "
                                  "(CAST(:a AS uuid), :n, CAST(:o AS uuid))"), {"a": aid, "n": name, "o": org})
        await db.commit()
    ch = await S.create_channel(org, ana, name=f"pricing-{tag}", members=[bo])
    yield SimpleNamespace(id=org, ana=ana, bo=bo, sales=sales, finance=finance, channel=ch["id"])
    async with async_session() as db:
        for sql in ("DELETE FROM ai_talks WHERE organization_id = CAST(:o AS uuid)",
                    "DELETE FROM agent_runs WHERE organization_id = CAST(:o AS uuid)",
                    "DELETE FROM chat_messages WHERE channel_id IN (SELECT id FROM chat_channels WHERE organization_id = CAST(:o AS uuid))",
                    "DELETE FROM chat_members WHERE channel_id IN (SELECT id FROM chat_channels WHERE organization_id = CAST(:o AS uuid))",
                    "DELETE FROM chat_channels WHERE organization_id = CAST(:o AS uuid)",
                    "DELETE FROM embed_assistants WHERE organization_id = CAST(:o AS uuid)",
                    "DELETE FROM user_roles WHERE organization_id = CAST(:o AS uuid)"):
            await db.execute(text(sql), {"o": org})
        await db.execute(text("DELETE FROM users WHERE id IN (CAST(:a AS uuid), CAST(:b AS uuid))"), {"a": ana, "b": bo})
        await db.execute(text("DELETE FROM organizations WHERE id = CAST(:o AS uuid)"), {"o": org})
        await db.commit()


async def _finish(org: str, run_id: str, answer: str, status: str = "completed") -> None:
    from src.modules.agent import workspace as W

    run = await W.get_run(run_id)
    await T.on_run(SimpleNamespace(id=run.id, context=run.context, organization_id=org, status=status,
                                   result={"answer": answer}, goal=run.goal), "finished", None)


async def _thread(o, talk) -> list:
    data = await S.history(o.id, o.ana, o.channel, thread=talk["root_message_id"])
    return [m for m in data["messages"] if m["id"] != talk["root_message_id"]]


async def test_assistants_take_turns_until_one_says_done(engine, org):
    o = org
    talk = await T.start(o.id, o.ana, o.channel, agent_ids=[o.sales, o.finance], goal="Agree a Q3 discount limit")
    assert talk["state"] == "running" and talk["speaking"] == o.sales and len(engine) == 1
    assert [a["name"] for a in talk["agents"]] == ["Sales lead", "Finance lead"]

    await _finish(o.id, engine[0], "I propose up to 15% for annual deals.")
    talk = await T.get(o.id, o.ana, talk["id"])
    assert talk["turns"] == 1 and talk["speaking"] == o.finance and len(engine) == 2
    # The second turn reads the first as outside text, and is told who it is and who it talks with.
    from src.modules.agent import workspace as W

    second = await W.get_run(engine[1])
    assert second.untrusted_seen and "Sales lead" in second.messages[0]["content"]
    assert "15%" in second.messages[0]["content"] and second.context["notify"] == "never"

    await _finish(o.id, engine[1], "10% keeps the margin. Agreed at 10%. [done]")
    talk = await T.get(o.id, o.ana, talk["id"])
    assert talk["state"] == "done" and talk["turns"] == 2 and talk["can_continue"]
    turns = [m for m in await _thread(o, talk) if m["kind"] == "ai"]
    assert [m["meta"]["agent_name"] for m in turns] == ["Sales lead", "Finance lead"]
    assert "[done]" not in turns[-1]["body"]
    assert any(m["kind"] == "system" and m["meta"]["talk_state"] == "done" for m in await _thread(o, talk))

    # Activity: the finished talk once; the turns' own tasks are not listed one by one.
    from src.modules.notifications.inbox_service import agent_task_notifications, talk_notifications

    async with async_session() as db:
        await db.execute(text("UPDATE agent_runs SET status = 'completed', finished_at = now() WHERE organization_id = CAST(:o AS uuid)"),
                         {"o": o.id})
        await db.commit()
        listed = await talk_notifications(db, o.ana)
        assert [i.title for i in listed] == ["Finance lead and Sales lead finished their talk"]
        assert listed[0].href.endswith(f"&t={talk['root_message_id']}")
        assert await agent_task_notifications(db, o.ana) == []


async def test_a_finished_turn_reaches_the_talk_through_the_usual_finish(engine, org):
    """Turns carry notify=never (no email per turn), which must not keep the talk from hearing that a turn ended."""
    from src.modules.agent import notify
    from src.modules.agent import workspace as W

    o = org
    talk = await T.start(o.id, o.ana, o.channel, agent_ids=[o.sales, o.finance], goal="Agree a Q3 discount limit")
    run = await W.get_run(engine[0])
    await notify.notify_finished(SimpleNamespace(id=run.id, context=run.context, organization_id=o.id, status="completed",
                                                 result={"answer": "Up to 15% for annual deals."}, goal=run.goal,
                                                 user_id=run.user_id, unattended=False))
    talk = await T.get(o.id, o.ana, talk["id"])
    assert talk["turns"] == 1 and talk["speaking"] == o.finance and len(engine) == 2


async def test_a_turn_that_ended_unheard_carries_on_when_the_talk_is_read(engine, org):
    o = org
    talk = await T.start(o.id, o.ana, o.channel, agent_ids=[o.sales, o.finance], goal="Agree a Q3 discount limit")
    async with async_session() as db:
        await db.execute(text("UPDATE agent_runs SET status = 'completed', finished_at = now(), "
                              "result = CAST(:r AS jsonb) WHERE id = CAST(:i AS uuid)"),
                         {"r": '{"answer": "Up to 15% for annual deals."}', "i": engine[0]})
        await db.commit()
    talk = await T.get(o.id, o.ana, talk["id"])
    assert talk["turns"] == 1 and talk["speaking"] == o.finance and len(engine) == 2
    turns = [m for m in await _thread(o, talk) if m["kind"] == "ai"]
    assert [m["body"] for m in turns] == ["Up to 15% for annual deals."]


async def test_stop_cancels_the_turn_and_continue_adds_turns(engine, org):
    o = org
    talk = await T.start(o.id, o.ana, o.channel, agent_ids=[o.sales, o.finance], goal="Plan the launch", max_turns=2)
    # Bo is only in the channel: he reads it, but neither stops nor continues it.
    with pytest.raises(T.TalkError) as refused:
        await T.stop(o.id, o.bo, talk["id"])
    assert refused.value.status == 403
    stopped = await T.stop(o.id, o.ana, talk["id"])
    assert stopped["state"] == "stopped" and stopped["speaking"] is None
    from src.modules.agent import workspace as W

    assert (await W.get_run(engine[0])).status == "cancelled"
    # A turn that ends after the stop changes nothing.
    await _finish(o.id, engine[0], "Late words")
    assert (await T.get(o.id, o.ana, talk["id"]))["turns"] == 0

    resumed = await T.resume(o.id, o.ana, talk["id"])
    assert resumed["state"] == "running" and resumed["max_turns"] == T.MORE_TURNS and len(engine) == 2
    assert (await T.for_channel(o.id, o.bo, o.channel))[0]["id"] == talk["id"]


async def test_turn_limit_and_organization_switch(engine, org):
    o = org
    talk = await T.start(o.id, o.ana, o.channel, agent_ids=[o.sales, o.finance], goal="Quick check", max_turns=2)
    await _finish(o.id, engine[0], "One")
    await _finish(o.id, engine[1], "Two")
    talk = await T.get(o.id, o.ana, talk["id"])
    assert talk["state"] == "done" and talk["turns"] == 2 and len(engine) == 2
    # The last turn was told to close.
    from src.modules.agent import workspace as W

    assert "last turn" in (await W.get_run(engine[1])).messages[0]["content"]

    assert (await T.set_settings(o.id, enabled=False))["enabled"] is False
    with pytest.raises(T.TalkError) as off:
        await T.start(o.id, o.ana, o.channel, agent_ids=[o.sales, o.finance], goal="Again")
    assert off.value.status == 403
    with pytest.raises(T.TalkError):
        await T.resume(o.id, o.ana, talk["id"])
    assert (await T.set_settings(o.id, enabled=True, max_turns=99))["max_turns"] == T.MAX_TURNS


async def test_a_talk_needs_two_or_three_assistants(engine, org):
    o = org
    with pytest.raises(T.TalkError):
        await T.start(o.id, o.ana, o.channel, agent_ids=[o.sales, o.sales], goal="Alone")
    with pytest.raises(T.TalkError):
        await T.start(o.id, o.ana, o.channel, agent_ids=[o.sales, o.finance], goal="   ")
