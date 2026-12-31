"""Which API routes agents, MCP clients and the CLI may call, and how.

Every route is decided in its module's ``tool_policy.py``::

    from src.core.route_catalog import tool, hidden
    from src.core.tool_registry import ToolTier

    ROUTES = {
        "pipeline.list_pipelines": tool(ToolTier.READ, "Pipelines in the current project."),
        "pipeline.delete_pipeline": hidden("Deleting is done by a person in Pipelines."),
    }

A route nobody has decided on is not callable. ``tests/core/test_route_policy.py`` keeps a
shrinking list of routes still undecided and fails for any new route that is neither decided
nor on that list, so coverage only grows on purpose.

An exposed route is called through the app itself, as the person (route_invoker.py): the
route's own permission, tenancy and row-level checks apply exactly as they do in the UI. The
policy's ``tier`` decides approval (tool_registry.approval_for); ``permission`` and ``sku``
filter which tools a person is offered at all.
"""

from __future__ import annotations

import importlib
import logging
import pkgutil
import re
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

from fastapi.routing import APIRoute

from src.core.tool_registry import ToolTier

logger = logging.getLogger(__name__)

TOOL_NAME_MAX = 64
# Always the caller's own organization: filled in by the invoker, never by the model (it invented one).
ORG_PARAM = "organization_id"
_TOOL_NAME_OK = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


@dataclass(frozen=True)
class RoutePolicy:
    expose: bool
    tier: Optional[ToolTier] = None
    description: str = ""
    # Short name the model and the CLI see; defaults to the operation id with dots as "__".
    name: Optional[str] = None
    permission: Optional[str] = None
    sku: str = "kernel"
    feature: Optional[str] = None
    surfaces: frozenset = field(default_factory=lambda: frozenset({"agent", "mcp", "cli"}))
    # Offered to the model up front (True) or found on demand with find_tools (default).
    core: bool = False
    # Why a route is hidden (shown in the admin console and in review).
    reason: str = ""
    # Its answer carries text someone outside wrote (email, web pages): after reading it, an outside
    # effect needs a fresh approval, so planted text can't send data out on its own (approval_for).
    untrusted_output: bool = False
    # Its arguments make this call one the person decides each time (ToolSpec.ask_when).
    ask_when: Optional[Callable[[Dict[str, Any]], bool]] = None


def tool(
    tier: ToolTier,
    description: str,
    *,
    name: Optional[str] = None,
    permission: Optional[str] = None,
    sku: str = "kernel",
    feature: Optional[str] = None,
    surfaces: Iterable[str] = ("agent", "mcp", "cli"),
    core: bool = False,
    untrusted_output: bool = False,
    ask_when: Optional[Callable[[Dict[str, Any]], bool]] = None,
) -> RoutePolicy:
    if not description or not description.strip():
        raise ValueError("An exposed route needs a description the model can act on")
    return RoutePolicy(
        expose=True, tier=ToolTier(tier), description=description.strip(), name=name,
        permission=permission, sku=sku, feature=feature, surfaces=frozenset(surfaces), core=core,
        untrusted_output=untrusted_output, ask_when=ask_when,
    )


def hidden(reason: str) -> RoutePolicy:
    if not reason or not reason.strip():
        raise ValueError("Say why the route is hidden")
    return RoutePolicy(expose=False, reason=reason.strip())


def default_tool_name(operation_id: str) -> str:
    return operation_id.replace(".", "__")[:TOOL_NAME_MAX]


# ── Policy discovery ─────────────────────────────────────────────────────────

def _policy_modules() -> List[str]:
    import src.modules as modules_pkg

    names: List[str] = ["src.core.tool_policy"]  # Kernel routes (health, jobs, the app root)
    for info in pkgutil.iter_modules(modules_pkg.__path__):
        if info.ispkg:
            names.append(f"src.modules.{info.name}.tool_policy")
            # EE files next to a CE module with its own code (data, authentication, …).
            names.append(f"src.enterprise.modules.{info.name}.tool_policy")
    # Enterprise-only modules with no Community stub (mcp_server, …), when Enterprise is present.
    # The src.enterprise alias normally comes with src.main; install it here too (idempotent), so
    # discovery never depends on what was imported first.
    try:
        from src.core.ee_import_alias import install as _install_ee_alias

        _install_ee_alias()
    except Exception:
        pass
    try:
        enterprise_modules = importlib.import_module("src.enterprise.modules")
        for info in pkgutil.iter_modules(enterprise_modules.__path__):
            if info.ispkg:
                names.append(f"src.enterprise.modules.{info.name}.tool_policy")
    except ImportError:
        pass
    return list(dict.fromkeys(names))


def load_route_policies() -> Dict[str, RoutePolicy]:
    """Every module's ROUTES, merged. Two modules deciding one route differently is an error."""
    merged: Dict[str, RoutePolicy] = {}
    seen_files = set()
    for name in _policy_modules():
        try:
            mod = importlib.import_module(name)
        except ImportError:
            continue
        except Exception as exc:  # a broken policy file must not take every other module down
            logger.warning("Route policy %s failed to load: %s", name, exc)
            continue
        if getattr(mod, "__file__", None) in seen_files:
            continue  # the same file under its src.enterprise alias
        seen_files.add(getattr(mod, "__file__", None))
        for op_id, policy in (getattr(mod, "ROUTES", None) or {}).items():
            if not isinstance(policy, RoutePolicy):
                raise TypeError(f"{name}: {op_id} must be tool(...) or hidden(...)")
            if op_id in merged and merged[op_id] != policy:
                raise ValueError(f"Route {op_id} is decided differently in two policy files")
            merged[op_id] = policy
    return merged


# ── Catalog ──────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class RouteTool:
    operation_id: str
    name: str
    method: str
    path: str
    policy: RoutePolicy
    input_schema: Dict[str, Any]
    path_params: Tuple[str, ...]
    query_params: Tuple[str, ...]
    # Body fields lifted to the top level of the input, or None when the body is nested under "body".
    body_fields: Optional[Tuple[str, ...]]
    has_body: bool
    # What offering the tool requires: the policy's own value, else what the route enforces.
    permission: Optional[str] = None
    feature: Optional[str] = None
    # The route requires organization_id: left out of input_schema, the invoker sends the caller's.
    needs_org: bool = False


def fastapi_app(app):
    """The FastAPI app inside ASGI wrappers (socket.io wraps it in src.main)."""
    seen = 0
    while not hasattr(app, "routes") and seen < 5:
        inner = getattr(app, "other_asgi_app", None) or getattr(app, "app", None)
        if inner is None:
            break
        app, seen = inner, seen + 1
    return app


def api_routes(app) -> List[Any]:
    """Every API route as served, with its full path and id.

    FastAPI 0.140+ keeps included routers by reference (``_IncludedRouter``), so ``app.routes``
    holds only the top level; ``iter_route_contexts`` yields each route as the app serves it.
    """
    from fastapi.routing import iter_route_contexts

    return [ctx for ctx in iter_route_contexts(fastapi_app(app).routes) if isinstance(ctx.original_route, APIRoute)]


def _resolve_refs(node: Any, components: Dict[str, Any], depth: int = 0, stack: Tuple[str, ...] = ()) -> Any:
    """Inline ``$ref``s so each tool's schema stands alone. Cycles and deep nesting end as a plain object."""
    if isinstance(node, list):
        return [_resolve_refs(v, components, depth, stack) for v in node]
    if not isinstance(node, dict):
        return node
    ref = node.get("$ref")
    if isinstance(ref, str) and ref.startswith("#/components/schemas/"):
        key = ref.rsplit("/", 1)[-1]
        if key in stack or depth > 8:
            return {"type": "object"}
        target = dict(components.get(key) or {"type": "object"})
        target.pop("title", None)
        return _resolve_refs(target, components, depth + 1, stack + (key,))
    out: Dict[str, Any] = {}
    for key, value in node.items():
        if key == "title":
            continue  # schema metadata, not a field
        if key in ("properties", "patternProperties", "$defs", "definitions") and isinstance(value, dict):
            # Maps of field name -> schema: every name is data, including one called "title".
            out[key] = {name: _resolve_refs(sub, components, depth, stack) for name, sub in value.items()}
        else:
            out[key] = _resolve_refs(value, components, depth, stack)
    return out


def _permission_for(method: str, permissions: Dict[str, str]) -> Optional[str]:
    """Same mapping as the method-based RBAC guards (rbac.guard.permission_for_method)."""
    m = (method or "GET").upper()
    if m == "DELETE":
        return permissions.get("delete")
    if m == "POST":
        return permissions.get("create") or permissions.get("edit")
    if m in ("PUT", "PATCH"):
        return permissions.get("edit")
    return permissions.get("view")


def route_requirements(route: Any, method: str) -> Tuple[Optional[str], Optional[str]]:
    """(permission, plan feature) the route itself enforces through its dependencies: a
    method-based RBAC guard (``.permissions``) and ``require_plan_feature`` (``.plan_feature``)."""
    permission: Optional[str] = None
    feature: Optional[str] = None
    stack = list(getattr(getattr(route, "dependant", None), "dependencies", None) or [])
    seen = 0
    while stack and seen < 200:
        dep = stack.pop()
        seen += 1
        call = getattr(dep, "call", None)
        perms = getattr(call, "permissions", None)
        if permission is None and isinstance(perms, dict):
            permission = _permission_for(method, perms)
        plan = getattr(call, "plan_feature", None)
        if feature is None and isinstance(plan, str):
            feature = plan
        stack.extend(getattr(dep, "dependencies", None) or [])
    return permission, feature


def _operation(route: APIRoute) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    from fastapi.openapi.utils import get_openapi

    doc = get_openapi(title="tool", version="1", routes=[route])
    method = sorted(route.methods or {"GET"})[0].lower()
    op = ((doc.get("paths") or {}).get(route.path_format) or {}).get(method) or {}
    return op, (doc.get("components") or {}).get("schemas") or {}


def build_route_tool(route: APIRoute, policy: RoutePolicy) -> RouteTool:
    op, components = _operation(route)
    properties: Dict[str, Any] = {}
    required: List[str] = []
    path_params: List[str] = []
    query_params: List[str] = []
    for param in op.get("parameters") or []:
        where, pname = param.get("in"), param.get("name")
        if where not in ("path", "query") or not pname:
            continue  # headers and cookies are the invoker's business, never the model's
        schema = _resolve_refs(param.get("schema") or {"type": "string"}, components)
        if param.get("description"):
            schema = {**schema, "description": param["description"]}
        properties[pname] = schema
        (path_params if where == "path" else query_params).append(pname)
        if param.get("required") or where == "path":
            required.append(pname)

    body_fields: Optional[Tuple[str, ...]] = None
    has_body = False
    request_body = op.get("requestBody") or {}
    content = request_body.get("content") or {}
    if content:
        if "application/json" not in content:
            raise ValueError(f"{route.unique_id}: only JSON bodies can be tools (got {', '.join(content)})")
        has_body = True
        body_schema = _resolve_refs(content["application/json"].get("schema") or {"type": "object"}, components)
        body_props = body_schema.get("properties") if body_schema.get("type") == "object" else None
        if isinstance(body_props, dict) and body_props and not (set(body_props) & set(properties)):
            properties.update(body_props)
            required.extend(r for r in body_schema.get("required") or [] if r in body_props)
            body_fields = tuple(body_props)
        else:
            properties["body"] = body_schema
            if request_body.get("required"):
                required.append("body")

    name = policy.name or default_tool_name(route.unique_id)
    if not _TOOL_NAME_OK.match(name):
        raise ValueError(f"{route.unique_id}: tool name {name!r} must be letters, digits, _ or - (max 64)")
    needs_org = ORG_PARAM in required
    if needs_org:
        properties.pop(ORG_PARAM, None)
        required = [r for r in required if r != ORG_PARAM]
    schema: Dict[str, Any] = {"type": "object", "properties": properties}
    if required:
        schema["required"] = sorted(set(required))
    method = sorted(route.methods or {"GET"})[0]
    enforced_permission, enforced_feature = route_requirements(route, method)
    return RouteTool(
        operation_id=route.unique_id, name=name, method=method,
        path=route.path_format, policy=policy, input_schema=schema, path_params=tuple(path_params),
        query_params=tuple(query_params), body_fields=body_fields, has_body=has_body,
        permission=policy.permission or enforced_permission, feature=policy.feature or enforced_feature,
        needs_org=needs_org,
    )


def unknown_policy_ids(app, policies: Dict[str, RoutePolicy]) -> List[str]:
    """Policy entries for routes this app doesn't serve (another edition's, or a typo)."""
    served = {r.unique_id for r in api_routes(app)}
    return sorted(set(policies) - served)


def build_route_catalog(app, policies: Optional[Dict[str, RoutePolicy]] = None,
                        strict: bool = False) -> Dict[str, RouteTool]:
    """Exposed routes by operation id.

    A policy may name a route only one edition serves (Community and Enterprise mount different
    routers), so unknown ids are skipped with a warning; ``strict`` raises instead (tests use it to
    catch typos, see tests/core/test_route_policy.py).
    """
    policies = load_route_policies() if policies is None else policies
    routes = {r.unique_id: r for r in api_routes(app)}
    unknown = sorted(set(policies) - set(routes))
    if unknown:
        if strict:
            raise ValueError("Route policies name routes that don't exist: " + ", ".join(unknown[:10]))
        logger.info("Route policies for routes this edition doesn't serve: %s", ", ".join(unknown[:10]))
    catalog: Dict[str, RouteTool] = {}
    names: Dict[str, str] = {}
    for op_id, policy in policies.items():
        if not policy.expose or op_id not in routes:
            continue
        entry = build_route_tool(routes[op_id], policy)
        if entry.name in names:
            raise ValueError(f"Tool name {entry.name} is used by {names[entry.name]} and {op_id}")
        names[entry.name] = op_id
        catalog[op_id] = entry
    return catalog
