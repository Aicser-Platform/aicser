"""No route is unreachable: a path-parameter route registered first would answer for a fixed path after it
(``GET /charts/{id}`` used to swallow ``/charts/types``, which agents were offered as a tool)."""

import re

from starlette.routing import Match


def _shadowed(routes):
    seen, out = [], []
    for r in routes:
        path, methods = getattr(r, "path", None), getattr(r, "methods", None)
        if not path or not methods:
            continue
        if "{" not in path:
            probe = {"type": "http", "path": path, "method": next(iter(methods)), "root_path": "", "path_params": {}}
            for earlier in seen:
                if "{" in earlier.path and (earlier.methods & methods):
                    match, _ = earlier.matches(probe)
                    if match == Match.FULL:
                        out.append(f"{sorted(methods)} {path} is answered by {earlier.path}")
                        break
        seen.append(r)
    return out


def test_no_fixed_path_is_hidden_by_an_earlier_parameter_route():
    from src.core.router import api_router

    found = _shadowed(api_router.routes)
    assert not found, "\n".join(found)
