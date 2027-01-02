"""Workflows: design checks, values between steps, test runs that never change anything, and drafting."""

import pytest

from src.modules.agent import workflow_engine as E
from src.modules.agent import workflow_graph as G


def _graph(nodes, edges):
    return G.normalize({"nodes": nodes, "edges": edges})


START = {"id": "start", "type": "trigger", "name": "Start", "config": {"kind": "manual"}}
TELL = {"id": "tell", "type": "notify", "name": "Tell me", "config": {"message": "Total {{trigger.total}}"}}


def test_a_new_workflow_asks_for_a_step():
    msgs = [p["message"] for p in G.problems(G.empty_graph())]
    assert "Add a step after the trigger." in msgs


def test_a_connected_design_has_no_problems():
    g = _graph([START, TELL], [{"source": "start", "target": "tell"}])
    assert G.problems(g) == []


def test_loops_unreachable_steps_and_wrong_exits_are_named():
    check = {"id": "check", "type": "condition", "config": {"left": "{{trigger.total}}", "op": "gt", "right": 10}}
    lonely = {"id": "lonely", "type": "delay", "config": {"amount": 5, "unit": "minutes"}}
    g = _graph([START, check, TELL, lonely], [
        {"source": "start", "target": "check"},
        {"source": "check", "target": "tell", "handle": "out"},  # a condition leaves by yes/no
        {"source": "tell", "target": "check"},  # a loop
    ])
    found = {(p["node"], p["message"]) for p in G.problems(g)}
    assert ("check", "This step can't leave by “out”.") in found
    assert (None, "The arrows go round in a loop; a workflow must always reach an end.") in found
    assert ("lonely", "Nothing leads to this step.") in found


def test_each_step_type_says_what_it_needs():
    bad = [{"id": "a", "type": "tool", "config": {}}, {"id": "b", "type": "agent", "config": {"goal": "x"}},
           {"id": "c", "type": "delay", "config": {"amount": 90, "unit": "days"}}]
    g = _graph([START, *bad], [{"source": "start", "target": n["id"]} for n in bad])
    by_node = {p["node"]: p["message"] for p in G.problems(g)}
    assert by_node["a"] == "Choose what it does."
    assert by_node["b"] == "Say what the agent should do."
    assert by_node["c"] == "Wait between one minute and 30 days."


def test_values_keep_their_type_when_alone_and_become_text_in_words():
    ctx = {"trigger": {"total": 5200, "lines": [{"sku": "A1"}]}, "steps": {"ai": {"data": {"tier": "gold"}}}}
    assert G.render("{{trigger.total}}", ctx) == 5200
    assert G.render("Order of {{ trigger.total }} ({{steps.ai.data.tier}})", ctx) == "Order of 5200 (gold)"
    assert G.render({"sku": "{{trigger.lines[0].sku}}", "missing": "{{steps.nope.x}}"}, ctx) == {"sku": "A1", "missing": None}
    assert sorted(G.references({"a": "{{trigger.total}}", "b": ["{{steps.ai.text}}"]})) == ["steps.ai.text", "trigger.total"]


def test_comparisons_match_event_filters():
    assert G.compare(5200, "gt", "5000")
    assert not G.compare("5000", "gt", 5000)
    assert G.compare("Gold member", "contains", "gold")
    assert G.compare(None, "empty", None)


RUN = {"id": "r1", "mode": "test", "run_as": "00000000-0000-0000-0000-000000000001", "organization_id": None,
       "project_id": None, "workflow_id": "w1", "workflow_name": "Big orders"}


@pytest.mark.asyncio
async def test_a_condition_leaves_by_yes_or_no():
    node = {"id": "c", "type": "condition", "config": {"left": "{{trigger.total}}", "op": "gte", "right": 5000}}
    yes = await E.execute(node, {"trigger": {"total": 6000}, "steps": {}}, RUN)
    no = await E.execute(node, {"trigger": {"total": 10}, "steps": {}}, RUN)
    assert (yes.handle, no.handle) == ("yes", "no")


@pytest.mark.asyncio
async def test_a_test_run_acts_out_messages_approvals_waits_and_agents():
    ctx = {"trigger": {"total": 1}, "steps": {}}
    outs = [await E.execute(n, ctx, RUN) for n in (
        {"id": "n", "type": "notify", "config": {"message": "Hi {{trigger.total}}"}},
        {"id": "a", "type": "approval", "config": {"title": "OK?"}},
        {"id": "d", "type": "delay", "config": {"amount": 1, "unit": "hours"}},
        {"id": "g", "type": "agent", "config": {"goal": "Write a summary"}},
    )]
    assert [o.status for o in outs] == ["simulated"] * 4
    assert outs[0].output["message"] == "Hi 1"
    assert outs[1].handle == "approved"


@pytest.mark.asyncio
async def test_a_test_run_only_previews_tools_that_change_things(monkeypatch):
    import src.modules.tools.router as tools_router

    calls = []

    async def info_as(caller, name):
        return {"name": name, "tier": 2 if name == "charts.save" else 0, "effect": "changes shared work"}

    async def call_as(caller, name, args, **kw):
        calls.append((name, kw.get("confirm")))
        return {"status": "ok", "result": {"rows": 3}}

    monkeypatch.setattr(tools_router, "info_as", info_as)
    monkeypatch.setattr(tools_router, "call_as", call_as)
    read = await E.execute({"id": "q", "type": "tool", "config": {"tool": "data.query", "args": {}}}, {"trigger": {}, "steps": {}}, RUN)
    change = await E.execute({"id": "s", "type": "tool", "config": {"tool": "charts.save", "args": {"name": "{{trigger.x}}"}}},
                             {"trigger": {"x": "Sales"}, "steps": {}}, RUN)
    assert read.status == "succeeded" and read.output == {"rows": 3}
    assert change.status == "previewed" and change.output["args"] == {"name": "Sales"}
    assert calls == [("data.query", False)]  # the change never ran


@pytest.mark.asyncio
async def test_a_live_tool_step_runs_as_the_person_with_their_consent(monkeypatch):
    import src.modules.tools.router as tools_router

    seen = {}

    async def call_as(caller, name, args, **kw):
        seen.update(user=caller.user_id, confirm=kw.get("confirm"), client=kw.get("client"))
        return {"status": "ok", "result": {"id": "c1"}}

    monkeypatch.setattr(tools_router, "call_as", call_as)
    out = await E.execute({"id": "s", "type": "tool", "config": {"tool": "charts.save"}}, {"trigger": {}, "steps": {}},
                          {**RUN, "mode": "live"})
    assert out.status == "succeeded"
    assert seen == {"user": RUN["run_as"], "confirm": True, "client": "workflow"}


@pytest.mark.asyncio
async def test_a_step_never_starts_a_workflow():
    out = await E.execute({"id": "s", "type": "tool", "config": {"tool": "agent.run_workflow"}}, {"trigger": {}, "steps": {}},
                          {**RUN, "mode": "live"})
    assert out.status == "failed"


class _FakeLLM:
    def __init__(self, answers):
        self.answers, self.calls = list(answers), 0

    async def generate_completion(self, **kw):
        self.calls += 1
        return {"content": self.answers.pop(0), "success": True}


@pytest.mark.asyncio
async def test_a_sentence_becomes_a_checked_design_using_only_allowed_tools(monkeypatch):
    import json

    import src.modules.tools.router as tools_router
    from src.modules.agent import workflows as W

    async def find_as(caller, q, limit=10):
        return {"tools": [{"name": "apps.list_records", "description": "Records of an app",
                           "input_schema": {"properties": {"app_id": {"type": "string"}}, "required": ["app_id"]}}]}

    monkeypatch.setattr(tools_router, "find_as", find_as)
    bad = {"name": "Big orders", "nodes": [START, {"id": "n1", "type": "tool", "config": {"tool": "made.up"}}],
           "edges": [{"source": "start", "target": "n1"}]}
    good = {"name": "Big orders", "description": "Approve big orders",
            "nodes": [{**START, "config": {"kind": "event", "event_type": "shop.order.placed",
                                           "conditions": [{"field": "total", "op": "gt", "value": 5000}]}},
                      {"id": "n1", "type": "approval", "config": {"title": "Approve {{trigger.number}}"}},
                      {"id": "n2", "type": "notify", "config": {"message": "Approved"}}],
            "edges": [{"source": "start", "target": "n1"}, {"source": "n1", "target": "n2", "handle": "approved"}]}
    llm = _FakeLLM([json.dumps(bad), json.dumps(good)])
    out = await W.draft("When a big order comes in, ask me to approve it", caller=None, llm=llm)
    assert llm.calls == 2
    assert out["name"] == "Big orders"
    assert G.problems(out["graph"]) == []


@pytest.mark.asyncio
async def test_drafting_gives_up_clearly(monkeypatch):
    import src.modules.tools.router as tools_router
    from src.modules.agent import workflows as W

    async def find_as(caller, q, limit=10):
        return {"tools": []}

    monkeypatch.setattr(tools_router, "find_as", find_as)
    with pytest.raises(W.WorkflowError):
        await W.draft("Do something useful every day", caller=None, llm=_FakeLLM(["nope", "still nope"]))


@pytest.mark.asyncio
async def test_a_decision_made_while_the_approval_step_finishes_still_moves_the_run(monkeypatch):
    """Approval rows exist before the run is marked waiting (notices go out in between): once it
    waits, decisions already made are applied instead of being lost."""
    from datetime import datetime, timezone
    from types import SimpleNamespace

    graph = _graph([START, {"id": "ok", "type": "approval", "config": {"title": "OK?"}}],
                   [{"source": "start", "target": "ok"}])
    run = SimpleNamespace(id="r1", status="running", queue=["ok"], steps={"start": {"status": "succeeded"}},
                          graph=graph, workflow_id="w1", mode="live", run_as="u1", organization_id=None,
                          lease_until=None, trigger={}, waiting=None)

    class Session:
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        async def get(self, model, _id): return run if model is E.WorkflowRun else None
        async def commit(self): pass
        async def execute(self, *a, **k): return None

    async def claim(_rid): return datetime.now(timezone.utc)

    async def approval(node, ctx, snap):
        return E.Outcome("waiting", output={}, waiting={"kind": "approval", "approvals": ["a1"]})

    async def record(_rid, node_id, _node, outcome):
        run.status, run.waiting = "waiting", {**outcome.waiting, "node": node_id}
        return True

    settled = []
    async def settle(rid, node_id): settled.append((rid, node_id))

    monkeypatch.setattr(E, "async_session", Session)
    monkeypatch.setattr(E, "_claim", claim)
    monkeypatch.setattr(E, "execute", approval)
    monkeypatch.setattr(E, "_record", record)
    monkeypatch.setattr(E, "_settle_approval", settle)
    monkeypatch.setattr(E, "context_of", lambda r: {})
    await E.advance("r1")
    assert settled == [("r1", "ok")]


@pytest.mark.asyncio
async def test_a_message_step_posts_to_the_organizations_telegram_groups(monkeypatch):
    import uuid as _u

    from src.shared import deliver

    gid, posted = str(_u.uuid4()), []

    async def to_group(org, group, text):
        posted.append((org, group, text))
        return True

    monkeypatch.setattr(deliver, "telegram_to_group", to_group)
    run = {**RUN, "mode": "live", "id": "r", "workflow_id": "w", "organization_id": "org-1"}
    out = await E.execute({"id": "n", "type": "notify", "config": {"title": "Daily", "message": "Total {{trigger.total}}",
                                                                   "groups": [gid]}},
                          {"trigger": {"total": 7}, "steps": {}}, run)
    assert out.status == "succeeded" and out.output["posted"] == 1 and out.output["sent"] == 0
    assert posted == [("org-1", gid, "Daily\nTotal 7")]


def test_traffic_counts_reached_steps_and_branch_exits():
    from src.modules.agent import workflows as W

    runs = [
        {"start": {"status": "succeeded"}, "check": {"status": "succeeded", "handle": "yes"}, "tell": {"status": "succeeded"}},
        {"start": {"status": "succeeded"}, "check": {"status": "succeeded", "handle": "no"}},
        {"start": {"status": "succeeded"}, "check": {"status": "succeeded", "handle": "yes"}, "tell": {"status": "failed"}},
        {"start": {"status": "succeeded"}, "check": {"status": "running"}},  # still going: not counted
    ]
    out = W.tally(runs)
    assert out["runs"] == 4 and out["days"] == 30
    assert out["steps"]["check"] == {"runs": 3, "failed": 0, "handles": {"yes": 2, "no": 1}}
    assert out["steps"]["tell"] == {"runs": 2, "failed": 1, "handles": {}}
    assert out["steps"]["start"]["runs"] == 4
