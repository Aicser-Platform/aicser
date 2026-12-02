"""Code Mode (tools/router.call_as with the sandbox's client): a script finds and calls tools as the person, never the
sandbox itself, and anything that needs approval or reaches outside the company is refused there."""

import pytest

from src.core.tool_registry import ToolSpec, ToolTier
from src.modules.tools import router as T


def _spec(name, tier, result=None):
    async def handler(caller, args):
        return result if result is not None else {"echo": args}

    return ToolSpec(name=name, description="d", tier=tier, input_schema={"type": "object", "properties": {}}, handler=handler)


@pytest.fixture
def tools(monkeypatch):
    specs = {s.name: s for s in (_spec("list_orders", ToolTier.READ), _spec("make_doc", ToolTier.WORKSPACE),
                                 _spec("edit_record", ToolTier.INTERNAL), _spec("send_message", ToolTier.EXTERNAL),
                                 _spec("run_python", ToolTier.WORKSPACE), _spec("big", ToolTier.READ, {"x": "y" * 500_000}))}

    async def permitted(caller):
        return specs, {"pre_approved": ["edit_record", "send_message"]}

    async def no_autonomy(*a, **k):
        return {}

    async def no_audit(*a, **k):
        return None

    monkeypatch.setattr(T, "_permitted", permitted)
    monkeypatch.setattr(T, "_audit", no_audit)
    monkeypatch.setattr("src.core.tool_access.autonomy_context", no_autonomy)
    return specs


CALLER = T.ToolCaller(user_id="u1", organization_id="o1")


@pytest.mark.asyncio
async def test_a_script_runs_reads_and_workspace_steps(tools):
    out = await T.call_as(CALLER, "list_orders", {"open": True}, client=T.CODE_CLIENT)
    assert out == {"status": "ok", "tool": "list_orders", "result": {"echo": {"open": True}}}
    assert (await T.call_as(CALLER, "make_doc", {}, client=T.CODE_CLIENT))["status"] == "ok"
    # Pre-approved by the organization: runs from code too.
    assert (await T.call_as(CALLER, "edit_record", {}, client=T.CODE_CLIENT))["status"] == "ok"


@pytest.mark.asyncio
async def test_outside_effects_and_the_sandbox_itself_are_refused_in_code(tools):
    with pytest.raises(T.ToolRefused) as exc:
        await T.call_as(CALLER, "send_message", {}, client=T.CODE_CLIENT)  # even pre-approved: code reads untrusted text
    assert exc.value.status_code == 409
    with pytest.raises(T.ToolRefused):
        await T.call_as(CALLER, "run_python", {}, client=T.CODE_CLIENT)
    # Outside code, the same pre-approved send runs.
    assert (await T.call_as(CALLER, "send_message", {}, client="cli"))["status"] == "ok"


@pytest.mark.asyncio
async def test_big_results_are_capped_for_scripts(tools):
    out = await T.call_as(CALLER, "big", {}, client=T.CODE_CLIENT)
    assert out["truncated"] and len(out["result_head"]) == T.MAX_CODE_RESULT
