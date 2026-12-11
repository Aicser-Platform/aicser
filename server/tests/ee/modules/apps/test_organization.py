"""Someone in two organizations sees the apps of the one they switched to (the X-Organization-Id the client sends
on every request), not always their first one's."""

from types import SimpleNamespace

import pytest

from src.modules.apps import router as R

FIRST, SECOND, OTHER = "0b94030e-5d22-427c-a109-89ace1073ee1", "af627df3-f2c3-44f6-b9f2-0b40e9e5c2de", "11111111-2222-3333-4444-555555555555"
MEMBER_OF = {FIRST, SECOND}


@pytest.fixture
def membership(monkeypatch):
    async def resolve(caller, db, requested=None):
        if caller.organization_id:
            return caller
        caller.organization_id = (requested if requested in MEMBER_OF else None) if requested else FIRST
        return caller

    async def allowed(*args, **kwargs):
        return None

    monkeypatch.setattr(R, "resolve_organization", resolve)
    monkeypatch.setattr(R, "require_permission", allowed)


async def _call(header=None):
    await R.asked_organization(SimpleNamespace(headers={"x-organization-id": header} if header else {}))
    return await R._caller({"id": "fb3954a3-f8d4-4d47-8b51-f603fdc12c9e"}, "data:view")


@pytest.mark.asyncio
async def test_the_switched_to_organization_is_the_one_whose_apps_are_listed(membership):
    assert (await _call(SECOND)).organization_id == SECOND
    assert (await _call()).organization_id == FIRST


@pytest.mark.asyncio
async def test_an_organization_they_are_not_in_falls_back_to_their_own(membership):
    assert (await _call(OTHER)).organization_id == FIRST
