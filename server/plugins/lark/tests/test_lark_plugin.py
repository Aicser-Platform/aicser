"""Unit tests for the Lark / Feishu plug-in (no network: httpx.MockTransport)."""

from __future__ import annotations

import importlib
import json
import sys
from pathlib import Path

import httpx
import pytest

from src.modules.plugins.manifest import PluginManifest

PLUGIN_ROOT = Path(__file__).resolve().parents[1]
if str(PLUGIN_ROOT) not in sys.path:
    sys.path.insert(0, str(PLUGIN_ROOT))

CFG = {"app_id": "cli_x", "app_secret": "s", "region": "feishu"}


def _transport(calls: list, routes: dict) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.url.path.endswith("/tenant_access_token/internal"):
            return httpx.Response(200, json={"code": 0, "tenant_access_token": "t-123", "expire": 7200})
        for path, body in routes.items():
            if request.url.path == path:
                return httpx.Response(200, json={"code": 0, "data": body})
        return httpx.Response(404, json={"code": 99, "msg": "not found"})

    return httpx.MockTransport(handler)


def test_manifest_is_valid_and_light():
    sys.modules.pop("aicser_plugin_lark.skills", None)
    sys.modules.pop("aicser_plugin_lark.client", None)
    import aicser_plugin_lark

    manifest = PluginManifest.model_validate(aicser_plugin_lark.manifest)
    assert manifest.id == "lark"
    assert manifest.default_enabled is False
    kinds = [c.kind for c in manifest.contributions]
    assert kinds.count("mcp_server") == 1 and kinds.count("ai_skill") == 6
    assert "aicser_plugin_lark.skills" not in sys.modules


def test_skill_targets_resolve():
    import aicser_plugin_lark

    for c in aicser_plugin_lark.manifest["contributions"]:
        if c["kind"] != "ai_skill":
            continue
        mod, attr = c["target"].split(":")
        assert callable(getattr(importlib.import_module(mod), attr))


@pytest.mark.asyncio
async def test_send_message_uses_tenant_token_and_region_host():
    from aicser_plugin_lark.skills import lark_send_message

    calls: list = []
    result = await lark_send_message(
        "oc_1", "Weekly KPIs are ready", config=CFG,
        transport=_transport(calls, {"/open-apis/im/v1/messages": {"message_id": "om_1"}}),
    )
    assert result == {"status": "ok", "message_id": "om_1"}
    send = calls[-1]
    assert send.url.host == "open.feishu.cn"
    assert send.url.params["receive_id_type"] == "chat_id"
    assert send.headers["authorization"] == "Bearer t-123"
    assert json.loads(json.loads(send.content)["content"]) == {"text": "Weekly KPIs are ready"}


@pytest.mark.asyncio
async def test_search_docs_maps_results():
    from aicser_plugin_lark.skills import lark_search_docs

    calls: list = []
    result = await lark_search_docs(
        "Q3 plan", config=CFG,
        transport=_transport(calls, {"/open-apis/suite/docs-api/search/object": {
            "docs_entities": [{"title": "Q3 plan", "docs_token": "doc1", "docs_type": "docx"}], "has_more": False,
        }}),
    )
    assert result["results"][0] == {"title": "Q3 plan", "token": "doc1", "type": "docx", "owner_id": None}


@pytest.mark.asyncio
async def test_list_events_converts_iso_times():
    from aicser_plugin_lark.skills import lark_list_events

    calls: list = []
    await lark_list_events(
        "cal_1", "2026-01-01T00:00:00Z", 1767312000, config=CFG,
        transport=_transport(calls, {"/open-apis/calendar/v4/calendars/cal_1/events": {"items": []}}),
    )
    assert calls[-1].url.params["start_time"] == "1767225600"
    assert calls[-1].url.params["end_time"] == "1767312000"


@pytest.mark.asyncio
async def test_api_error_surfaces_message():
    from aicser_plugin_lark.client import LarkError
    from aicser_plugin_lark.skills import lark_create_doc

    with pytest.raises(LarkError):
        await lark_create_doc("Plan", config=CFG, transport=_transport([], {}))


def test_rejects_missing_credentials_and_unknown_region(monkeypatch):
    from aicser_plugin_lark.client import LarkClient, LarkError

    monkeypatch.delenv("LARK_APP_ID", raising=False)
    monkeypatch.delenv("LARK_APP_SECRET", raising=False)
    with pytest.raises(LarkError):
        LarkClient.from_config({})
    with pytest.raises(LarkError):
        LarkClient("a", "b", region="evil.example.com")


@pytest.mark.asyncio
async def test_request_only_allows_open_api_paths():
    from aicser_plugin_lark.client import LarkClient, LarkError

    client = LarkClient("a", "b", transport=_transport([], {}))
    with pytest.raises(LarkError):
        await client.request("GET", "https://evil.example.com/x")
