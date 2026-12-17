"""Tests for Cloud SaaS vs Self-Host EE boundaries (outbound MCP + plug-in registry)."""

from __future__ import annotations

import pytest

from src.modules.plugins.mcp.client import McpSSRFError, validate_mcp_url
from src.modules.plugins.registry import PluginRegistry


def test_mcp_url_requires_https_in_saas(monkeypatch):
    monkeypatch.setenv("AISER_DEPLOYMENT_MODE", "saas")
    monkeypatch.delenv("AISER_MCP_ALLOWED_HOSTS", raising=False)

    with pytest.raises(McpSSRFError, match="https://"):
        validate_mcp_url("http://mcp.example.com/rpc", allow_private=False)

    assert validate_mcp_url("https://mcp.example.com/rpc", allow_private=False) == "https://mcp.example.com/rpc"


def test_mcp_url_allows_http_and_private_in_self_host(monkeypatch):
    monkeypatch.setenv("AISER_DEPLOYMENT_MODE", "self_host")
    monkeypatch.delenv("AISER_MCP_ALLOWED_HOSTS", raising=False)

    assert validate_mcp_url("http://10.0.0.5:8080/mcp", allow_private=True) == "http://10.0.0.5:8080/mcp"


def test_mcp_url_respects_allowed_hosts(monkeypatch):
    monkeypatch.setenv("AISER_DEPLOYMENT_MODE", "saas")
    monkeypatch.setenv("AISER_MCP_ALLOWED_HOSTS", "mcp.stripe.com, .trusted.io")

    assert validate_mcp_url("https://mcp.stripe.com/v1", allow_private=False) == "https://mcp.stripe.com/v1"
    assert validate_mcp_url("https://api.trusted.io/mcp", allow_private=False) == "https://api.trusted.io/mcp"

    with pytest.raises(McpSSRFError, match="AISER_MCP_ALLOWED_HOSTS"):
        validate_mcp_url("https://evil.example.com/mcp", allow_private=False)


def test_plugin_registry_blocks_third_party_python_connectors_in_saas(monkeypatch):
    monkeypatch.setenv("AISER_DEPLOYMENT_MODE", "saas")
    monkeypatch.delenv("AISER_PLUGIN_ALLOWLIST", raising=False)
    monkeypatch.delenv("AISER_SAAS_ALLOW_THIRD_PARTY_PYTHON_PLUGINS", raising=False)

    reg = PluginRegistry()
    manifest = {
        "api_version": "1",
        "id": "vendor-custom-pack",
        "name": "Vendor Custom Pack",
        "version": "1.0.0",
        "contributions": [
            {
                "kind": "connector",
                "db_type": "vendor_db",
                "label": "Vendor DB",
                "target": "vendor_pkg.connector:VendorConnector",
            },
            {
                "kind": "ai_skill",
                "skill_name": "vendor_py_skill",
                "description": "Arbitrary Python skill.",
                "target": "vendor_pkg.skill:run",
            },
            {
                "kind": "ai_skill",
                "skill_name": "vendor_declarative_skill",
                "description": "Declarative skill without Python target.",
            },
        ],
    }

    registered = reg.register_manifest_dict(manifest, source="entry_point:vendor-custom-pack")
    assert registered is not None
    # Arbitrary Python connector & Python skill target blocked in SaaS; declarative skill allowed
    assert reg.get_connector("vendor_db") is None
    skill_names = [c.skill_name for c in registered.contributions if c.kind == "ai_skill"]
    assert skill_names == ["vendor_declarative_skill"]


def test_plugin_registry_allows_first_party_connectors_in_saas_and_honors_allowlist(monkeypatch):
    monkeypatch.setenv("AISER_DEPLOYMENT_MODE", "saas")
    monkeypatch.setenv("AISER_PLUGIN_ALLOWLIST", "aicser-warehouse")

    reg = PluginRegistry()
    allowed = {
        "api_version": "1",
        "id": "aicser-warehouse",
        "name": "Aicser Warehouse",
        "version": "1.0.0",
        "contributions": [
            {
                "kind": "connector",
                "db_type": "aicser_wh",
                "label": "Aicser WH",
                "target": "aicser_wh.connector:Connector",
            }
        ],
    }
    blocked = {
        "api_version": "1",
        "id": "other-plugin",
        "name": "Other",
        "version": "1.0.0",
        "contributions": [],
    }

    reg_allowed = reg.register_manifest_dict(allowed, source="entry_point:aicser-warehouse")
    assert reg_allowed is not None
    assert "aicser_wh" in reg._connectors
    assert reg.register_manifest_dict(blocked, source="entry_point:other-plugin") is None


@pytest.mark.asyncio
async def test_private_org_plugin_hidden_and_blocked_for_other_orgs(monkeypatch):
    from unittest.mock import AsyncMock

    from src.modules.plugins import service as plugin_service
    from src.modules.plugins.manifest import PluginManifest

    private_manifest = PluginManifest.model_validate(
        {
            "api_version": "1",
            "id": "aicser-bank-core",
            "name": "Bank Core Private",
            "version": "1.0.0",
            "allowed_org_ids": ["org-bank-a"],
            "contributions": [],
        }
    )
    public_manifest = PluginManifest.model_validate(
        {
            "api_version": "1",
            "id": "aicser-public-chart",
            "name": "Public Chart",
            "version": "1.0.0",
            "contributions": [],
        }
    )

    assert plugin_service.is_plugin_visible_to_org(private_manifest, "org-bank-a") is True
    assert plugin_service.is_plugin_visible_to_org(private_manifest, "org-other-b") is False
    assert plugin_service.is_plugin_visible_to_org(private_manifest, None) is False
    assert plugin_service.is_plugin_visible_to_org(public_manifest, "org-other-b") is True

    assert await plugin_service.is_plugin_entitled(private_manifest, "org-bank-a", None) is True
    assert await plugin_service.is_plugin_entitled(private_manifest, "org-other-b", None) is False

    monkeypatch.setattr(plugin_service.registry, "get_manifest", lambda pid: private_manifest if pid == "aicser-bank-core" else None)
    with pytest.raises(LookupError, match="not installed"):
        await plugin_service.set_plugin_enablement(
            db=AsyncMock(),
            scope_key="org-other-b",
            plugin_id="aicser-bank-core",
            enabled=True,
        )
