"""Unit tests for the Media Generation plug-in."""

from __future__ import annotations

import sys
from pathlib import Path

import httpx
import pytest

from src.modules.plugins.manifest import PluginManifest

PLUGIN_ROOT = Path(__file__).resolve().parents[1]
if str(PLUGIN_ROOT) not in sys.path:
    sys.path.insert(0, str(PLUGIN_ROOT))


def test_manifest_is_valid_and_light():
    sys.modules.pop("aicser_plugin_media_gen.skills", None)
    import aicser_plugin_media_gen

    manifest = PluginManifest.model_validate(aicser_plugin_media_gen.manifest)
    assert manifest.id == "media_gen"
    assert manifest.default_enabled is False
    assert {c.skill_name for c in manifest.contributions} == {"generate_image", "plan_short_video"}
    assert "aicser_plugin_media_gen.skills" not in sys.modules


def test_skill_targets_resolve():
    import importlib

    import aicser_plugin_media_gen

    for c in aicser_plugin_media_gen.manifest["contributions"]:
        mod, attr = c["target"].split(":")
        assert callable(getattr(importlib.import_module(mod), attr))


def test_storyboard_without_script_covers_runtime():
    from aicser_plugin_media_gen.skills import plan_short_video

    plan = plan_short_video("Launch our budgeting app", format="ad", duration_seconds=30)
    scenes = plan["scenes"]
    assert [s["beat"] for s in scenes][0] == "hook"
    assert scenes[0]["start"] == 0
    assert scenes[-1]["end"] == 30.0
    assert all(a["end"] <= b["start"] + 0.11 for a, b in zip(scenes, scenes[1:]))


def test_storyboard_from_script_one_scene_per_sentence():
    from aicser_plugin_media_gen.skills import plan_short_video

    script = "I tried every budgeting app. None stuck. This one did, in a week. Link below."
    plan = plan_short_video("", format="ugc", duration_seconds=15, script=script, aspect_ratio="9:16")
    assert len(plan["scenes"]) == 4
    assert plan["scenes"][0]["voice_over"].startswith("I tried")
    assert plan["scenes"][-1]["end"] == 15.0


def test_storyboard_rejects_unknown_format():
    from aicser_plugin_media_gen.skills import MediaGenError, plan_short_video

    with pytest.raises(MediaGenError):
        plan_short_video("x", format="opera")


@pytest.mark.asyncio
async def test_generate_image_unavailable_without_key(monkeypatch):
    from aicser_plugin_media_gen.skills import generate_image

    monkeypatch.delenv("AICSER_MEDIA_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    result = await generate_image("a poster")
    assert result["status"] == "unavailable"


@pytest.mark.asyncio
async def test_generate_image_calls_provider():
    from aicser_plugin_media_gen.skills import generate_image

    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["auth"] = request.headers.get("authorization")
        return httpx.Response(200, json={"data": [{"b64_json": "aGVsbG8="}]})

    result = await generate_image(
        "a bold poster",
        style="flat illustration",
        config={"api_key": "k", "base_url": "https://images.example.com/v1"},
        transport=httpx.MockTransport(handler),
    )
    assert result["status"] == "ok"
    assert result["images"][0]["b64_json"] == "aGVsbG8="
    assert seen["url"] == "https://images.example.com/v1/images/generations"
    assert seen["auth"] == "Bearer k"


@pytest.mark.asyncio
async def test_generate_image_rejects_unsafe_base_url():
    from aicser_plugin_media_gen.skills import MediaGenError, generate_image

    with pytest.raises(MediaGenError):
        await generate_image("x", config={"api_key": "k", "base_url": "http://169.254.169.254/latest"})
    with pytest.raises(MediaGenError):
        await generate_image("x", config={"api_key": "k", "base_url": "https://user:pw@host/v1"})
