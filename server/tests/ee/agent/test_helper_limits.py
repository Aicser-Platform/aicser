"""A helper never gets more than the task that asked: access, tools, approvals, money it may commit, credits or files."""

import types

import pytest

from src.core import run_envelope as E
from src.modules.agent import authority_gate as G
from src.modules.agent import inherit as I
from src.modules.agent import write_claims as WC


def _run(**ctx):
    return types.SimpleNamespace(id="r1", context=ctx, untrusted_seen=False)


def test_a_child_is_held_to_the_tightest_of_both():
    parent = _run(max_tier=1, disabled_tools=["web_search"], skill={"tools": ["run_sql", "make_chart"]},
                  limits={"sources": ["ds-a", "ds-b"], "libraries": ["lib-1"]}, budget_credits=40, effort="low",
                  objective_id="g1", agent_id="a-fin")
    child = I.child_context(parent, {"max_tier": 3, "disabled_tools": ["send_email"], "limits": {"sources": ["ds-b", "ds-c"]},
                                     "budget_credits": 100})
    assert child["max_tier"] == 1
    assert child["disabled_tools"] == ["send_email", "web_search"]
    assert child["tools_only"] == ["make_chart", "run_sql"]
    assert child["limits"] == {"sources": ["ds-b"], "libraries": ["lib-1"]}
    assert child["budget_credits"] == 40
    assert child["effort"] == "low" and child["objective_id"] == "g1"
    assert child["root_run_id"] == "r1" and child["bound_by"] == ["a-fin"]


def test_the_root_and_the_assistants_bound_carry_down_every_hop():
    hop1 = I.child_context(_run(agent_id="a-lead"), {"agent_id": "a-spec"})
    hop2 = I.child_context(types.SimpleNamespace(id="r2", context=hop1), {"agent_id": "a-other"})
    assert hop2["root_run_id"] == "r1" and hop2["bound_by"] == ["a-lead", "a-spec"]


def test_an_unlimited_asker_leaves_the_helpers_own_limits():
    child = I.child_context(_run(), {"limits": {"sources": ["ds-x"]}, "max_tier": 3})
    assert child["limits"] == {"sources": ["ds-x"]} and child["max_tier"] == 3 and "tools_only" not in child


def test_the_envelope_enforces_what_the_context_says():
    env = E.from_context(I.child_context(_run(max_tier=0, limits={"sources": ["ds-a"]}), {}))
    assert not env.allows_tool("save_dashboard", 2) and env.allows_tool("run_sql", 0)
    assert env.allows_source("ds-a") and not env.allows_source("ds-z")
    assert E.from_context({}) is None


@pytest.mark.asyncio
async def test_outside_text_a_helper_read_binds_the_asker(monkeypatch):
    from src.modules.agent import workspace as W

    saved = {}

    async def update_run(rid, **kw):
        saved.update(kw)

    monkeypatch.setattr(W, "update_run", update_run)
    run = _run()
    await I.outside_text_seen(run, types.SimpleNamespace(untrusted_seen=True))
    assert run.untrusted_seen and saved == {"untrusted_seen": True}


@pytest.mark.parametrize("job,area,amount,over", [
    ({"authority": {"payments": 500}}, "payments", 400, False),
    ({"authority": {"payments": 500}}, "payments", 600, True),
    ({"authority": {"payments": 500}}, "payments", None, True),  # not knowing never lowers the bar
    ({"authority": {}, "risk": "high"}, "payments", 1, True),
    ({"authority": {}, "risk": "high"}, "messages", 1, False),
    ({"authority": {}, "risk": "low"}, "payments", 10_000, False),
])
def test_an_assistants_own_limit(job, area, amount, over):
    assert G.over_limit(job, area, amount) is over


class _Spec:
    name = "apps__shop_order_paid"
    description = "Mark an order paid."


async def _gate(monkeypatch, *, jobs, asker="u-asker", needed_groups=()):
    import src.core.autonomy as AU
    from src.core import authority

    async def amount_for(*a, **k):
        return 900.0

    async def decide(org, requester, area, amount):
        return authority.Decision(area=area, amount=amount, groups=[list(g) for g in needed_groups])

    async def get_jobs(org, ids):
        return jobs

    made = []

    async def create(kind, **kw):
        made.append(kw["decider_id"])
        return {"id": f"req-{len(made)}"}

    async def names(ids):
        return {}

    monkeypatch.setattr(AU, "area_of", lambda name: "payments")
    monkeypatch.setattr(AU, "amount_for", amount_for)
    monkeypatch.setattr(authority, "decide", decide)
    monkeypatch.setattr(authority, "names", names)
    monkeypatch.setattr(G, "_jobs", get_jobs)
    monkeypatch.setattr(G.AR, "create", create)
    run = types.SimpleNamespace(id="r1", goal="Pay supplier", context={"agent_id": "a-fin"})
    caller = types.SimpleNamespace(organization_id="o1", user_id=asker)
    return await G.check(run, caller, _Spec(), {"name": _Spec.name, "arguments": {}}, "c1"), made


@pytest.mark.asyncio
async def test_over_its_limit_the_accountable_person_decides(monkeypatch):
    out, made = await _gate(monkeypatch, jobs=[{"authority": {"payments": 500}, "accountable": "u-boss", "member": True}])
    assert out and made == ["u-boss"]


@pytest.mark.asyncio
async def test_within_its_limit_nothing_extra_is_asked(monkeypatch):
    out, made = await _gate(monkeypatch, jobs=[{"authority": {"payments": 5000}, "accountable": "u-boss", "member": True}])
    assert out is None and made == []


@pytest.mark.asyncio
async def test_the_accountable_asker_decides_every_time(monkeypatch):
    out, made = await _gate(monkeypatch, asker="u-boss", jobs=[{"authority": {"payments": 500}, "accountable": "u-boss", "member": True}])
    assert out == {"own": True} and made == []


@pytest.mark.asyncio
async def test_a_departed_accountable_person_never_lets_the_assistant_decide(monkeypatch):
    out, made = await _gate(monkeypatch, jobs=[{"authority": {"payments": 500}, "accountable": "u-gone", "member": False}])
    assert out == {"own": True} and made == []


@pytest.mark.asyncio
async def test_the_company_matrix_still_applies_after_the_assistants_own(monkeypatch):
    out, made = await _gate(monkeypatch, needed_groups=[["u-cfo"]],
                            jobs=[{"authority": {"payments": 500}, "accountable": "u-boss", "member": True}])
    assert made == ["u-boss", "u-cfo"] and len(out["groups"]) == 2


def test_only_record_ids_are_claimed():
    ids = WC.records_in({"document_id": "0f8fad5b-d9cb-469f-a165-70867728950e", "title": "x", "workbook_id": "not-an-id"})
    assert ids == ["0f8fad5b-d9cb-469f-a165-70867728950e"]
    assert WC.root_of(_run(root_run_id="root")) == "root" and WC.root_of(_run()) == "r1"
