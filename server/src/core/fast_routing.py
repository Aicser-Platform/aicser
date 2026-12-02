"""Faster route matching for FastAPI 0.140's nested routers.

FastAPI 0.140 keeps every included router as a branch and finds a request's route by trying each route in turn,
and each branch matches twice (once to answer "is it mine?", once to dispatch). With Aicser's ~3,000 routes that
cost about 5 ms of CPU on every request before any work was done.

A route can only match a URL that starts with the fixed part of its path (everything before its first ``{``), and an
included router only URLs that start with its prefix. Those that can't are skipped; everything else is FastAPI's own
matching, unchanged. Installed only for the FastAPI version it was written against (anything else: FastAPI as is);
tests/core/test_fast_routing.py checks that every route still resolves to the same endpoint.
"""

from __future__ import annotations

import logging
from typing import Any, Dict

logger = logging.getLogger(__name__)

SUPPORTED = ("0.140.13",)
_installed = False
_originals: Dict[str, Any] = {}


def uninstall() -> None:
    """FastAPI's own matching again (tests compare both)."""
    global _installed
    if not _installed:
        return
    from fastapi import routing as R

    R._IncludedRouter.matches = _originals["matches"]
    R._IncludedRouter._match = _originals["_match"]
    _installed = False


def _literal(path: str) -> str:
    i = path.find("{")
    return path if i < 0 else path[:i]


def install() -> bool:
    global _installed
    if _installed:
        return True
    import fastapi
    from fastapi import routing as R

    if fastapi.__version__ not in SUPPORTED:
        logger.info("Fast routing not installed: written for FastAPI %s, found %s", SUPPORTED, fastapi.__version__)
        return False
    from starlette.routing import Match, get_route_path

    def prefix_of(candidate: Any) -> str:
        hit = getattr(candidate, "_aicser_literal", None)  # kept on the object: rebuilt candidates start fresh
        if hit is not None:
            return hit
        if isinstance(candidate, R._IncludedRouter):
            lit = _literal(candidate.include_context.prefix or "")
        elif isinstance(candidate, R._EffectiveRouteContext):
            if isinstance(candidate.original_route, R.APIRoute):
                lit = _literal(candidate.path or "")
            elif candidate.starlette_route is not None and isinstance(getattr(candidate.starlette_route, "path", None), str) \
                    and not isinstance(candidate.original_route, R._FrontendRouteGroup):
                lit = _literal(candidate.starlette_route.path)
            else:
                lit = ""
        else:
            lit = ""
        try:
            candidate._aicser_literal = lit
        except AttributeError:
            pass
        return lit

    original_matches = R._IncludedRouter.matches
    _originals["matches"], _originals["_match"] = R._IncludedRouter.matches, R._IncludedRouter._match

    def matches(self: Any, scope: Any):
        if scope.get("type") in ("http", "websocket"):
            lit = prefix_of(self)
            if lit and not get_route_path(scope).startswith(lit):
                return Match.NONE, {}
        return original_matches(self, scope)

    def _match(self: Any, scope: Any):
        # FastAPI 0.140.13's _IncludedRouter._match, with candidates that can't match skipped.
        route_path = get_route_path(scope) if scope.get("type") in ("http", "websocket") else None
        partial = None
        for candidate in self.effective_candidates():
            if route_path is not None:
                lit = prefix_of(candidate)
                if lit and not route_path.startswith(lit):
                    continue
            if isinstance(candidate, R._IncludedRouter):
                match, child_scope = candidate.matches(scope)
                route = candidate
                route_context = None
            elif isinstance(candidate.original_route, R.APIRoute):
                route_context = candidate
                fastapi_scope = R._get_fastapi_scope(scope)
                previous_context = fastapi_scope.get(R._FASTAPI_EFFECTIVE_ROUTE_CONTEXT_KEY, R._SCOPE_MISSING)
                fastapi_scope[R._FASTAPI_EFFECTIVE_ROUTE_CONTEXT_KEY] = route_context
                try:
                    match, child_scope = candidate.original_route.matches(scope)
                finally:
                    R._restore_fastapi_scope_key(scope, R._FASTAPI_EFFECTIVE_ROUTE_CONTEXT_KEY, previous_context)
                route = candidate.original_route
            else:
                route_context = candidate
                match, child_scope = candidate.matches(scope)
                route = candidate.starlette_route or candidate.original_route
            if match == Match.FULL:
                return match, child_scope, route, route_context
            if match == Match.PARTIAL and partial is None:
                partial = (child_scope, route, route_context)
        if partial is not None:
            child_scope, route, route_context = partial
            return Match.PARTIAL, child_scope, route, route_context
        return Match.NONE, {}, None, None

    R._IncludedRouter.matches = matches
    R._IncludedRouter._match = _match
    _installed = True
    return True
