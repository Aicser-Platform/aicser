"""A day of Aicser running a small shop, rehearsed on the test database.

Everything is the real code: the shop and its orders, the owner's limits, the agent loop with its approvals, durable
waits woken by shop events, the pause through an AI outage, Undo, and in the evening the shop's summary, Aicser's work
report and what its record suggests. Only the model's words (a script) and the outside world (email, a chart store)
are stand-ins, so the day costs nothing and sends nothing. Run with -s to read the day.
"""

import itertools
import types
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import sqlalchemy as sa

from src.core.tool_registry import ToolSpec, ToolTier, register_undo

DAY: list = []


def say(at: str, what: str) -> None:
    DAY.append(f"{at}  {what}")


SENT, MADE = [], {}


async def _query(caller, args):
    return {"columns": ["day", "sales"], "rows": [{"day": "yesterday", "sales": 412.5}], "row_count": 1}


async def _email(caller, args):
    SENT.append(args)
    return {"sent": True, "to": args.get("to")}


async def _chart(caller, args):
    cid = f"chart-{len(MADE) + 1}"
    MADE[cid] = args.get("title")
    return {"chart_id": cid, "undo": {"handler": "rehearsal_remove_chart", "args": {"chart_id": cid}}}


async def _remove(caller, args):
    MADE.pop(args["chart_id"], None)
    return {"removed": True}


SPECS = {
    "run_query": ToolSpec("run_query", "Run SQL", {"type": "object"}, _query, ToolTier.READ),
    "send_email": ToolSpec("send_email", "Send an email", {"type": "object"}, _email, ToolTier.EXTERNAL),
    "save_chart": ToolSpec("save_chart", "Save a chart", {"type": "object"}, _chart, ToolTier.INTERNAL, makes_new=True),
}


class Model:
    """The model's side of each task, as a script; ``down`` makes it fail like a provider that can't be reached."""

    def __init__(self):
        self.scripts, self.down, self.ids = {}, 0, itertools.count(1)

    async def hydrate_user_byok_models(self, *a, **k):
        return None

    async def generate_completion(self, **kw):
        return {"success": True, "content": "work"}

    async def generate_completion_with_tools(self, **kw):
        if self.down:
            return {"success": False, "error": "Connection error.", "try_later": True}
        goal = next((m["content"] for m in kw["messages"] if m.get("role") == "user"), "")
        script = next(v for k, v in self.scripts.items() if k in goal)
        content, calls = script.pop(0) if len(script) > 1 else script[0]  # the closing words, as often as asked
        return {"success": True, "content": content, "model": "script", "usage": {"prompt_tokens": 900, "completion_tokens": 120},
                "tool_calls": [{"id": f"c{next(self.ids)}", "name": n, "arguments": a} for n, a in calls]}


async def _no_cap(run):
    """No organization settings in these tests: tasks have no spending limit unless a test sets one."""
    return None


@pytest.fixture
async def world(monkeypatch):
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.registry  # noqa: F401
    import src.db.session as session
    from src.modules.agent import loop as L
    from src.modules.agent import memory as M
    from src.modules.agent import notify as N
    from src.modules.agent import service as Svc
    from src.modules.agent import waits as Wt
    from src.modules.agent import workspace as W

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    # Every module that took the session maker at import gets this test's, bound to this test's event loop.
    import sys

    original, original_engine = session.async_session, session.async_engine
    for mod in list(sys.modules.values()):
        if getattr(mod, "async_session", None) is original:
            monkeypatch.setattr(mod, "async_session", maker)
        if getattr(mod, "async_engine", None) is original_engine:
            monkeypatch.setattr(mod, "async_engine", engine)
    monkeypatch.setattr(session, "async_session", maker)
    monkeypatch.setattr(session, "async_engine", engine)
    org, owner = str(uuid.uuid4()), str(uuid.uuid4())
    async with engine.begin() as c:
        await c.execute(sa.text("INSERT INTO organizations (id, name) VALUES (:o, 'Rehearsal shop')"), {"o": org})
        await c.execute(sa.text("INSERT INTO users (id, user_id, email, username, is_active) VALUES (:u, :u, :e, :e, true)"),
                        {"u": owner, "e": f"owner-{owner[:8]}@example.com"})

    queued = []

    async def enqueue(run_id, decided=None, job_suffix="start"):
        queued.append((run_id, decided))  # the test runs the job itself: nothing reaches a real worker

    async def tools(caller, policy=None, **_):
        from src.modules.agent.tools import RUNTIME_TOOLS

        return SPECS, [s.to_function_schema() for s in SPECS.values()] + RUNTIME_TOOLS

    async def nothing(*a, **k):
        return ""

    async def none(*a, **k):
        return []

    async def ok(*a, **k):
        return True, ""

    told = []

    async def tell(*a, **k):
        told.append(a)

    monkeypatch.setattr(Svc, "_enqueue", enqueue)
    monkeypatch.setattr(L, "available_tools", tools)
    monkeypatch.setattr(L, "MODEL_RETRY_WAIT_S", 0)
    monkeypatch.setattr(L, "_charge", ok)
    monkeypatch.setattr(L, "_has_credits", ok)
    monkeypatch.setattr(L, "_task_credit_cap", _no_cap)
    monkeypatch.setattr(L.M, "instructions_for", nothing)
    monkeypatch.setattr(L.M, "recall", none)
    for name in ("notify_waiting", "notify_finished", "notify_outage"):
        monkeypatch.setattr(N, name, tell)
    import ee.modules.ai.observability.request_context as rc

    monkeypatch.setattr(rc, "start_ai_request_context", lambda **k: None)
    monkeypatch.setattr(rc, "clear_ai_request_context", lambda t: None)
    register_undo("rehearsal_remove_chart", _remove)
    yield types.SimpleNamespace(org=org, owner=owner, queued=queued, engine=engine, told=told)
    async with engine.begin() as c:
        runs = [r[0] for r in (await c.execute(sa.text("SELECT id FROM agent_runs WHERE organization_id = CAST(:o AS uuid)"), {"o": org})).all()]
        for rid in runs:
            for t in ("agent_run_steps", "agent_artifacts"):
                await c.execute(sa.text(f"DELETE FROM {t} WHERE run_id = :r"), {"r": rid})
        await c.execute(sa.text("DELETE FROM agent_runs WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
        await c.execute(sa.text("DELETE FROM agent_said_once WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
        await c.execute(sa.text("DELETE FROM embed_assistants WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
        await c.execute(sa.text("DELETE FROM agent_org_policies WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
        for (schema,) in (await c.execute(sa.text("SELECT schema_name FROM app_definitions WHERE organization_id = CAST(:o AS uuid)"), {"o": org})).all():
            assert schema.startswith("app_")
            await c.execute(sa.text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        for t in ("app_versions", "app_definitions"):
            await c.execute(sa.text(f"DELETE FROM {t} WHERE " + ("app_id IN (SELECT id FROM app_definitions WHERE organization_id = CAST(:o AS uuid))"
                                                              if t == "app_versions" else "organization_id = CAST(:o AS uuid)")), {"o": org})
        await c.execute(sa.text("DELETE FROM platform_events WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
        await c.execute(sa.text("DELETE FROM users WHERE id = CAST(:u AS uuid)"), {"u": owner})
        await c.execute(sa.text("DELETE FROM organizations WHERE id = CAST(:o AS uuid)"), {"o": org})


async def _task(w, goal, *, trigger="chat", unattended=False):
    from src.modules.agent import workspace as W

    rid = await W.start_run(user_id=w.owner, organization_id=w.org, goal=goal, trigger=trigger, unattended=unattended)
    await W.update_run(rid, context={"plan_reviewed": True})
    return rid


@pytest.mark.asyncio
async def test_a_day_at_the_shop(world, capsys, monkeypatch):
    from src.core import events as E
    from src.modules.agent import outages as O
    from src.modules.agent import policy as P
    from src.modules.agent import service as Svc
    from src.modules.agent import trust as T
    from src.modules.agent import waits as Wt
    from src.modules.agent import work_report as WR
    from src.modules.agent import workspace as W
    from src.modules.agent.loop import run_agent
    from src.modules.apps import records as R
    from src.modules.apps import service as S
    from src.modules.apps import shop as SH
    from src.modules.apps import shop_orders as SO

    w, model = world, Model()

    async def run(rid, decided=None):
        return await run_agent(rid, model, decided)

    # 06:30 — the shop and the owner's limits: orders up to 10 accepted on their own.
    app = await S.load((await S.create_app(organization_id=w.org, project_id=None, user_id=w.owner, template="shop"))["id"], w.org)
    await S.write_record(app, "merchant", SH.merchant_defaults("Rehearsal shop", "Asia/Phnom_Penh"), w.owner)
    await P.save_autonomy(w.org, {"orders": {"level": "act", "max_amount": 10}}, w.owner)
    coke = await R.write_record(app, "products", {"name": "Coke", "price": 2, "reorder_level": 3, "unit_cost": 0.8}, w.owner)
    await R.write_record(app, "stock_in", {"received_on": SH.today("Asia/Phnom_Penh").isoformat(), "product": coke["id"], "quantity": 10, "cost": 8}, w.owner)
    dara = await R.write_record(app, "customers", {"name": "Dara"}, w.owner)
    day = SH.today("Asia/Phnom_Penh").isoformat()
    say("06:30", "Shop set up: Coke 10 in stock, restock at 3; orders up to 10 accepted on their own.")

    # 07:00 — the morning brief runs on its own.
    model.scripts["Morning brief"] = [("", [("run_query", {"sql": "select sales"})]), ("Yesterday's sales: 412.50.", [])]
    rid = await _task(w, "Morning brief: yesterday's sales", trigger="schedule", unattended=True)
    assert await run(rid) == "completed"
    say("07:00", f"Morning brief, unattended → {(await W.get_run(rid)).result['answer']}")

    # 09:10 — an order of 4, within the limit: accepted on its own.
    lines = SO.price_lines(await SO.catalogue(app), [{"product": "Coke", "quantity": 2}])["lines"]
    first = await SO.place(app, customer_id=dara["id"], lines=lines, day=day)
    assert await SO.decide(app, "orders", amount=first["total"]) == "allow"
    await SO.set_status(app, first["id"], "Accepted")
    say("09:10", f"Order {first['number']} (4.00) → accepted on its own (within 10).")

    # 09:30 — the owner hands Aicser a job that waits for the shop: when Coke runs low, write to the supplier.
    model.scripts["When Coke runs low"] = [
        ("", [("wait", {"event_type": "shop.stock.low", "conditions": [{"field": "product", "op": "eq", "value": "Coke"}],
                        "reason": "Coke to run low"})]),
        ("", [("send_email", {"to": ["supplier@example.com"], "subject": "Restock Coke", "body": "Please send 24 Coke."})]),
        ("I wrote to the supplier for 24 Coke; you held it back, so nothing went out.", []),
    ]
    watcher = await _task(w, "When Coke runs low, ask our supplier for 24 more")
    assert await run(watcher) == "waiting_event"
    say("09:30", "Owner: 'when Coke runs low, ask the supplier' → Aicser waits for the shop to say so.")

    # 10:00 — an email to the accountant asks first; the owner approves.
    model.scripts["Email the accountant"] = [("", [("run_query", {"sql": "select sales"})]),
                                             ("", [("send_email", {"to": ["acct@example.com"], "subject": "Sales", "body": "412.50"})]),
                                             ("Sent yesterday's sales (412.50) to the accountant.", [])]
    mail = await _task(w, "Email the accountant yesterday's sales")
    assert await run(mail) == "waiting_approval"
    pending = (await W.get_run(mail)).pending
    assert await run(mail, {"type": "approval", "call_id": pending["call_id"], "decision": "allow", "by": w.owner}) == "completed"
    assert SENT and SENT[-1]["to"] == ["acct@example.com"]
    say("10:00", "Email to the accountant → asked first, owner approved, sent.")

    # 11:00 — the AI provider goes down in the middle of a task; it waits instead of failing.
    model.scripts["Weekly sales chart"] = [("", [("save_chart", {"title": "Weekly sales"})]), ("Saved the weekly sales chart.", [])]
    chart_task = await _task(w, "Weekly sales chart for the counter")
    model.down = 1
    assert await run(chart_task) == "waiting_event"
    paused = (await W.get_run(chart_task)).pending
    assert paused["kind"] == "outage"
    say("11:00", f"AI provider down → the chart task pauses, next try at {paused['until'][11:16]} UTC (nothing lost).")
    model.down = 0
    later = datetime.fromisoformat(paused["until"]) + timedelta(seconds=5)
    assert await Wt.wake_due(later) == 1
    run_id, decided = w.queued.pop()
    assert run_id == chart_task and await run(chart_task, decided) == "completed"
    outs = (await W.get_run(chart_task)).outputs
    assert outs[0]["kind"] == "chart" and outs[0].get("undo") and MADE
    say("11:02", "AI back → the task carries on by itself and saves the chart without asking (new work, with Undo).")

    # 13:00 — a bigger order (16, over the limit) waits for the owner; paid by QR; delivered: Coke runs low.
    lines = SO.price_lines(await SO.catalogue(app), [{"product": "Coke", "quantity": 8}])
    assert lines["problems"] == ["Only 8 Coke left."] or not lines["problems"]
    lines = SO.price_lines(await SO.catalogue(app), [{"product": "Coke", "quantity": 6}])["lines"]
    second = await SO.place(app, customer_id=dara["id"], lines=lines, day=day)
    assert await SO.decide(app, "orders", amount=second["total"]) == "ask"
    say("13:00", f"Order {second['number']} (12.00) → over the limit, waits for the owner.")
    await SO.set_status(app, second["id"], "Accepted")
    await SO.mark_paid(app, second["id"], payment_ref="ABA-REH-1")
    await SO.set_status(app, first["id"], "Delivered")
    await SO.set_status(app, second["id"], "Delivered")
    say("13:20", "Owner accepts; paid by QR (ABA-REH-1); both orders delivered.")

    # The shop says Coke is low; the waiting task wakes, drafts the supplier email, which asks first; the owner holds it.
    import asyncio

    woke = []
    for _ in range(50):  # delivered by the background dispatch, or by this one
        await E.dispatch_pending()
        woke = [q for q in w.queued if q[0] == watcher]
        if woke:
            break
        await asyncio.sleep(0.1)
    assert woke, "the low-stock event did not wake the waiting task"
    assert await run(watcher, woke[-1][1]) == "waiting_approval"
    pending = (await W.get_run(watcher)).pending
    assert pending["tool_call"]["name"] == "send_email"
    assert await run(watcher, {"type": "approval", "call_id": pending["call_id"], "decision": "deny", "by": w.owner}) == "completed"
    say("13:21", "Coke down to 2 → the waiting task wakes, drafts the supplier email; it asks first; owner holds it.")

    # 17:00 — the owner takes the chart back: that is evidence too.
    run_now = await W.get_run(chart_task)
    await Svc.undo_output(run_now, index=0)
    assert not MADE
    say("17:00", "Owner undoes the chart → recorded against 'save chart' for trust.")

    # 18:00 — the day in numbers.
    figures = SH.digest(await SH.summary(app, None, "Asia/Phnom_Penh"))
    report = await WR.report(w.org, 1)
    advice = await T.advice(w.org)
    n = report["now"]
    say("18:00", "Shop summary: " + " | ".join(figures.split("\n")[1:4]))
    say("18:00", f"Aicser's day: {n['finished']} of {n['tasks']} tasks finished, {n['on_its_own']} on its own, "
                 f"{n['approved']} approved, {n['declined']} declined, {n['undone']} undone, actions worked {n['actions_ok']:.0%}.")
    say("18:00", "Trust: " + ("; ".join(f"{a['tool']} → {a['change']}" for a in advice) or "no change yet (one day is too short a record)."))
    assert n["tasks"] == 4 and n["finished"] == 4 and n["on_its_own"] == 1 and n["undone"] == 1 and n["declined"] == 1
    assert "Running low: Coke (2)" in figures

    # Day two — a team: the owner's task asks the shop's Finance agent; then two tasks try to tell Dara the same thing.
    from src.modules.agent import handoff as H

    finance = str(uuid.uuid4())
    async with w.engine.begin() as c:
        await c.execute(sa.text(
            "INSERT INTO embed_assistants (id, name, organization_id, created_by, system_prompt, status, published_config, "
            "published_audience, is_active, is_deleted) VALUES (CAST(:i AS uuid), 'Finance', CAST(:o AS uuid), CAST(:u AS uuid), "
            "'Keeps the books. Exact figures only.', 'published', CAST(:cfg AS jsonb), 'organization', true, false)"),
            {"i": finance, "o": w.org, "u": w.owner, "cfg": '{"name": "Finance", "description": "The shop\'s books: takings, costs and what customers owe", '
                                                          '"system_prompt": "Keeps the books.", "abilities": {"actions": true}}'})
    import ee.modules.embed.agents as EA

    async def member(*a, **k):
        return True  # the rehearsal's owner isn't given a role row; membership has its own tests

    monkeypatch.setattr(EA, "owner_is_member", member)
    assert [a["name"] for a in await H.directory(w.owner, w.org)] == ["Finance"]
    model.scripts["Plan tomorrow"] = [("", [("ask_agent", {"agent": "Finance", "request": "How much does Dara owe us?"})]),
                                      ("Dara owes 4.00 (Finance); remind her tomorrow.", [])]
    model.scripts["How much does Dara owe"] = [("", [("run_query", {"sql": "select owed"})]), ("Dara owes 4.00 (order 1, on credit).", [])]

    async def at_once(run_id, decided=None, job_suffix="start"):
        await run(run_id)  # the specialist's task is a job of its own; here it finishes while the asking one looks on

    monkeypatch.setattr(Svc, "_enqueue", at_once)
    plan = await _task(w, "Plan tomorrow: who owes us money?")
    assert await run(plan) == "completed"
    asked = [s for s in (await W.get_run(plan)).messages if s.get("role") == "tool"]
    assert asked and '"agent": "Finance"' in asked[0]["content"], asked
    child = await W.get_run(plan)
    assert "4.00" in child.result["answer"]
    async with w.engine.begin() as c:
        ran = (await c.execute(sa.text("SELECT user_id, context->>'agent_id', context->>'handoff_from' FROM agent_runs "
                                       "WHERE trigger = 'handoff' AND organization_id = CAST(:o AS uuid)"), {"o": w.org})).one()
    assert str(ran[0]) == w.owner and ran[1] == finance and ran[2] == plan
    say("D2 08:00", "Owner: 'plan tomorrow' → asks the Finance agent (as the owner, Finance's own instructions) → 'Dara owes 4.00'.")

    await P.save_autonomy(w.org, {"messages": {"level": "act"}}, w.owner)  # messages go out without asking
    note = {"to": ["dara@example.com"], "subject": "A friendly reminder", "body": "You owe 4.00."}
    for goal in ("Remind Dara about her balance", "Chase what customers owe"):
        model.scripts[goal] = [("", [("send_email", note)]), ("Done.", [])]
        assert await run(await _task(w, goal)) == "completed"
    reminders = [m for m in SENT if m.get("subject") == "A friendly reminder"]
    assert len(reminders) == 1
    say("D2 09:00", "Two tasks decide to remind Dara → the reminder goes out once; the second is told it was already sent.")
    with capsys.disabled():
        print("\n\nA day at the rehearsal shop\n" + "\n".join(DAY) + "\n")
