"""An employee-built assistant's depth: the exact tools it may use reach its task, the tools offered stay within what
Actions may reach, a hand-over person is named to the task, and older published assistants aren't all "changed"."""

from ee.modules.embed import agents as A


def test_the_tools_chosen_reach_the_task_and_nothing_wider():
    catalog = A.tool_catalog()
    assert catalog and all(not t["name"].startswith("ask_") for t in catalog)
    assert all(set(t) == {"name", "description", "area", "changes", "limitable"} for t in catalog)
    from src.core.tool_registry import load_registered_tools

    tiers = {s.name: int(s.tier) for s in load_registered_tools().list(surface="agent")}
    assert all(tiers[t["name"]] <= A.ACTIONS_MAX_TIER for t in catalog)  # never a tool that reaches outside
    some = [catalog[0]["name"], "not_a_tool", catalog[0]["name"]]
    assert A.clean_tools(some) == [catalog[0]["name"]]
    ctx = A.agent_task_context({"id": "a1", "name": "Finance", "tools": [catalog[0]["name"]]})
    assert ctx["tools_only"] == [catalog[0]["name"]] and ctx["max_tier"] == A.ACTIONS_MAX_TIER
    assert "tools_only" not in A.agent_task_context({"id": "a1", "name": "Finance", "tools": []})


def test_the_hand_over_person_is_named_to_the_task():
    ctx = A.agent_task_context({"id": "a1", "name": "Finance", "handover_user_id": "u2", "handover_name": "Ben"})
    assert ctx["handover"] == {"user_id": "u2", "name": "Ben"}
    assert "handover" not in A.agent_task_context({"id": "a1", "name": "Finance", "handover_user_id": None})


def test_settings_an_assistant_was_published_before_dont_count_as_changes():
    live = {"name": "Finance", "system_prompt": "x"}
    assert not A.differs({"name": "Finance", "system_prompt": "x", "tools": [], "about": None}, live)
    assert A.differs({"name": "Finance", "system_prompt": "x", "tools": ["query_data"]}, live)
    assert A.differs({"name": "Finance 2", "system_prompt": "x"}, live)
    assert not A.differs({"name": "x"}, None)
