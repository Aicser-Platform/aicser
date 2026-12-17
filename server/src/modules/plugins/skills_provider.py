"""Plug-ins' AI Skills as tools: an Active Plug-in that contributes ``ai_skill`` entries exposes them
to the Agent, Code Mode (``run_python``), the CLI, and MCP through the shared ``ToolRegistry`` provider list.

Each skill's ``target`` (``package.module:callable``) is imported lazily on invocation, receives the
plug-in's decrypted ``config`` when its signature accepts it, and is gated by Active state
(``Installed ∧ Entitled ∧ Enabled``) plus ``permission_code``.
"""

from __future__ import annotations

import asyncio
import importlib
import inspect
import logging
import types
from typing import Any, Callable, Dict, List, Optional, Union, get_args, get_origin, get_type_hints

from src.core.tool_registry import ToolCaller, ToolError, ToolSpec, ToolTier, register_tool_provider
from src.modules.plugins.manifest import AISkillContribution

logger = logging.getLogger(__name__)

_INTERNAL_PARAMS = frozenset({"config", "transport", "caller", "db"})
_READ_PREFIXES = ("plan_", "search_", "list_", "get_", "read_", "find_", "lookup_")
_READ_INFIXES = ("_search_", "_list_", "_get_", "_read_", "_lookup_")


def _infer_tier(skill_name: str) -> ToolTier:
    lower = skill_name.lower()
    if lower.startswith(_READ_PREFIXES) or any(tok in lower for tok in _READ_INFIXES):
        return ToolTier.READ
    return ToolTier.EXTERNAL


def _json_type_for(annotation: Any) -> Dict[str, Any]:
    """Best-effort JSON Schema property type from a Python type annotation."""
    if annotation is inspect.Parameter.empty or annotation is Any:
        return {"type": "string"}

    origin = get_origin(annotation)
    if origin in (Union, types.UnionType):
        non_none = [a for a in get_args(annotation) if a is not type(None)]
        if len(non_none) == 1:
            return _json_type_for(non_none[0])
        if non_none:
            return _json_type_for(non_none[0])

    if origin in (list, tuple, set, frozenset):
        args = get_args(annotation)
        item_schema = _json_type_for(args[0]) if args else {"type": "string"}
        return {"type": "array", "items": item_schema}

    if origin in (dict,):
        return {"type": "object"}

    if annotation is bool:
        return {"type": "boolean"}
    if annotation is int:
        return {"type": "integer"}
    if annotation is float:
        return {"type": "number"}
    if annotation is str:
        return {"type": "string"}
    if annotation is list:
        return {"type": "array"}
    if annotation is dict:
        return {"type": "object"}
    return {"type": "string"}


def schema_from_callable(fn: Callable[..., Any]) -> Dict[str, Any]:
    """Build an OpenAI/MCP-compatible JSON Schema from a skill callable's signature."""
    sig = inspect.signature(fn)
    try:
        hints = get_type_hints(fn)
    except Exception:
        hints = {}

    properties: Dict[str, Any] = {}
    required: List[str] = []

    for param_name, param in sig.parameters.items():
        if param_name in _INTERNAL_PARAMS:
            continue
        if param.kind in (inspect.Parameter.VAR_POSITIONAL, inspect.Parameter.VAR_KEYWORD):
            continue
        prop = _json_type_for(hints.get(param_name, param.annotation))
        if param.default is not inspect.Parameter.empty and param.default is not None:
            if isinstance(param.default, (str, int, float, bool)):
                prop["default"] = param.default
        elif param.default is inspect.Parameter.empty:
            required.append(param_name)
        properties[param_name] = prop

    schema: Dict[str, Any] = {"type": "object", "properties": properties}
    if required:
        schema["required"] = required
    return schema


def _resolve_target(target: str) -> Callable[..., Any]:
    mod_name, attr_name = target.split(":", 1)
    module = importlib.import_module(mod_name.strip())
    fn = getattr(module, attr_name.strip())
    if not callable(fn):
        raise ToolError(f"Skill target '{target}' is not callable.")
    return fn


async def plugin_skill_tool_specs(caller: ToolCaller) -> List[ToolSpec]:
    """Discover `ai_skill` contributions from Active plug-ins for the caller's scope."""
    from src.db.session import async_session
    from src.modules.plugins import registry, service as plugin_service

    scope_key = plugin_service.resolve_scope_key(caller.organization_id)
    async with async_session() as db:
        states = await plugin_service.get_plugin_states(
            db,
            scope_key=scope_key,
            organization_id=caller.organization_id,
        )

    specs: List[ToolSpec] = []
    for st in states:
        if not st.active:
            continue
        manifest = registry.get_manifest(st.id)
        if not manifest:
            continue
        for contrib in manifest.contributions:
            if not isinstance(contrib, AISkillContribution) or not contrib.target:
                continue
            try:
                fn = _resolve_target(contrib.target)
                input_schema = schema_from_callable(fn)
            except Exception as exc:  # noqa: BLE001 - a broken skill must not hide other tools
                logger.warning(
                    "Could not inspect plug-in skill '%s.%s': %s",
                    manifest.id,
                    contrib.skill_name,
                    exc,
                )
                continue

            accepts_config = "config" in inspect.signature(fn).parameters

            def _make(
                plugin_id: str = manifest.id,
                target_str: str = contrib.target,
                wants_config: bool = accepts_config,
            ):
                async def handler(c: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
                    from src.db.session import async_session as _session
                    from src.modules.plugins import service as _ps

                    scope = _ps.resolve_scope_key(c.organization_id)
                    async with _session() as db:
                        active_ids = {
                            s.id
                            for s in await _ps.get_plugin_states(
                                db,
                                scope_key=scope,
                                organization_id=c.organization_id,
                            )
                            if s.active
                        }
                        if plugin_id not in active_ids:
                            raise ToolError(f"Plug-in '{plugin_id}' is no longer active.")
                        cfg = (
                            await _ps.get_decrypted_plugin_config(db, scope_key=scope, plugin_id=plugin_id)
                            if wants_config
                            else None
                        )

                    callable_fn = _resolve_target(target_str)
                    call_kwargs = {k: v for k, v in (args or {}).items() if k not in _INTERNAL_PARAMS}
                    if wants_config and cfg is not None:
                        call_kwargs["config"] = cfg
                    if "caller" in inspect.signature(callable_fn).parameters:
                        call_kwargs["caller"] = c  # who is asking, for skills that act within their organization

                    try:
                        if inspect.iscoroutinefunction(callable_fn):
                            result = await callable_fn(**call_kwargs)
                        else:
                            result = await asyncio.to_thread(callable_fn, **call_kwargs)
                    except ToolError:
                        raise
                    except Exception as exc:  # noqa: BLE001
                        raise ToolError(str(exc) or f"Plug-in skill '{target_str}' failed.") from exc

                    return result if isinstance(result, dict) else {"result": result}

                return handler

            specs.append(
                ToolSpec(
                    name=contrib.skill_name,
                    description=contrib.description,
                    input_schema=input_schema,
                    handler=_make(),
                    tier=_infer_tier(contrib.skill_name),
                    permission_code=contrib.permission_code,
                    feature=manifest.requires_feature,
                    untrusted_output=True,
                    source=f"plugin:{manifest.id}",
                    surfaces=frozenset({"agent"}),
                    core=False,
                )
            )
    return specs


register_tool_provider("plugin_skills", plugin_skill_tool_specs)
