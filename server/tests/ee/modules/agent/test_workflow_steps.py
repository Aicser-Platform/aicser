"""Workflow steps beyond the basics: joins, lists, tries again with a time limit, web calls with a stored key,
Python, other workflows, pinned outputs and trying one step alone."""

import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from src.modules.agent import workflow_engine as E
from src.modules.agent import workflow_graph as G

START = {"id": "start", "type": "trigger", "name": "Start", "config": {"kind": "manual"}}
RUN = {"id": "r1", "mode": "test", "run_as": "00000000-0000-0000-0000-000000000001", "organization_id": None,
       "project_id": None, "workflow_id": "w1", "workflow_name": "Orders", "graph": {}, "depth": 0}


def _graph(nodes, edges):
    return G.normalize({"nodes": nodes, "edges": edges})


def _notify(nid):
    return {"id": nid, "type": "notify", "config": {"message": f"from {nid}"}}


# ── The design ───────────────────────────────────────────────────────────────────────────────────

def test_new_steps_say_what_they_need():
    bad = [{"id": "j", "type": "merge", "config": {}},
           {"id": "h", "type": "http", "config": {"url": "ftp://x"}},
           {"id": "h2", "type": "http", "config": {}},
           {"id": "c", "type": "code", "config": {}},
           {"id": "w", "type": "workflow", "config": {}},
           {"id": "n", "type": "notify", "config": {"message": "x", "for_each": "{{trigger.rows}}"}},
           {"id": "t", "type": "tool", "config": {"tool": "x", "for_each": "rows"}},
           {"id": "r", "type": "tool", "config": {"tool": "x", "retries": 9}}]
    g = _graph([START, *bad], [{"source": "start", "target": n["id"]} for n in bad])
    by = {p["node"]: p["message"] for p in G.problems(g)}
    assert by["j"] == "Bring two or more paths into this step."
    assert by["h"] == "The address must start with https:// or http://."
    assert by["h2"] == "Give the web address to call."
    assert by["c"] == "Write the Python that sets result."
    assert by["w"] == "Choose the workflow to run."
    assert by["n"] == "This kind of step can't go through a list."
    assert by["t"].startswith("Choose the list to go through")
    assert by["r"] == "Try again up to 5 times."


def test_a_join_with_two_paths_in_is_fine():
    g = _graph([START, _notify("a"), _notify("b"), {"id": "j", "type": "merge", "config": {}}],
               [{"source": "start", "target": "a"}, {"source": "start", "target": "b"},
                {"source": "a", "target": "j"}, {"source": "b", "target": "j"}])
    assert G.problems(g) == []
    assert G.parents(g, "j") == ["a", "b"]


# ── Keys stay on the server ──────────────────────────────────────────────────────────────────────

def test_a_typed_key_is_sealed_kept_and_never_shown():
    seal = lambda v: f"sealed({v})"  # noqa: E731
    typed = _graph([START, {"id": "h", "type": "http", "config": {"url": "https://a.example", "secret": "tok"}}], [])
    stored = G.seal(typed, None, seal)
    assert stored["nodes"][1]["config"]["secret"] == "enc:sealed(tok)"
    shown = G.masked(stored)
    assert "secret" not in shown["nodes"][1]["config"] and shown["nodes"][1]["config"]["secret_set"] is True
    # Saved back as the browser has it: the key stays.
    again = G.seal(G.normalize(shown), stored, seal)
    assert again["nodes"][1]["config"]["secret"] == "enc:sealed(tok)"
    # A sealed value from outside (another workflow's) is never taken.
    forged = _graph([START, {"id": "h", "type": "http", "config": {"url": "https://a.example", "secret": "enc:theirs"}}], [])
    assert "secret" not in G.seal(forged, None, seal)["nodes"][1]["config"]


# ── Joins ────────────────────────────────────────────────────────────────────────────────────────

def _fake_db(run):
    class Session:
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        async def get(self, model, _id): return run if model is E.WorkflowRun else None
        async def commit(self): pass
        async def execute(self, *a, **k): return None

    return Session


async def _run(monkeypatch, graph):
    run = SimpleNamespace(id="r1", status="running", queue=G.next_nodes(graph, "start"),
                          steps={"start": {"status": "succeeded", "output": {}}}, graph=graph, workflow_id="w1",
                          mode="test", run_as="u1", organization_id=None, lease_until=None, trigger={}, waiting=None,
                          created_at=None, error=None, finished_at=None, wake_at=None)
    order = []
    real = E.execute

    async def execute(node, ctx, snap):
        order.append(node["id"])
        return await real(node, ctx, snap)

    async def claim(_rid): return datetime.now(timezone.utc)

    monkeypatch.setattr(E, "async_session", _fake_db(run))
    monkeypatch.setattr(E, "_claim", claim)
    monkeypatch.setattr(E, "execute", execute)
    await E.advance("r1")
    return run, order


@pytest.mark.asyncio
async def test_a_join_waits_for_the_longer_path(monkeypatch):
    g = _graph([START, _notify("a"), _notify("b"), _notify("x"), {"id": "j", "type": "merge", "config": {}}, _notify("end")],
               [{"source": "start", "target": "a"}, {"source": "start", "target": "b"}, {"source": "a", "target": "j"},
                {"source": "b", "target": "x"}, {"source": "x", "target": "j"}, {"source": "j", "target": "end"}])
    run, order = await _run(monkeypatch, g)
    assert run.status == "succeeded"
    assert order == ["a", "b", "x", "j", "end"]
    assert sorted(run.steps["j"]["output"]["from"]) == ["a", "x"]


@pytest.mark.asyncio
async def test_a_join_does_not_wait_for_a_branch_not_taken(monkeypatch):
    check = {"id": "c", "type": "condition", "config": {"left": "1", "op": "eq", "right": "1"}}
    g = _graph([START, check, _notify("yes"), _notify("no"), {"id": "j", "type": "merge", "config": {}}],
               [{"source": "start", "target": "c"}, {"source": "c", "target": "yes", "handle": "yes"},
                {"source": "c", "target": "no", "handle": "no"}, {"source": "yes", "target": "j"},
                {"source": "no", "target": "j"}])
    run, order = await _run(monkeypatch, g)
    assert run.status == "succeeded" and order == ["c", "yes", "j"]
    assert list(run.steps["j"]["output"]["from"]) == ["yes"]


# ── Lists, tries again, time limits, pins ────────────────────────────────────────────────────────

def _tools(monkeypatch, call_as, tier=0):
    import src.modules.tools.router as tools_router

    async def info_as(caller, name):
        return {"name": name, "tier": tier}

    monkeypatch.setattr(tools_router, "info_as", info_as)
    monkeypatch.setattr(tools_router, "call_as", call_as)


@pytest.mark.asyncio
async def test_a_step_goes_through_a_list_one_item_at_a_time(monkeypatch):
    seen = []

    async def call_as(caller, name, args, **kw):
        seen.append(args)
        return {"status": "ok", "result": {"sent": args["to"]}}

    _tools(monkeypatch, call_as)
    node = {"id": "t", "type": "tool", "config": {"tool": "mail.send", "for_each": "{{trigger.people}}",
                                                   "args": {"to": "{{item.email}}", "n": "{{index}}"}}}
    out = await E.execute(node, {"trigger": {"people": [{"email": "a@x"}, {"email": "b@x"}]}, "steps": {}}, RUN)
    assert out.status == "succeeded"
    assert out.output == {"items": [{"sent": "a@x"}, {"sent": "b@x"}], "count": 2, "failed": 0}
    assert seen == [{"to": "a@x", "n": 0}, {"to": "b@x", "n": 1}]
    bad = await E.execute({**node, "config": {**node["config"], "for_each": "{{trigger.n}}"}}, {"trigger": {"n": 3}, "steps": {}}, RUN)
    assert bad.status == "failed" and bad.error == "The list to go through isn't a list."


@pytest.mark.asyncio
async def test_a_failed_item_stops_the_step_unless_it_carries_on(monkeypatch):
    from src.modules.tools.router import ToolRefused

    async def call_as(caller, name, args, **kw):
        if args["v"] == 2:
            raise ToolRefused(400, "Not allowed for this one.")
        return {"status": "ok", "result": args["v"]}

    _tools(monkeypatch, call_as)
    cfg = {"tool": "x", "for_each": "{{trigger.v}}", "args": {"v": "{{item}}"}}
    ctx = {"trigger": {"v": [1, 2, 3]}, "steps": {}}
    stop = await E.execute({"id": "t", "type": "tool", "config": cfg}, ctx, RUN)
    assert stop.status == "failed" and stop.error == "Item 2 of 3: Not allowed for this one."
    go = await E.execute({"id": "t", "type": "tool", "config": {**cfg, "on_error": "continue"}}, ctx, RUN)
    assert go.status == "succeeded" and go.output["items"] == [1, {"error": "Not allowed for this one."}, 3]
    assert go.output["failed"] == 1


@pytest.mark.asyncio
async def test_an_outage_is_tried_again_with_a_pause_but_a_refusal_is_not(monkeypatch):
    from src.modules.tools.router import ToolRefused

    calls = {"n": 0}

    async def flaky(caller, name, args, **kw):
        calls["n"] += 1
        if calls["n"] < 3:
            raise ToolRefused(503, "busy")
        return {"status": "ok", "result": "done"}

    _tools(monkeypatch, flaky)
    pauses = []

    async def sleep(s): pauses.append(s)

    monkeypatch.setattr(E.asyncio, "sleep", sleep)
    out = await E.execute({"id": "t", "type": "tool", "config": {"tool": "x", "retries": 3, "backoff_seconds": 1}},
                          {"trigger": {}, "steps": {}}, RUN)
    assert out.status == "succeeded" and out.extra["attempts"] == 3 and pauses == [1, 2]

    async def refused(caller, name, args, **kw):
        calls["n"] += 1
        raise ToolRefused(403, "No access.")

    _tools(monkeypatch, refused)
    calls["n"] = 0
    out = await E.execute({"id": "t", "type": "tool", "config": {"tool": "x", "retries": 3}}, {"trigger": {}, "steps": {}}, RUN)
    assert out.status == "failed" and calls["n"] == 1


@pytest.mark.asyncio
async def test_a_step_past_its_time_limit_fails_plainly(monkeypatch):
    real_sleep = asyncio.sleep

    async def slow(caller, name, args, **kw):
        await real_sleep(1)
        return {"status": "ok", "result": 1}

    _tools(monkeypatch, slow)
    out = await E.execute({"id": "t", "type": "tool", "config": {"tool": "x", "timeout_seconds": 0.05}},
                          {"trigger": {}, "steps": {}}, RUN)
    assert out.status == "failed" and out.error == "It took longer than 0.05 seconds."


@pytest.mark.asyncio
async def test_a_pinned_output_stands_in_during_tests_only(monkeypatch):
    async def call_as(caller, name, args, **kw):
        return {"status": "ok", "result": "real"}

    _tools(monkeypatch, call_as)
    node = {"id": "t", "type": "tool", "config": {"tool": "x", "pinned": {"rows": [1]}}}
    test = await E.execute(node, {"trigger": {}, "steps": {}}, RUN)
    live = await E.execute(node, {"trigger": {}, "steps": {}}, {**RUN, "mode": "live"})
    assert (test.output, test.extra) == ({"rows": [1]}, {"pinned": True})
    assert live.output == "real"


# ── Web addresses ────────────────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_a_web_call_never_reaches_inside_and_a_test_only_previews_a_change(monkeypatch):
    from src.shared import outbound

    async def private(url, **kw): return False

    monkeypatch.setattr(outbound, "safe_destination", private)
    inside = await E.execute({"id": "h", "type": "http", "config": {"url": "http://169.254.169.254/latest"}},
                             {"trigger": {}, "steps": {}}, RUN)
    assert inside.status == "failed" and "can't be reached" in inside.error

    async def public(url, **kw): return True

    monkeypatch.setattr(outbound, "safe_destination", public)
    post = await E.execute({"id": "h", "type": "http", "config": {
        "method": "POST", "url": "https://api.example.com/orders", "auth": "bearer", "secret": "enc:x",
        "body": '{"total": "{{trigger.total}}", "note": "Order {{trigger.id}}"}'}},
        {"trigger": {"total": 12, "id": "A7"}, "steps": {}}, RUN)
    assert post.status == "previewed"
    assert post.output["body"] == {"total": 12, "note": "Order A7"}
    assert "Authorization" not in str(post.output)


@pytest.mark.asyncio
async def test_a_live_web_call_signs_in_with_the_stored_key_and_reads_json(monkeypatch):
    import httpx

    from src.modules.data.utils import credentials
    from src.shared import outbound

    async def public(url, **kw): return True

    monkeypatch.setattr(outbound, "safe_destination", public)
    monkeypatch.setattr(credentials, "decrypt_text", lambda v: "s3cret" if v == "tok" else "")
    seen = {}

    def answer(request):
        seen.update(auth=request.headers.get("authorization"), url=str(request.url))
        status = 503 if "busy" in str(request.url) else 200
        return httpx.Response(status, json={"ok": status == 200, "id": 9})

    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(answer), **kw))
    cfg = {"method": "GET", "url": "https://api.example.com/items", "query": {"q": "{{trigger.q}}"}, "auth": "bearer",
           "secret": "enc:tok"}
    out = await E.execute({"id": "h", "type": "http", "config": cfg}, {"trigger": {"q": "red"}, "steps": {}},
                          {**RUN, "mode": "live"})
    assert out.status == "succeeded" and out.output["data"] == {"ok": True, "id": 9}
    assert seen == {"auth": "Bearer s3cret", "url": "https://api.example.com/items?q=red"}
    busy = await E.execute({"id": "h", "type": "http", "config": {**cfg, "url": "https://api.example.com/busy"}},
                           {"trigger": {}, "steps": {}}, {**RUN, "mode": "live"})
    assert busy.status == "failed" and busy.error == "The service answered 503." and busy.retryable


# ── Python ───────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_python_gets_the_runs_values_and_its_result_is_the_output(monkeypatch):
    seen = {}

    async def run_python(code, data, seconds):
        seen.update(code=code, data=data, seconds=seconds)
        return {"success": True, "result": data["item"] * 2}

    monkeypatch.setattr(E, "_run_python", run_python)
    out = await E.execute({"id": "c", "type": "code", "config": {"code": "result = data['item'] * 2"}},
                          {"trigger": {"a": 1}, "steps": {"n2": {"x": 1}}, "item": 21, "index": 0}, RUN)
    assert out.status == "succeeded" and out.output == {"result": 42}
    assert seen["data"] == {"trigger": {"a": 1}, "steps": {"n2": {"x": 1}}, "item": 21, "index": 0} and seen["seconds"] == 10


@pytest.mark.asyncio
async def test_python_really_runs_in_the_sandbox():
    out = await E.execute({"id": "c", "type": "code", "config": {
        "code": "result = {'total': sum(r['amount'] for r in data['trigger']['rows'])}"}},
        {"trigger": {"rows": [{"amount": 2}, {"amount": 5}]}, "steps": {}}, RUN)
    assert out.status == "succeeded", out.error
    assert out.output == {"result": {"total": 7}}


# ── Other workflows ──────────────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_a_workflow_never_runs_itself_or_too_deep():
    me = await E.execute({"id": "w", "type": "workflow", "config": {"workflow_id": "w1"}}, {"trigger": {}, "steps": {}}, RUN)
    deep = await E.execute({"id": "w", "type": "workflow", "config": {"workflow_id": "w2"}}, {"trigger": {}, "steps": {}},
                           {**RUN, "depth": E.MAX_CHAIN})
    assert me.error == "A workflow can't run itself."
    assert deep.error == f"Workflows run one another more than {E.MAX_CHAIN} deep."


@pytest.mark.asyncio
async def test_a_test_runs_the_other_workflow_here_once_per_item(monkeypatch):
    from src.modules.agent import workflows as W

    child = SimpleNamespace(id="w2", name="Welcome", status="draft", owner_id=RUN["run_as"], run_as=None)
    started = []

    async def get(wid, org): return child if wid == "w2" else None

    async def start(wf, **kw):
        started.append(kw)
        return {"id": f"r{len(started)}", "status": "succeeded", "graph": {"edges": []},
                "steps": {"say": {"status": "simulated", "output": {"hi": kw["payload"]["name"]}}}}

    monkeypatch.setattr(W, "get", get)
    monkeypatch.setattr(E, "start", start)
    node = {"id": "w", "type": "workflow", "config": {"workflow_id": "w2", "for_each": "{{trigger.people}}",
                                                       "payload": {"name": "{{item}}"}}}
    out = await E.execute(node, {"trigger": {"people": ["Dara", "Sok"]}, "steps": {}}, RUN)
    assert out.status == "succeeded" and out.output["items"] == [{"hi": "Dara"}, {"hi": "Sok"}]
    assert [(s["mode"], s["background"], s["depth"]) for s in started] == [("test", False, 1)] * 2


@pytest.mark.asyncio
async def test_someone_elses_workflow_needs_an_admin(monkeypatch):
    from src.core import tool_access
    from src.modules.agent import workflows as W

    child = SimpleNamespace(id="w2", name="Payroll", status="on", owner_id="someone", run_as="someone")

    async def get(wid, org): return child

    async def no(caller, code): return False

    monkeypatch.setattr(W, "get", get)
    monkeypatch.setattr(tool_access, "has_permission", no)
    out = await E.execute({"id": "w", "type": "workflow", "config": {"workflow_id": "w2"}}, {"trigger": {}, "steps": {}},
                          {**RUN, "mode": "live"})
    assert out.status == "failed" and out.error == "Only its owner or an admin can run that workflow from here."


def test_what_a_run_gives_back_is_where_it_ended():
    run = {"graph": {"edges": [{"source": "start", "target": "a"}, {"source": "a", "target": "b"}]},
           "steps": {"start": {"status": "succeeded", "output": {}}, "a": {"status": "succeeded", "output": 1},
                     "b": {"status": "succeeded", "output": {"total": 3}}}}
    assert E.result_of(run) == {"total": 3}
    failed = E._children_outcome("Welcome", [{"run_id": "r1", "status": "succeeded", "result": 1},
                                             {"run_id": "r2", "status": "failed", "result": None, "error": "No access"}],
                                 single=False)
    assert failed.status == "failed" and failed.error == "1 of 2 runs of “Welcome” didn't finish: No access"


@pytest.mark.asyncio
async def test_one_step_is_tried_alone_with_the_sample_and_earlier_pins(monkeypatch):
    from src.modules.agent import workflows as W

    graph = {"nodes": [{**START, "config": {"kind": "manual", "sample": {"total": 40}}},
                       {"id": "a", "type": "tool", "config": {"tool": "x", "pinned": {"rows": [1, 2]}}},
                       {"id": "b", "type": "code", "config": {"code": "result = 1", "pinned": {"result": "old"}}}],
             "edges": [{"source": "start", "target": "a"}, {"source": "a", "target": "b"}]}
    wf = SimpleNamespace(id="w1", name="Orders", graph=graph, organization_id=None, project_id=None)
    seen = {}

    async def run_python(code, data, seconds):
        seen.update(data)
        return {"success": True, "result": len(data["steps"]["a"]["rows"]) + data["trigger"]["total"]}

    monkeypatch.setattr(E, "_run_python", run_python)
    out = await W.test_step(wf, "b", user_id=RUN["run_as"])
    assert out["status"] == "succeeded" and out["output"] == {"result": 42}  # its own pin is not used
    assert out["used"] == ["a"]
    with pytest.raises(LookupError):
        await W.test_step(wf, "start", user_id=RUN["run_as"])


@pytest.mark.asyncio
async def test_a_step_never_turns_workflows_on_or_off():
    for name in ("agent.publish_workflow", "agent.set_workflow_status"):
        out = await E.execute({"id": "s", "type": "tool", "config": {"tool": name}}, {"trigger": {}, "steps": {}},
                              {**RUN, "mode": "live"})
        assert out.status == "failed"
