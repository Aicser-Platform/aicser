"""Calls from outside Aicser (scripts, apps and agents with an API key, or through MCP) count against the plan's
monthly calls. One place decides; the Enterprise edition's usage tracker counts, the Community edition counts nothing."""

from __future__ import annotations

from typing import Any, Optional

from fastapi import HTTPException


async def count_call(organization_id: Optional[str], request: Any = None) -> None:
    """Count one call; refuse it (429) when the month's calls are used up. A request is counted once however many
    times its route checks who is calling."""
    if not organization_id:
        return
    state = getattr(request, "state", None)
    if state is not None:
        if getattr(state, "api_call_counted", False):
            return
        state.api_call_counted = True
    try:
        from src.modules.pricing import usage_tracker
    except Exception:  # noqa: BLE001
        return
    track = getattr(usage_tracker, "track_api_call", None)
    if track is None:
        return
    allowed, why = await track(str(organization_id))
    if not allowed:
        raise HTTPException(status_code=429, detail=why)
