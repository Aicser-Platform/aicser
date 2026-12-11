"""One agent asks another: it works as the person who asked, stays within two hops, never loops, and a long one is waited
for durably."""

import types

import pytest

from src.modules.agent import handoff as H


TEAM = [{"id": "a-fin", "name": "Finance", "about": "Invoices and cash"}, {"id": "a-sup", "name": "Support desk", "about": "Customers"}]


def test_agents_are_found_by_id_or_name():
    assert H._pick(TEAM, "finance")["id"] == "a-fin"
    assert H._pick(TEAM, "a-sup")["id"] == "a-sup"
    assert H._pick(TEAM, "support")["id"] == "a-sup"
    assert H._pick(TEAM, "legal") is None


def _run(**ctx):
    return types.SimpleNamespace(id="parent", user_id="u1", organization_id="o1", project_id=None, unattended=False,
                                 untrusted_seen=False, context=ctx)


@pytest.mark.asyncio
@pytest.mark.parametrize("ctx,ref,says", [
    ({"handoff_chain": ["a-x", "a-y"]}, "Finance", "at most 2"),
    ({"handoff_chain": ["a-fin"]}, "Finance", "already part"),
    ({"agent_id": "a-fin"}, "Finance", "already part"),
    ({}, "Legal", "No agent by that name"),
])
async def test_refusals(monkeypatch, ctx, ref, says):
    async def directory(*a, **k):
        return TEAM

    monkeypatch.setattr(H, "directory", directory)
    payload, pending = await H.ask(_run(**ctx), ref, "Total unpaid invoices?", None)
    assert pending is None and says in payload["error"]


@pytest.mark.asyncio
async def test_the_specialist_works_as_the_person_and_its_answer_comes_back(monkeypatch):
    import ee.modules.embed.agents as A
    from src.modules.agent import workspace as W

    async def directory(*a, **k):
        return TEAM

    started, updated, notes = {}, {}, []

    async def start_run(**kw):
        started.update(kw)
        return "child"

    async def update_run(rid, **kw):
        updated.update(kw)

    async def add_step(rid, **kw):
        notes.append(kw)

    class DB:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

    async def scope(db, agent_id, user_id, org, draft=False):
        assert (agent_id, user_id) == ("a-fin", "u1")
        return {"id": "a-fin", "name": "Finance", "system_prompt": "Be exact.", "data_source_ids": ["ds-1"]}

    queued = []

    async def enqueue(rid, *a, **k):
        queued.append(rid)

    async def get_run(rid):
        return types.SimpleNamespace(status="completed", result={"answer": "Unpaid: 4,200."}, outputs=[], error=None,
                                     untrusted_seen=False)

    import src.db.session as session

    monkeypatch.setattr(H, "directory", directory)
    monkeypatch.setattr(W, "start_run", start_run)
    monkeypatch.setattr(W, "update_run", update_run)
    monkeypatch.setattr(W, "add_step", add_step)
    monkeypatch.setattr(W, "get_run", get_run)
    monkeypatch.setattr(A, "run_scope", scope)
    import src.modules.agent.service as AS

    monkeypatch.setattr(AS, "_enqueue", enqueue)
    monkeypatch.setattr(session, "async_session", lambda: DB())
    payload, pending = await H.ask(_run(), "Finance", "Total unpaid invoices?", None)
    assert queued == ["child"]  # its own job: it survives the asking task pausing
    assert pending is None and payload["answer"] == "Unpaid: 4,200." and payload["agent"] == "Finance"
    assert started["user_id"] == "u1" and started["trigger"] == "handoff"  # the person who asked, never the agent's owner
    ctx = updated["context"]
    assert ctx["handoff_from"] == "parent" and ctx["handoff_chain"] == ["a-fin"] and ctx["agent_id"] == "a-fin"
    assert ctx["data_source_id"] == "ds-1" and ctx["max_tier"] <= 3
    assert ctx["root_run_id"] == "parent"


@pytest.mark.asyncio
async def test_a_specialist_that_must_wait_makes_the_asker_wait_for_it(monkeypatch):
    import ee.modules.embed.agents as A
    from src.modules.agent import workspace as W
    import src.db.session as session

    async def directory(*a, **k):
        return TEAM

    async def noop(*a, **k):
        return "child-2" if k.get("goal") else None

    async def scope(*a, **k):
        return {"id": "a-sup", "name": "Support desk"}

    async def enqueue(*a, **k):
        return None

    async def get_run(rid):
        return types.SimpleNamespace(status="waiting_approval", result=None, outputs=[], error=None, untrusted_seen=False)

    class DB:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

    for name, fn in (("start_run", noop), ("update_run", noop), ("add_step", noop), ("get_run", get_run)):
        monkeypatch.setattr(W, name, fn)
    monkeypatch.setattr(H, "directory", directory)
    monkeypatch.setattr(A, "run_scope", scope)
    import src.modules.agent.service as AS

    monkeypatch.setattr(AS, "_enqueue", enqueue)
    monkeypatch.setattr(session, "async_session", lambda: DB())
    payload, pending = await H.ask(_run(), "Support desk", "Reply to Dara", None)
    assert payload is None and pending["type"] == "wait" and pending["event_type"] == "agent.task.finished"
    assert pending["conditions"] == [{"field": "run_id", "op": "eq", "value": "child-2"}] and pending["until"]


@pytest.mark.asyncio
async def test_what_an_agents_editor_teaches_becomes_the_agents_and_nobody_elses(monkeypatch):
    from src.modules.agent import loop as L
    from src.modules.agent import memory as M

    saved = []

    async def remember(**kw):
        saved.append(kw)
        return {"id": "m1"}

    async def allowed(*a, **k):
        return {"remember_on_request": True, "learn": True}

    import src.modules.agent.memory_prefs as MP

    monkeypatch.setattr(M, "remember", remember)
    monkeypatch.setattr(MP, "effective", allowed)

    async def editor(run, caller):
        return "a-fin"

    async def stranger(run, caller):
        return None

    run = _run(agent_id="a-fin")
    caller = types.SimpleNamespace(user_id="u1", organization_id="o1", project_id=None)
    monkeypatch.setattr(L, "_teaches_agent", editor)
    out, _ = await L._runtime_tool(run, caller, "remember", {"content": "Our fiscal year starts in April"})
    assert saved[-1]["agent_id"] == "a-fin" and "everyone who uses it" in out["note"]
    monkeypatch.setattr(L, "_teaches_agent", stranger)
    await L._runtime_tool(run, caller, "remember", {"content": "I like bar charts", "asked_by_person": True})
    assert "agent_id" not in saved[-1]


def test_an_agent_fact_is_never_read_as_someones_memory():
    from src.modules.agent.memory import _visible_to

    where = str(_visible_to("u1", "00000000-0000-0000-0000-000000000001", None).compile(compile_kwargs={"literal_binds": True}))
    assert "'agent'" not in where
