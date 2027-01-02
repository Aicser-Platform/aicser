"""Put exposed API routes (route_catalog.py) into the Kernel tool registry.

Each exposed route becomes one tool for the Agent, MCP clients and the CLI, alongside the
hand-written tools. A hand-written tool keeps its name: a route tool with the same name is
skipped and logged, never swapped in silently.
"""

from __future__ import annotations

import logging
import threading
from typing import Any, Dict, List

from src.core.route_catalog import RouteTool, build_route_catalog
from src.core.route_invoker import bind_app, invoke_route
from src.core.tool_registry import ToolCaller, ToolSpec, get_tool_registry

logger = logging.getLogger(__name__)

SOURCE_PREFIX = "route:"

_registered = False
_register_lock = threading.Lock()


def _handler(entry: RouteTool):
    async def call(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
        return await invoke_route(caller, entry, args)

    return call


def spec_for(entry: RouteTool) -> ToolSpec:
    policy = entry.policy
    return ToolSpec(
        name=entry.name,
        description=policy.description,
        input_schema=entry.input_schema,
        handler=_handler(entry),
        tier=policy.tier,
        permission_code=entry.permission,
        sku=policy.sku,
        feature=entry.feature,
        surfaces=policy.surfaces,
        core=policy.core,
        untrusted_output=policy.untrusted_output,
        ask_when=policy.ask_when,
        source=f"{SOURCE_PREFIX}{entry.operation_id}",
    )


def register_route_tools(app) -> List[str]:
    """Bind the app for in-process calls and register its exposed routes. Returns the tool names."""
    from src.core.tool_registry import load_registered_tools

    bind_app(app)
    registry = load_registered_tools()  # hand-written tools first, so they keep their names
    added: List[str] = []
    for entry in build_route_catalog(app).values():
        existing = registry.get(entry.name)
        if existing is not None and not existing.source.startswith(SOURCE_PREFIX):
            logger.warning("Route tool %s skipped: %s already provides a tool with that name",
                           entry.operation_id, existing.source or "a module")
            continue
        registry.register(spec_for(entry))
        added.append(entry.name)
    global _registered
    _registered = True
    return added


def ensure_route_tools() -> int:
    """Register route tools in a process that didn't start the API (the job worker), on first need.

    The app is imported only when some module exposes a route: until then this costs a read of
    the policy files, not the memory and seconds of loading every router. Safe to call often.
    Blocking (it may import the app): from async code, run it in a thread.
    """
    if _registered:
        return 0
    with _register_lock:
        if _registered:
            return 0
        from src.core.route_catalog import load_route_policies

        if not any(policy.expose for policy in load_route_policies().values()):
            return 0
        import importlib

        return len(register_route_tools(importlib.import_module("src.main").app))
