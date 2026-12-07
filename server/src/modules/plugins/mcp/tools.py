"""Plug-ins' MCP servers as tools: an Active Plug-in that contributes an MCP server gives the person its tools, named
``mcp_<plugin>_<tool>``, wherever they work (Agent, Code Mode, CLI) through the shared provider list.

A tool the server marks read-only is a read; anything else reaches outside and is approved as such. What comes back is
outside text (untrusted). The list is cached for a few minutes per scope so a task doesn't ask every server each turn.
"""

from __future__ import annotations

import logging
import time
from typing import Any, Dict, List, Tuple

from src.core.tool_registry import ToolCaller, ToolError, ToolSpec, ToolTier, register_tool_provider

logger = logging.getLogger(__name__)

CACHE_SECONDS = 300
_cache: Dict[str, Tuple[float, list]] = {}


async def _discovered(scope_key: str, organization_id: str | None) -> list:
    hit = _cache.get(scope_key)
    if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
        return hit[1]
    from src.db.session import async_session
    from src.modules.plugins.mcp.service import discover_org_mcp_skills

    async with async_session() as db:
        skills = await discover_org_mcp_skills(db, scope_key, organization_id)
    _cache[scope_key] = (time.monotonic(), skills)
    return skills


async def plugin_mcp_tool_specs(caller: ToolCaller) -> List[ToolSpec]:
    from src.modules.plugins.service import resolve_scope_key

    scope_key = resolve_scope_key(caller.organization_id)
    specs: List[ToolSpec] = []
    for skill in await _discovered(scope_key, caller.organization_id):

        def _make(plugin_id: str = skill.plugin_id, remote: str = skill.remote_tool_name):
            async def handler(c: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
                from src.db.session import async_session
                from src.modules.plugins import service as plugin_service
                from src.modules.plugins.mcp.client import McpClient

                scope = plugin_service.resolve_scope_key(c.organization_id)
                async with async_session() as db:
                    active = {s.id for s in await plugin_service.get_plugin_states(db, scope_key=scope,
                                                                                   organization_id=c.organization_id)
                              if s.active}
                    if plugin_id not in active:
                        raise ToolError("This Plug-in is no longer active.")
                    cfg = await plugin_service.get_decrypted_plugin_config(db, scope_key=scope, plugin_id=plugin_id) or {}
                from src.modules.plugins import registry

                manifest = registry.get_manifest(plugin_id)
                url = cfg.get("endpoint_url") or next((getattr(x, "default_url", None) for x in manifest.contributions
                                                       if getattr(x, "kind", "") == "mcp_server"), None)
                if not url:
                    raise ToolError("This Plug-in has no MCP address set.")
                allowed = cfg.get("allowed_tools")
                if isinstance(allowed, list) and remote not in allowed:
                    raise ToolError("This tool isn't allowed for this Plug-in.")
                try:
                    result = await McpClient(endpoint_url=url, auth_token=cfg.get("auth_token"),
                                             custom_headers=cfg.get("custom_headers"), timeout=60).call_tool(remote, args)
                except Exception as exc:  # noqa: BLE001
                    raise ToolError(f"The Plug-in's tool didn't respond: {type(exc).__name__}") from exc
                return result if isinstance(result, dict) else {"result": result}
            return handler

        specs.append(ToolSpec(
            name=skill.name, description=skill.description, input_schema=skill.input_schema or {"type": "object", "properties": {}},
            handler=_make(), tier=ToolTier.READ if skill.is_read_only else ToolTier.EXTERNAL, untrusted_output=True,
            source=f"plugin:{skill.plugin_id}", surfaces=frozenset({"agent"}), core=False))
    return specs


register_tool_provider("plugin_mcp", plugin_mcp_tool_specs)
