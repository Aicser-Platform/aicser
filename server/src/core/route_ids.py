"""Stable operation ids for every API route: ``<area>.<function>``.

The id names a route the same way in the OpenAPI document, the tool catalog, MCP and the CLI,
so a tool keeps its name when a path prefix changes. ``area`` is the module that owns the route
(``charts``, ``ai.decisions``); router file names (``router``, ``tool_router``…) are dropped.

One handler can serve several routes (PUT and PATCH, or an old and a new path). The first route
included keeps the plain id; the others get the method, then the path, appended. Inclusion order
is fixed at import time, so the ids are stable from one start to the next.
"""

from __future__ import annotations

import re
from typing import Dict, Tuple

from fastapi.routing import APIRoute

_ROUTER_FILE = re.compile(r"(router|routers|routes|api|endpoints|[a-z0-9_]+_router|[a-z0-9_]+_routes)")
_PREFIXES = (("src", "modules"), ("ee", "modules"), ("src", "enterprise", "modules"))

# id -> the route that holds it, as (methods, path)
_TAKEN: Dict[str, Tuple[Tuple[str, ...], str]] = {}


def route_area(module: str) -> str:
    parts = [p for p in (module or "").split(".") if p]
    for prefix in sorted(_PREFIXES, key=len, reverse=True):
        if tuple(parts[: len(prefix)]) == prefix:
            parts = parts[len(prefix):]
            break
    else:
        if parts and parts[0] in ("src", "ee", "app"):
            parts = parts[1:]
    kept = [p for p in parts if not _ROUTER_FILE.fullmatch(p)]
    return ".".join(kept or parts[:1] or ["app"])


def _slug(path: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", path.lower()).strip("_") or "root"


def base_operation_id(route: APIRoute) -> str:
    return f"{route_area(getattr(route.endpoint, '__module__', ''))}.{route.name}"


def operation_id_for(route: APIRoute) -> str:
    """FastAPI ``generate_unique_id_function``: unique and stable across starts."""
    key = (tuple(sorted(route.methods or ())), route.path_format)
    base = base_operation_id(route)
    for candidate in (
        base,
        f"{base}_{'_'.join(m.lower() for m in key[0])}",
        f"{base}__{_slug(route.path_format)}_{'_'.join(m.lower() for m in key[0])}",
    ):
        holder = _TAKEN.get(candidate)
        if holder is None or holder == key:
            _TAKEN[candidate] = key
            return candidate
    # Same handler, same methods, same path, included twice: keep FastAPI's guarantee.
    n = 2
    while f"{base}_{n}" in _TAKEN and _TAKEN[f"{base}_{n}"] != key:
        n += 1
    _TAKEN[f"{base}_{n}"] = key
    return f"{base}_{n}"
