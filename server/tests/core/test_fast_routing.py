"""Fast routing resolves every route to the same endpoint as FastAPI's own matching, for every method it serves."""
import re

import pytest
from starlette.routing import Match


def _resolve(app, path, method):
    from fastapi import routing as R

    scope = {"type": "http", "path": path, "root_path": "", "method": method, "headers": [], "query_string": b""}
    routes = app.router.routes
    for route in routes:
        match, child = route.matches(scope)
        if match == Match.NONE:
            continue
        if isinstance(route, R._IncludedRouter):
            m, child, inner, ctx = route._match(scope)
            while isinstance(inner, R._IncludedRouter):
                m, child, inner, ctx = inner._match(scope)
            return m, getattr(inner, "endpoint", None) or child.get("endpoint")
        return match, child.get("endpoint") or getattr(route, "endpoint", None)
    return Match.NONE, None


def test_every_route_resolves_the_same():
    from src.core import fast_routing
    from src.core.route_catalog import api_routes
    from src.main import app

    inner = app
    while hasattr(inner, "other_asgi_app"):
        inner = inner.other_asgi_app
    samples = []
    for r in api_routes(inner):
        path = re.sub(r"\{[^}]+\}", "x1", r.path)
        for method in sorted(r.methods or {"GET"}):
            samples.append((path, method))
    samples += [("/api/nope/really", "GET"), ("/health", "GET"), ("/status", "GET")]
    assert len(samples) > 500

    fast_routing.uninstall()
    before = [_resolve(inner, p, m) for p, m in samples]
    assert fast_routing.install()
    after = [_resolve(inner, p, m) for p, m in samples]
    diffs = [(s, b, a) for s, b, a in zip(samples, before, after) if b != a]
    assert not diffs, diffs[:5]
