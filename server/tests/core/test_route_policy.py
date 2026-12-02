"""Every API route is decided (tool or hidden) or still on the shrinking undecided list.

A new route fails this test until its module's tool_policy.py decides it — so agents, MCP and the
CLI grow on purpose, never by accident. Deciding an old route means deleting its line from
route_policy_undecided.txt; a line left behind for a route that is now decided fails too.
"""

from __future__ import annotations

from pathlib import Path

from src.core.route_catalog import api_routes, build_route_catalog, load_route_policies

UNDECIDED = Path(__file__).with_name("route_policy_undecided.txt")


def _undecided_list() -> set:
    return {
        line.strip()
        for line in UNDECIDED.read_text().splitlines()
        if line.strip() and not line.startswith("#")
    }


def test_every_route_is_decided_or_on_the_shrinking_list():
    from src.main import app

    routes = {r.unique_id for r in api_routes(app)}
    decided = set(load_route_policies())
    waiting = _undecided_list()

    new = sorted(routes - decided - waiting)
    assert not new, (
        "New API routes need a decision in their module's tool_policy.py (tool(...) or hidden(...)):\n  "
        + "\n  ".join(new[:40])
    )
    # The list holds both editions' routes (Community has a few that Enterprise replaces), so only
    # a route that is now decided counts as stale here.
    stale = sorted(waiting & decided)
    assert not stale, "Remove these lines from route_policy_undecided.txt:\n  " + "\n  ".join(stale[:40])


def test_exposed_routes_build_into_valid_tools():
    from src.main import app

    for entry in build_route_catalog(app).values():
        assert entry.policy.tier is not None
        assert entry.input_schema["type"] == "object"
        assert entry.policy.description


# Routes only Community Edition serves (Enterprise replaces them); a policy may name them.
COMMUNITY_ONLY = {
    "ai.generate_text_to_sql", "ai.list_models", "ai.model_status",
    "pricing.community_usage_summary", "pricing.current_plan", "pricing.list_plans",
}


def test_policies_name_real_routes():
    """Enterprise serves (almost) every route, so there a policy naming an unknown route is a typo."""
    from src.core.edition import is_ee_enabled
    from src.core.route_catalog import unknown_policy_ids
    from src.main import app

    if not is_ee_enabled():
        return
    typos = set(unknown_policy_ids(app, load_route_policies())) - COMMUNITY_ONLY
    assert not typos, "These policy entries name routes that don't exist: " + ", ".join(sorted(typos))
