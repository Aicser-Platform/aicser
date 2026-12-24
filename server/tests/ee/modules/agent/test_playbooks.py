"""Expert playbooks: listed cheaply, read in full by name, offered to every surface as a core tool,
and never pointing at a tool that doesn't exist."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

from src.modules.agent import playbooks as P

ROLES = {"data-scientist", "feature-preparation", "forecasting", "ai-decisions", "data-engineer",
         "data-preparation", "semantic-modeller", "analyst", "reports-and-decks", "bi-developer",
         "governance-steward", "operations-alerts", "master-data", "sheets-and-notebooks", "business-apps",
         "documents-and-forms", "mail-and-calendar", "workflow-outcomes", "shop-adviser", "shop-reach",
         "analytics-setup", "incident-response", "video-production", "design-and-architecture",
         "graphic-design-and-marketing", "finance-and-accounting", "finance-valuation-modeling",
         "finance-portfolio-and-risk", "sales-and-crm", "ai-sdr", "project-management",
         "operations-and-supply-chain", "company-strategy", "digital-products",
         "software-and-code", "math-and-physics", "biology-and-health", "mentality-and-wellbeing",
         "spirituality-and-ethics", "audio-and-voice", "multimodal-and-senses"}
# Words in backticks that are arguments or values, not tools.
NOT_TOOLS = {"allow_destructive", "expected_updated_at", "expected_version", "time_col", "value_col", "resample_to", "out_of_time", "retrain_after_update", "series_cols",
             "reason_groups", "automl.reason_groups", "expected_close", "next_step", "said_once",
             "add_footage", "file_id"}  # an edit_slides action and its field, not tools
# Tools the agent loop provides itself (agent/tools.py), outside the shared registry.
LOOP_TOOLS = {"find_tools", "update_plan", "read_result", "run_parallel", "ask_user", "recall", "remember"}
PLUGINS_DIR = Path(__file__).resolve().parents[4] / "plugins"


def _plugin_skill_names() -> set[str]:
    """AI skills contributed by the optional plug-ins under server/plugins/*/ (e.g. Sculta's sculta_* tools).

    They register only when a plug-in is installed, so read each manifest straight from its source file
    (manifests import nothing heavy) instead of requiring the plug-in to be pip-installed."""
    names: set[str] = set()
    for init in sorted(PLUGINS_DIR.glob("*/aicser_plugin_*/__init__.py")):
        spec = importlib.util.spec_from_file_location(f"_manifest_{init.parent.name}", init)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        names |= {c["skill_name"] for c in module.manifest.get("contributions", [])
                  if c.get("kind") == "ai_skill" and c.get("skill_name")}
    return names


def test_every_role_has_a_playbook_with_a_title_and_when_to_use_it():
    assert set(P.names()) == ROLES
    for item in P.listing()["playbooks"]:
        assert item["title"] and len(item["when"]) > 30
        assert len(P.get(item["name"])["body"]) > 400


@pytest.mark.asyncio
async def test_the_tool_lists_without_a_name_and_reads_one_by_name():
    listed = await P.playbooks_tool(None, {})
    assert {p["name"] for p in listed["playbooks"]} == ROLES and "body" not in listed["playbooks"][0]
    one = await P.playbooks_tool(None, {"name": "Feature preparation"})
    assert one["name"] == "feature-preparation" and "as_of" in one["playbook"]
    missing = await P.playbooks_tool(None, {"name": "astrology"})
    assert "No playbook" in missing["error"] and missing["playbooks"]


def test_playbooks_is_a_core_tool_every_plan_reads():
    from src.core.tool_registry import get_tool_registry
    from src.modules.ai import governed_tools  # noqa: F401  (registers)

    spec = get_tool_registry().get("playbooks")
    assert spec.core and spec.sku == "kernel" and int(spec.tier) == 0
    assert {"agent", "mcp"} <= set(spec.surfaces)


def test_playbooks_only_name_tools_that_exist():
    from src.core.route_catalog import default_tool_name, load_route_policies
    from src.core.route_tools import ensure_route_tools
    from src.core.tool_registry import get_tool_registry
    from src.main import app  # noqa: F401  (imports every module that registers tools)

    ensure_route_tools()
    plugin_tools = _plugin_skill_names()
    assert {"sculta_design_brief", "sculta_build_model", "sculta_render_preview"} <= plugin_tools
    known = {s.name for s in get_tool_registry().list()} | LOOP_TOOLS | plugin_tools
    known |= {p.name or default_tool_name(k) for k, p in load_route_policies().items() if p.expose}
    unknown = {}
    for name in P.names():
        bad = sorted(set(P.tools_named(P.get(name)["body"])) - known - NOT_TOOLS)
        if bad:
            unknown[name] = bad
    assert not unknown, f"Playbooks name tools that don't exist: {unknown}"
