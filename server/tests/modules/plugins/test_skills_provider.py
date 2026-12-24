"""Tests for Plug-in AISkillContribution -> ToolRegistry provider."""

from __future__ import annotations

from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest

from src.core.tool_registry import ToolCaller, ToolError, ToolTier
from src.modules.plugins import registry
from src.modules.plugins.skills_provider import plugin_skill_tool_specs, schema_from_callable


def _sample_sync(brief: str, duration_seconds: int = 30, config=None) -> dict:
    return {"brief": brief, "duration": duration_seconds, "cfg": config}


async def _sample_async(query: str, count: int = 5, config=None, transport=None) -> dict:
    return {"query": query, "count": count, "has_cfg": bool(config)}


def test_schema_from_callable_excludes_internal_params():
    schema = schema_from_callable(_sample_async)
    assert schema["required"] == ["query"]
    assert set(schema["properties"].keys()) == {"query", "count"}
    assert schema["properties"]["query"]["type"] == "string"
    assert schema["properties"]["count"]["type"] == "integer"
    assert schema["properties"]["count"]["default"] == 5


@pytest.mark.asyncio
async def test_plugin_skill_tool_specs_discovers_and_executes_active_skills(monkeypatch):
    registry.discover(force=True)

    states = [
        SimpleNamespace(id="media_gen", active=True),
        SimpleNamespace(id="lark", active=False),
    ]

    @asynccontextmanager
    async def fake_session():
        yield object()

    async def fake_states(db, scope_key, organization_id=None):
        return states

    async def fake_cfg(db, scope_key, plugin_id):
        return {"api_key": "k-secret"}

    monkeypatch.setattr("src.db.session.async_session", fake_session)
    monkeypatch.setattr("src.modules.plugins.service.get_plugin_states", fake_states)
    monkeypatch.setattr("src.modules.plugins.service.get_decrypted_plugin_config", fake_cfg)

    caller = ToolCaller(user_id="u1", organization_id="org-1")
    specs = await plugin_skill_tool_specs(caller)
    by_name = {s.name: s for s in specs}

    # Only active plug-in skills are exposed.
    assert {"generate_image", "plan_short_video"} <= set(by_name)
    assert "lark_send_message" not in by_name

    assert by_name["plan_short_video"].tier == ToolTier.READ
    assert by_name["generate_image"].tier == ToolTier.EXTERNAL
    assert by_name["plan_short_video"].source == "plugin:media_gen"

    # Sync skill executes cleanly via asyncio.to_thread.
    res = await by_name["plan_short_video"].handler(
        caller, {"brief": "Launch budget tracker", "duration_seconds": 20}
    )
    assert res["status"] == "ok"
    assert res["duration_seconds"] == 20

    # If the plug-in is later disabled, invocation refuses with ToolError.
    states[0].active = False
    with pytest.raises(ToolError):
        await by_name["plan_short_video"].handler(caller, {"brief": "Launch"})
