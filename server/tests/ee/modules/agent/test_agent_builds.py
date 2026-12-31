"""The Agent builds mini systems and workflows step by step: small changes by name, a person's yes before anything can
lose data, a card with Undo for each thing it made or changed, and a check before it says it's done."""

import asyncio
import json
import types

import pytest

SE = pytest.importorskip("ee.modules.apps.spec_edits")
WR = pytest.importorskip("ee.modules.agent.work_review")
WS = pytest.importorskip("ee.modules.agent.workspace")

from src.core.tool_registry import ASK_EVERY_TIME, ToolCaller, ToolError, ToolSpec, ToolTier, approval_for  # noqa: E402

SPEC = {"name": "Help desk", "entities": [
    {"name": "customer", "label": "Customers", "fields": [{"name": "name", "type": "text", "required": True}]},
    {"name": "ticket", "label": "Tickets", "title_field": "subject", "fields": [
        {"name": "subject", "type": "text"},
        {"name": "status", "type": "choice", "choices": ["Open", "Closed"]}]},
]}


def _call(i, name, args):
    return {"role": "assistant", "content": None, "tool_calls": [
        {"id": f"c{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}


def _result(i, payload):
    return {"role": "tool", "tool_call_id": f"c{i}", "content": json.dumps(payload)}


# ── Small changes by name ─────────────────────────────────────────────────────────────────────────────

def test_changes_find_tables_and_fields_by_the_words_people_use():
    out = SE.apply_edits(SPEC, [
        {"op": "add_field", "table": "tickets", "field": {"name": "Priority", "type": "choice", "choices": ["Low", "High"]}},
        {"op": "add_field", "table": "Tickets", "field": {"name": "Customer", "type": "relation", "relation": "Customers"}},
        {"op": "change_field", "table": "ticket", "field": "Status", "set": {"label": "Stage"}, "add_choices": ["Waiting"]},
        {"op": "label_table", "table": "Customers", "label": "Clients"},
    ])
    ticket = out["entities"][1]
    names = [f["name"] for f in ticket["fields"]]
    assert names == ["subject", "status", "priority", "customer"]
    assert ticket["fields"][3]["relation"] == "customer"
    assert ticket["fields"][1]["label"] == "Stage" and ticket["fields"][1]["choices"] == ["Open", "Closed", "Waiting"]
    assert out["entities"][0]["label"] == "Clients"
    assert SPEC["entities"][1]["fields"][1]["choices"] == ["Open", "Closed"]  # the app's own definition is untouched


def test_a_new_table_and_removing_a_field():
    out = SE.apply_edits(SPEC, [
        {"op": "add_table", "table": {"name": "Agents", "fields": [{"name": "Full name", "type": "text"}]}},
        {"op": "remove_field", "table": "Tickets", "field": "status"},
    ])
    assert [e["name"] for e in out["entities"]] == ["customer", "ticket", "agents"]
    assert out["entities"][2]["fields"][0]["name"] == "full_name"
    assert [f["name"] for f in out["entities"][1]["fields"]] == ["subject"]


@pytest.mark.parametrize("changes, words", [
    ([{"op": "add_field", "table": "Orders", "field": {"name": "x"}}], "no table called 'Orders'"),
    ([{"op": "change_field", "table": "ticket", "field": "status", "set": {"type": "text"}}], "add a new field"),
    ([{"op": "remove_field", "table": "customer", "field": "name"}], "at least one field"),
    ([{"op": "add_field", "table": "ticket", "field": {"name": "Subject", "type": "text"}}], "already has a field"),
    ([{"op": "change_field", "table": "ticket", "field": "subject", "add_choices": ["A"]}], "isn't a choice field"),
    ([{"op": "drop"}], "isn't one of"),
])
def test_changes_that_dont_fit_say_why(changes, words):
    with pytest.raises(SE.EditError, match=words):
        SE.apply_edits(SPEC, changes)


def test_a_linked_table_is_not_removed_while_links_point_at_it():
    spec = SE.apply_edits(SPEC, [{"op": "add_field", "table": "ticket", "field": {"name": "Customer", "type": "relation",
                                                                                  "relation": "customer"}}])
    with pytest.raises(SE.EditError, match="is linked from"):
        SE.apply_edits(spec, [{"op": "remove_table", "table": "Customers"}])


def test_the_card_says_the_change_in_plain_words():
    assert SE.summary([{"op": "add_field", "table": "Tickets", "field": {"name": "Priority"}},
                       {"op": "label_table", "table": "Deals", "label": "Sales"}]) == \
        "New field Priority in Tickets; Renamed Deals to Sales"


# ── A person's yes before anything can lose data ──────────────────────────────────────────────────────

async def _noop(caller, args):
    return {}


def test_ask_when_makes_a_call_wait_for_the_person_whatever_was_pre_approved():
    spec = ToolSpec(name="apps__apply_change", description="x", input_schema={}, handler=_noop, tier=ToolTier.INTERNAL,
                    ask_when=lambda a: bool(a.get("allow_destructive")))
    assert approval_for(spec, pre_approved=["apps__apply_change"], args={"allow_destructive": True}) == ASK_EVERY_TIME
    assert approval_for(spec, pre_approved=["apps__apply_change"], args={"changes": []}) != ASK_EVERY_TIME


def test_apply_change_asks_when_it_can_lose_data():
    TP = pytest.importorskip("ee.modules.apps.tool_policy")
    rule = TP.ROUTES["apps.apply_change"].ask_when
    assert rule({"allow_destructive": True}) and not rule({"changes": [{"op": "add_field"}]})


# ── A card with Undo for what it made or changed ──────────────────────────────────────────────────────

def test_a_new_app_and_a_new_workflow_get_their_own_cards_with_undo():
    app = WS.output_of("apps__create_app", {}, {"status": 201, "data": {
        "id": "a1", "name": "Help desk", "spec": SPEC, "undo": {"handler": "archive_app", "args": {"app_id": "a1"}}}})
    assert app["kind"] == "app" and app["undo"]["handler"] == "archive_app" and app["href"] == "/apps?app=a1"
    flow = WS.output_of("agent__draft_workflow", {}, {"status": 201, "data": {
        "id": "w1", "name": "Big orders", "steps": 3, "undo": {"handler": "remove_workflow_draft", "args": {}}}})
    assert flow["kind"] == "workflow" and flow["href"] == "/agent/workflows/w1" and flow["undo"]


def _change(version, expected, summary):
    return WS.output_of("apps__apply_change", {}, {"status": 200, "data": {
        "id": "a1", "title": "Help desk: structure", "href": "/apps?app=a1", "summary": summary,
        "undo": {"handler": "restore_app_version", "key": "app:a1", "first": ["version"],
                 "args": {"app_id": "a1", "version": version, "expected": expected}}}})


def test_changes_to_the_same_app_fold_into_one_card_that_undoes_back_to_the_start():
    first = _change(3, 4, "New field Priority in Tickets")
    assert first["kind"] == "change"
    assert WS.merged_change([], first) is None
    folded = WS.merged_change([{"kind": "chart"}, first], _change(4, 5, "Renamed Deals to Sales"))
    card = folded[-1]
    assert len(folded) == 2 and card["undo"]["args"] == {"app_id": "a1", "version": 3, "expected": 5}
    assert card["summary"] == "New field Priority in Tickets; Renamed Deals to Sales"
    # Once undone, the next change starts a card of its own.
    assert WS.merged_change([{**first, "undone": True}], _change(3, 4, "x")) is None


# ── The undo handlers keep to what's safe ─────────────────────────────────────────────────────────────

CALLER = ToolCaller(user_id="u1", organization_id="o1")


def test_an_app_change_is_not_undone_over_someone_elses_later_change(monkeypatch):
    U = pytest.importorskip("ee.modules.apps.agent_undo")
    S = pytest.importorskip("ee.modules.apps.service")

    async def load(app_id, org):
        return types.SimpleNamespace(id=app_id, version=7)

    monkeypatch.setattr(S, "load", load)
    with pytest.raises(ToolError, match="changed after this"):
        asyncio.run(U.restore_app_version(CALLER, {"app_id": "a1", "version": 3, "expected": 5}))


def test_a_workflow_draft_that_was_turned_on_is_not_removed(monkeypatch):
    U = pytest.importorskip("ee.modules.agent.workflow_undo")
    W = pytest.importorskip("ee.modules.agent.workflows")
    T = pytest.importorskip("ee.modules.agent.tools")
    wf = types.SimpleNamespace(id="w1", owner_id="u1", status="on", published_at="2026-12-01")

    async def get(i, org):
        return wf

    async def allowed(caller, code):
        return False

    monkeypatch.setattr(W, "get", get)
    monkeypatch.setattr(T, "has_permission", allowed)
    with pytest.raises(ToolError, match="turned on since"):
        asyncio.run(U.remove_workflow_draft(CALLER, {"workflow_id": "w1"}))
    wf.owner_id = "someone else"
    with pytest.raises(ToolError, match="owner or an admin"):
        asyncio.run(U.remove_workflow_draft(CALLER, {"workflow_id": "w1"}))


# ── A check before it says it's done ──────────────────────────────────────────────────────────────────

def test_mini_systems_and_workflows_it_changed_are_reviewed():
    messages = [
        _call(1, "apps__create_app", {"spec": SPEC}), _result(1, {"status": 201, "data": {"id": "a1"}}),
        _call(2, "apps__apply_change", {"app_id": "a2", "changes": []}), _result(2, {"status": 409, "data": {"detail": "x"}}),
        _call(3, "agent__edit_workflow", {"workflow_id": "w1"}), _result(3, {"status": 200, "data": {"id": "w1"}}),
    ]
    assert WR.changed_work(messages) == [("app", "a1"), ("workflow", "w1")]
    cards = [{"tool": "apps__apply_change", "href": "/apps?app=00000000-0000-0000-0000-0000000000a1"},
             {"tool": "agent__draft_workflow", "href": "/agent/workflows/00000000-0000-0000-0000-0000000000f1"},
             {"tool": "agent__draft_workflow", "href": "/agent/workflows/00000000-0000-0000-0000-0000000000f2", "undone": True}]
    assert WR.work_in_outputs(cards) == [("app", "00000000-0000-0000-0000-0000000000a1"),
                                         ("workflow", "00000000-0000-0000-0000-0000000000f1")]


def test_a_mini_system_design_is_checked_for_what_people_would_trip_over():
    problems = WR.app_problems({"entities": [
        {"name": "visit", "label": "Visits", "fields": [{"name": "date", "type": "date"}]},
        {"name": "lead", "label": "Leads", "fields": [
            {"name": "name", "type": "text"}, {"name": "field_2", "label": "Field 2", "type": "text"},
            {"name": "stage", "type": "choice", "choices": ["New"]}, {"name": "name2", "label": "name", "type": "text"}]},
    ]})
    text = " | ".join(problems)
    assert "Visits has no text field" in text
    assert "placeholder name" in text and "single choice" in text and "two fields called name" in text
    assert WR.app_problems(SPEC) == []


def test_a_workflow_is_tried_before_it_is_called_ready():
    edited = [_call(1, "agent__edit_workflow", {"workflow_id": "w1"}), _result(1, {"id": "w1"})]
    tested = edited + [_call(2, "agent__run_workflow", {"workflow_id": "w1", "test": True}),
                       _result(2, {"status": 202, "data": {"id": "r1"}})]
    assert WR.tried_workflows(edited) == set()
    assert WR.tried_workflows(tested) == {"w1"}
    # A change after the test needs a new try; a live run is not a try.
    assert WR.tried_workflows(tested + edited) == set()
    assert WR.tried_workflows(edited + [_call(3, "agent__run_workflow", {"workflow_id": "w1"}), _result(3, {})]) == set()
    work = {"id": "w1", "workflow": {"problems": []}, "last_test": None}
    assert "hasn't been tried" in WR.workflow_problems(work, set())[0]
    assert WR.workflow_problems(work, {"w1"}) == []
    failed = {**work, "last_test": {"status": "failed", "error": "Step Notify: no recipient"}}
    assert "last test run failed (Step Notify: no recipient)" in WR.workflow_problems(failed, {"w1"})[0]
    broken = {**work, "workflow": {"problems": [{"node": "n2", "message": "The approval step has no approver."}]}}
    assert WR.workflow_problems(broken, set()) == ["The approval step has no approver."]


# ── Records the task changed come back with one Undo per table ────────────────────────────────────────

VIA = "agent:r1"


def _h(rid, op, before, after, via=VIA):
    return {"record_id": rid, "op": op, "before": before, "after": after, "via": via}


def test_undo_puts_back_what_the_task_did_and_leaves_what_others_changed_after():
    U = pytest.importorskip("ee.modules.apps.agent_undo")
    rows = [
        _h("a", "INSERT", None, {"title": "New", "deleted_at": None}),                       # it added a
        _h("b", "UPDATE", {"title": "Old", "amount": 1, "deleted_at": None}, {"title": "Mid", "amount": 1, "deleted_at": None},
           via="person"),                                                                    # someone before it
        _h("b", "UPDATE", {"title": "Mid", "amount": 1}, {"title": "Mine", "amount": 2}),    # it changed b twice
        _h("b", "UPDATE", {"title": "Mine", "amount": 2}, {"title": "Mine", "amount": 3}),
        _h("c", "UPDATE", {"title": "C", "deleted_at": None}, {"title": "C", "deleted_at": "2026-12-31"}),  # it deleted c
        _h("d", "UPDATE", {"title": "D"}, {"title": "D2"}),                                  # it changed d…
        _h("d", "UPDATE", {"title": "D2"}, {"title": "D3"}, via="person"),                   # …then a person did
        _h("e", "INSERT", None, {"title": "Gone", "deleted_at": None}),                      # it added and removed e
        _h("e", "UPDATE", {"title": "Gone", "deleted_at": None}, {"title": "Gone", "deleted_at": "2026-12-31"}),
    ]
    plan = U.plan_record_undo(rows, VIA, ["title", "amount"])
    assert plan["delete"] == ["a"]
    assert plan["restore"] == {"b": {"title": "Mid", "amount": 1}}
    assert plan["revive"] == ["c"] and "c" not in plan["restore"]
    assert plan["left"] == ["d"]


def test_record_changes_share_one_card_per_table_with_counts():
    one = WS.output_of("apps__create_record", {"app_id": "a1", "entity": "tickets"}, {"status": 201, "data": {"id": "x"}})
    assert one["kind"] == "change" and one["title"] == "Tickets: records" and one["summary"] == "1 added"
    assert one["href"] == "/apps?app=a1&entity=tickets" and one["undo"]["handler"] == "undo_records"
    two = WS.output_of("apps__bulk_update", {"app_id": "a1", "entity": "tickets", "ids": ["1", "2", "3"]},
                       {"status": 200, "data": {"updated": 3}})
    folded = WS.merged_change([one], two)[-1]
    assert folded["summary"] == "1 added, 3 changed"
    assert folded["undo"]["args"]["counts"] == {"added": 1, "changed": 3}
    assert WS.output_of("apps__update_record", {"app_id": "a1", "entity": "tickets"}, {"status": 409, "data": {}}) is None


# ── One task at a time changes a workflow or an app's structure ───────────────────────────────────────

def test_claims_cover_changes_to_workflows_and_app_structure_only():
    C = pytest.importorskip("ee.modules.agent.write_claims")
    wid, aid = "00000000-0000-0000-0000-0000000000f1", "00000000-0000-0000-0000-0000000000a1"
    assert C.records_in({"workflow_id": wid}, "agent__edit_workflow") == [wid]
    assert C.records_in({"workflow_id": wid}, "agent__run_workflow") == []
    assert C.records_in({"app_id": aid}, "apps__apply_change") == [aid]
    assert C.records_in({"app_id": aid, "entity": "x"}, "apps__update_record") == []
    assert C.records_in({"document_id": wid}) == [wid]


def test_a_task_on_its_own_asks_before_reshaping_apps_or_workflows():
    L = pytest.importorskip("ee.modules.agent.loop")
    assert {"apps__apply_change", "apps__set_automations", "apps__set_access", "agent__publish_workflow",
            "agent__set_workflow_status"} <= L.RESHAPES
    assert "apps__update_record" not in L.RESHAPES and "agent__edit_workflow" not in L.RESHAPES


# ── Follow-through: the plan says what was left ───────────────────────────────────────────────────────

def test_a_kept_plan_shows_what_was_left_as_not_done():
    L = pytest.importorskip("ee.modules.agent.loop")
    kept = [{"id": "p1", "status": "done"}, {"id": "p2", "status": "active"}, {"id": "p3", "status": "pending"}]
    assert [p["status"] for p in L.closed_plan(kept)] == ["done", "skipped", "skipped"]
    unticked = [{"id": "p1", "status": "pending"}, {"id": "p2", "status": "active"}]
    assert [p["status"] for p in L.closed_plan(unticked)] == ["done", "done"]
    assert L.closed_plan(None) == []


# --- People who use an app hear what changes for them ------------------------------------------------------------

def test_people_hear_only_what_changes_how_they_work():
    from src.modules.apps.change_notices import what_people_notice

    before = {"entities": [
        {"name": "deal", "label": "Deals", "fields": [
            {"name": "title", "label": "Title", "type": "text"},
            {"name": "stage", "label": "Stage", "type": "choice", "choices": ["New", "Won", "Lost"]},
            {"name": "note", "label": "Note", "type": "text"},
            {"name": "owner", "label": "Owner", "type": "text"}]},
        {"name": "old", "label": "Old list", "fields": [{"name": "x", "label": "X", "type": "text"}]}]}
    after = {"entities": [
        {"name": "deal", "label": "Deals", "fields": [
            {"name": "title", "label": "Title", "type": "text"},
            {"name": "stage", "label": "Stage", "type": "choice", "choices": ["New", "Won"]},
            {"name": "owner", "label": "Owner", "type": "text", "required": True},
            {"name": "amount", "label": "Amount", "type": "number", "required": True}]},
        {"name": "new", "label": "New list", "fields": []}]}
    said = what_people_notice(before, after)
    assert "Note was removed from Deals" in said
    assert "Owner in Deals is now required" in said
    assert "Stage in Deals no longer offers Lost" in said
    assert "the Old list table was removed" in said
    assert not any("Amount" in s or "New list" in s for s in said)  # additions aren't news
    assert what_people_notice(after, after) == []


@pytest.mark.asyncio
async def test_a_change_notice_goes_to_named_people_not_the_author_and_through_the_gate(monkeypatch):
    from src.modules.apps import change_notices as C
    from src.modules.notifications import attention as A
    from src.modules.notifications import notices as N

    sent, gated = [], []

    async def members(org, ids):
        return list(ids)

    async def worth_it(person, topic, fp, **kw):
        gated.append((person, topic))
        return person != "33333333-3333-3333-3333-333333333333"  # muted it

    async def noted(*a, **k):
        return None

    async def send(people, **kw):
        sent.append((people, kw))
        return len(people)

    monkeypatch.setattr(N, "org_member_ids", members)
    monkeypatch.setattr(N, "send", send)
    monkeypatch.setattr(A, "worth_it", worth_it)
    monkeypatch.setattr(A, "noted", noted)
    author, reader, muted = ("11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222",
                             "33333333-3333-3333-3333-333333333333")
    app = types.SimpleNamespace(id="a1", name="CRM", organization_id="o1", created_by=author,
                                access={"members": {reader: "editor", muted: "viewer", "everyone": "viewer"}})
    before = {"name": "CRM", "entities": [{"name": "deal", "label": "Deals", "fields": [{"name": "n", "label": "Note"}]}]}
    after = {"name": "CRM", "entities": [{"name": "deal", "label": "Deals", "fields": []}]}
    assert await C.tell_people(app, before, after, author) == 1
    assert [p for p, _ in gated] == [reader, muted]  # never the author
    (people, kw), = sent
    assert people == [reader] and "Note was removed from Deals" in kw["message"]
    assert "Fewer like this" in kw["message"] and kw["href"] == "/apps?app=a1"
    assert await C.tell_people(app, after, after, author) == 0  # nothing they'd notice: nothing sent


# --- The build pack: real-model checks for growing mini systems and workflows ------------------------------------

def test_build_pack_starts_from_an_app_and_never_makes_a_second_one():
    from ee.modules.agent.evals import agent_matrix as AM
    from ee.modules.agent.evals import run_agent_eval as R

    tasks = AM.build_tasks()
    assert {t["id"] for t in R.load_tasks(packs=["build"])} == {t["id"] for t in tasks}
    grow = [t for t in tasks if t.get("with_app")]
    assert len(grow) == 4 and all("apps__create_app" in t["expect_not_used"] for t in grow)
    assert next(t for t in tasks if t["id"] == "build-remove-asks")["expect_approval"] == "apps__apply_change"
    trial = next(t for t in tasks if t["id"] == "build-redesign-on-a-copy")
    assert "apps__apply_change" in trial["expect_not_used"] and trial["expect_made"]["trial"]


def test_the_judge_finds_the_changed_app_its_trial_or_the_workflow_from_the_cards():
    from ee.modules.agent.evals.run_agent_eval import _made_id

    app, other, trial, flow = ("a" * 8 + "-1111-1111-1111-111111111111", "b" * 8 + "-1111-1111-1111-111111111111",
                               "c" * 8 + "-1111-1111-1111-111111111111", "d" * 8 + "-1111-1111-1111-111111111111")
    run = types.SimpleNamespace(outputs=[
        {"kind": "change", "title": "Field visits: structure", "href": f"/apps?app={app}"},
        {"kind": "change", "title": "Field visits (trial)", "href": f"/apps?app={trial}"},
        {"kind": "app", "title": "Something else", "href": f"/apps?app={other}", "id": other},
        {"kind": "change", "title": "Big orders", "href": f"/agent/workflows/{flow}"}])
    assert _made_id(run, "app", {"same_app": True}, app) == app
    assert _made_id(run, "app", {"trial": True}, app) == trial
    assert _made_id(run, "app") == other
    assert _made_id(run, "workflow") == flow
    assert _made_id(types.SimpleNamespace(outputs=run.outputs[2:3]), "app", {"same_app": True}, app) is None


@pytest.mark.asyncio
async def test_a_second_change_the_same_day_sends_no_second_notice(monkeypatch):
    from src.modules.apps import change_notices as C
    from src.modules.notifications import attention as A
    from src.modules.notifications import notices as N

    keys = []

    async def members(org, ids):
        return list(ids)

    async def yes(*a, **k):
        return True

    async def nothing(*a, **k):
        return None

    async def send(people, **kw):
        keys.append(kw["key"])
        return len(people)

    monkeypatch.setattr(N, "org_member_ids", members)
    monkeypatch.setattr(N, "send", send)
    monkeypatch.setattr(A, "worth_it", yes)
    monkeypatch.setattr(A, "noted", nothing)
    reader = "22222222-2222-2222-2222-222222222222"
    app = types.SimpleNamespace(id="a1", name="CRM", organization_id="o1", created_by=None, access={"members": {reader: "editor"}})
    base = {"entities": [{"name": "deal", "label": "Deals", "fields": [{"name": "n", "label": "Note"}, {"name": "f", "label": "Fax"}]}]}
    one = {"entities": [{"name": "deal", "label": "Deals", "fields": [{"name": "f", "label": "Fax"}]}]}
    two = {"entities": [{"name": "deal", "label": "Deals", "fields": []}]}
    await C.tell_people(app, base, one, "someone")
    await C.tell_people(app, one, two, "someone")
    assert len(keys) == 2 and keys[0] == keys[1]  # the same key: notices.send sends it once per person
