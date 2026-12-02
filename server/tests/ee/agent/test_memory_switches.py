"""Settings › AI memory: the person and the organization each switch memory and learning; the stricter wins."""

import types

import pytest

from src.modules.agent import memory_prefs as MP
from src.modules.agent import policy as P


def test_the_stricter_level_wins_and_written_rules_always_apply():
    on = MP.combine(P.clean_memory(None), MP._clean_person(None))
    assert all(on.values())
    me_off = MP.combine(P.clean_memory(None), {"use": False, "learn": False})
    assert not me_off["recall_own"] and not me_off["learn"] and not me_off["own_instructions"]
    assert me_off["recall_org_project"] and me_off["remember_on_request"]  # the team's shared memory still helps
    org_off = MP.combine(P.clean_memory({"enabled": False}), MP._clean_person(None))
    assert not any(org_off[k] for k in ("recall_own", "recall_org_project", "learn", "remember_on_request"))
    assert P.clean_memory({"enabled": False, "learn": True}) == {"enabled": False, "learn": False}


def test_the_learned_preferences_store_obeys_the_same_switches():
    from src.modules.ai.utils import user_preference_store as S

    S.set_memory_flags(user_id="u-mem", use=False, learn=False)
    try:
        assert S._off("learn", "u-mem", None) and S.format_preference_hint("u-mem") == ""
        S.record_successful_query("u-mem", "revenue by week", "select 1")
        assert not S.get_preferences("u-mem")
    finally:
        S.set_memory_flags(user_id="u-mem", use=True, learn=True)
    assert not S._off("learn", "u-mem", None)
    S.set_memory_flags(organization_id="o-mem", use=True, learn=False)
    try:
        assert S._off("learn", "anyone", "o-mem") and not S._off("use", "anyone", "o-mem")
    finally:
        S.set_memory_flags(organization_id="o-mem", use=True, learn=True)


@pytest.mark.asyncio
async def test_remember_saves_only_what_the_person_asked_for_while_learning_is_off(monkeypatch):
    from src.modules.agent import loop as L

    saved = []

    async def remember(**kw):
        saved.append(kw)
        return {"id": "m1"}

    monkeypatch.setattr(L.M, "remember", remember)
    caller = types.SimpleNamespace(user_id="u", organization_id="o", project_id=None)
    run = types.SimpleNamespace(id="r")

    async def learning_off(*_):
        return MP.combine(P.clean_memory(None), {"use": True, "learn": False})

    monkeypatch.setattr(MP, "effective", learning_off)
    out, _ = await L._runtime_tool(run, caller, "remember", {"content": "Fiscal year starts in April"})
    assert out["ok"] is False and not saved
    out, _ = await L._runtime_tool(run, caller, "remember", {"content": "Fiscal year starts in April", "asked_by_person": True})
    assert out["ok"] is True and len(saved) == 1

    async def org_off(*_):
        return MP.combine(P.clean_memory({"enabled": False}), MP._clean_person(None))

    monkeypatch.setattr(MP, "effective", org_off)
    out, _ = await L._runtime_tool(run, caller, "remember", {"content": "x", "asked_by_person": True})
    assert out["ok"] is False and "turned off in this organization" in out["note"]
