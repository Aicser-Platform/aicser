"""Unit tests for B2C-native + B2B flexible CRM upgrades."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from src.modules.apps import commerce_spine, crm, experience, records as R
from src.modules.apps.policy import Actor
from src.modules.apps.spec import TEMPLATES, parse


def test_crm_schema_supports_b2c_contacts_and_direct_billing():
    s = parse(dict(TEMPLATES["crm"]))
    c_fields = {f.name for f in s.entity("contacts").fields}
    q_fields = {f.name for f in s.entity("quotes").fields}
    i_fields = {f.name for f in s.entity("invoices").fields}

    assert {"lifecycle_stage", "orders_count", "total_spent", "last_order_at", "marketing_opt_in"} <= c_fields
    assert "contact" in q_fields
    assert "contact" in i_fields

    # Experience layout exposes B2C lifecycle tabs and contact billing
    app = SimpleNamespace(id="crm-1", template="crm", spec=s.model_dump(), access={}, settings={})
    layout = experience.layout_for(app, Actor(user_id="u1", org_admin=True))
    assert layout is not None and layout["needs_upgrade"] == []
    assert "lifecycle_stage" in layout["entities"]["contacts"]["facts"]
    assert "contact" in layout["entities"]["invoices"]["facts"]


def test_lifecycle_stage_progression():
    assert crm.lifecycle_stage_for(0, 0) == "Lead"
    assert crm.lifecycle_stage_for(1, 25) == "First-time"
    assert crm.lifecycle_stage_for(2, 60) == "Repeat"
    assert crm.lifecycle_stage_for(3, 550) == "VIP"
    assert crm.lifecycle_stage_for(10, 120) == "VIP"


@pytest.mark.asyncio
async def test_contact_timeline_aggregates_and_sorts_newest_first():
    s = parse(dict(TEMPLATES["crm"]))
    app = SimpleNamespace(id="crm-1", template="crm", spec=s.model_dump(), access={})
    contact = {"id": "c1", "full_name": "Dara Sok"}

    async def fake_list(_app, entity, **_kw):
        if entity == "activities":
            return {"records": [{"id": "a1", "subject": "Called customer", "kind": "Call", "created_at": "2026-12-12T10:00:00Z"}]}
        if entity == "invoices":
            return {"records": [{"id": "i1", "number": "INV-1001", "status": "Paid", "total": 45.0, "created_at": "2026-12-13T09:00:00Z"}]}
        return {"records": []}

    with patch.object(R, "get_record", AsyncMock(return_value=contact)), \
         patch.object(R, "list_records", side_effect=fake_list):
        out = await crm.contact_timeline(app, "c1", Actor(user_id="u1", org_admin=True))

    assert out["contact"]["id"] == "c1"
    assert [e["kind"] for e in out["timeline"]] == ["invoice", "activity"]
    assert out["timeline"][0]["title"] == "INV-1001"


@pytest.mark.asyncio
async def test_commerce_spine_updates_crm_contact_ltv_and_lifecycle():
    s = parse(dict(TEMPLATES["crm"]))
    crm_app = SimpleNamespace(id="crm-1", template="crm", spec=s.model_dump(), access={})
    contact = {"id": "c1", "full_name": "Dara Sok", "orders_count": 1, "total_spent": 40.0}
    write_mock = AsyncMock(return_value=contact)

    with patch.object(R, "write_record", write_mock):
        await commerce_spine._update_crm_contact_ltv(
            crm_app, contact, amount_delta=80.0, order_delta=1, day="2026-12-13", user_id="u1"
        )

    write_mock.assert_awaited_once()
    patch_data = write_mock.call_args[0][2]
    assert patch_data["orders_count"] == 2
    assert patch_data["total_spent"] == 120.0
    assert patch_data["lifecycle_stage"] == "Repeat"
    assert patch_data["last_order_at"] == "2026-12-13"


def test_contact_timeline_route_in_tool_policy():
    from src.modules.apps.tool_policy import ROUTES

    assert "apps.contact_timeline" in ROUTES
