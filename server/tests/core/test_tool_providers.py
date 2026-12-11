"""Integrations wherever the person works: tools from outside MCP servers, connected apps and Plug-ins come from one
provider list, so the Agent, Code Mode and the CLI find and call the same ones, under the same approval rules."""

import pytest

from src.core import tool_registry as R
from src.core.tool_registry import ToolCaller, ToolSpec, ToolTier
from src.modules.tools import router as T

CALLER = ToolCaller(user_id="u1", organization_id="o1")


def _spec(name, tier, source):
    async def handler(caller, args):
        return {"from": source, "args": args}

    return ToolSpec(name=name, description=f"{source} tool", tier=tier, input_schema={"type": "object", "properties": {}},
                    handler=handler, source=source, surfaces=frozenset({"agent"}), untrusted_output=True, core=False)


@pytest.fixture
def providers(monkeypatch):
    async def mcp(caller):
        return [_spec("mcp_aisam_list_videos", ToolTier.READ, "mcp:aisam"), _spec("mcp_aisam_create_video", ToolTier.EXTERNAL, "mcp:aisam")]

    async def apps(caller):
        return [_spec("app_crm_search", ToolTier.READ, "app:crm")]

    async def broken(caller):
        raise RuntimeError("server down")

    R.load_registered_tools()  # the real modules register first, into the real list
    monkeypatch.setattr(R, "_PROVIDERS", {"mcp": mcp, "apps": apps, "broken": broken})


@pytest.mark.asyncio
async def test_one_failing_integration_never_hides_the_others(providers):
    names = {s.name for s in await R.caller_tools(CALLER)}
    assert names == {"mcp_aisam_list_videos", "mcp_aisam_create_video", "app_crm_search"}


@pytest.mark.asyncio
async def test_code_mode_finds_and_runs_integration_reads_but_not_outside_effects(providers, monkeypatch):
    async def entitled(caller, candidates, max_tier=4, **kw):
        return {s.name: s for s in candidates}

    async def policy(caller):
        return {"pre_approved": ["mcp_aisam_create_video"]}

    async def nothing(*a, **k):
        return {}

    async def no_audit(*a, **k):
        return None

    monkeypatch.setattr(T, "entitled_tools", entitled)
    monkeypatch.setattr(T, "org_tool_policy", policy)
    monkeypatch.setattr(T, "_audit", no_audit)
    monkeypatch.setattr("src.core.tool_access.autonomy_context", nothing)
    specs, _ = await T._permitted(CALLER)
    assert {"mcp_aisam_list_videos", "app_crm_search"} <= set(specs)
    out = await T.call_as(CALLER, "app_crm_search", {"q": "acme"}, client=T.CODE_CLIENT)
    assert out["result"] == {"from": "app:crm", "args": {"q": "acme"}}
    with pytest.raises(T.ToolRefused) as exc:  # a script has read untrusted text: outside effects go back to the person
        await T.call_as(CALLER, "mcp_aisam_create_video", {}, client=T.CODE_CLIENT)
    assert exc.value.status_code == 409


def test_every_integration_module_registers_a_provider():
    R.load_registered_tools()
    assert {"mcp_servers", "connected_apps", "plugin_mcp", "plugin_skills"} <= set(R._PROVIDERS)
