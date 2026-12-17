"""Calls from outside Aicser are counted once per request and refused when the month's calls are used up."""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from src.core import api_metering


@pytest.mark.asyncio
async def test_a_request_is_counted_once_and_refused_when_used_up(monkeypatch):
    import src.modules.pricing.usage_tracker as U

    seen = []

    async def track(org):
        seen.append(org)
        return (len(seen) <= 1, "This month's calls are used up.")

    monkeypatch.setattr(U, "track_api_call", track, raising=False)
    first = SimpleNamespace(state=SimpleNamespace())
    await api_metering.count_call("org-1", first)
    await api_metering.count_call("org-1", first)  # the same request checked twice
    assert seen == ["org-1"]
    with pytest.raises(HTTPException) as exc:
        await api_metering.count_call("org-1", SimpleNamespace(state=SimpleNamespace()))
    assert exc.value.status_code == 429 and "used up" in exc.value.detail
    await api_metering.count_call(None, SimpleNamespace(state=SimpleNamespace()))  # no organization: nothing to count
    assert len(seen) == 2
