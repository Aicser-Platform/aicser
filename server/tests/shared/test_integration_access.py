"""Integration read/write switches: cleaning, defaults and provider mapping."""

import pytest

from src.shared import integration_access as IA


def test_apps_is_a_read_connection():
    assert IA.CATALOG["apps"] == ("read",)
    assert IA.PROVIDER_KEY["meta"] == "apps"
    assert IA.PROVIDER_KEY["facebook"] == "apps"
    assert IA.PROVIDER_KEY["instagram"] == "apps"


def test_clean_keeps_only_what_is_turned_off():
    assert IA.clean({"slack": {"read": False, "write": True}, "email": {"read": False, "write": False}, "nope": {"read": False}}) == {
        "slack": {"read": False}, "email": {"write": False}}


@pytest.mark.asyncio
async def test_allowed_defaults_on_and_maps_providers(monkeypatch):
    async def settings(_org):
        return {"google": {"read": False}, "teams": {"write": False}}

    monkeypatch.setattr(IA, "settings_of", settings)
    assert not await IA.allowed("o", "gmail", "read") and not await IA.allowed("o", "google_drive", "read")
    assert await IA.allowed("o", "google_drive", "write")
    assert not await IA.allowed("o", "teams", "write") and await IA.allowed("o", "teams", "read")
    assert await IA.allowed("o", "webhook", "write")  # not governed here
    with pytest.raises(IA.IntegrationOff):
        await IA.require("o", "gmail", "read")
