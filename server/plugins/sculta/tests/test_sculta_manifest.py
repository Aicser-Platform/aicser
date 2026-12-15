"""Unit tests for the Sculta 3D Design plug-in."""

from __future__ import annotations

import importlib
import sys
from pathlib import Path

import pytest

from src.modules.plugins.manifest import PluginManifest

PLUGIN_ROOT = Path(__file__).resolve().parents[1]
if str(PLUGIN_ROOT) not in sys.path:
    sys.path.insert(0, str(PLUGIN_ROOT))


def test_manifest_is_valid_and_light():
    sys.modules.pop("aicser_plugin_sculta.skills", None)
    import aicser_plugin_sculta

    manifest = PluginManifest.model_validate(aicser_plugin_sculta.manifest)
    assert manifest.id == "sculta"
    assert manifest.default_enabled is False
    skill_names = {c.skill_name for c in manifest.contributions if c.kind == "ai_skill"}
    assert skill_names == {"sculta_design_brief", "sculta_build_model", "sculta_render_preview"}
    mcp_names = {c.server_name for c in manifest.contributions if c.kind == "mcp_server"}
    assert mcp_names == {"sculta"}
    assert "aicser_plugin_sculta.skills" not in sys.modules


def test_skill_targets_resolve():
    import aicser_plugin_sculta

    for c in aicser_plugin_sculta.manifest["contributions"]:
        if c["kind"] != "ai_skill":
            continue
        mod, attr = c["target"].split(":")
        assert callable(getattr(importlib.import_module(mod), attr))


def test_design_brief_generates_parametric_pipe():
    from aicser_plugin_sculta.skills import sculta_design_brief

    res = sculta_design_brief("Minimalist matcha tin box", category="packaging", width_mm=90, depth_mm=90, height_mm=120)
    assert res["status"] == "ok"
    assert "box(90, 90, 120)" in res["sculta_pipe"]
    assert "| shell(" in res["sculta_pipe"]
    assert "glb" in res["recommended_exports"]


def test_design_brief_rejects_unknown_category():
    from aicser_plugin_sculta.skills import ScultaError, sculta_design_brief

    with pytest.raises(ScultaError):
        sculta_design_brief("test", category="spaceship")


@pytest.mark.asyncio
async def test_build_and_render_return_unavailable_without_binary(monkeypatch):
    from aicser_plugin_sculta.skills import sculta_build_model, sculta_render_preview

    monkeypatch.delenv("AICSER_SCULTA_BIN", raising=False)
    monkeypatch.setattr("shutil.which", lambda _name: None)

    b = await sculta_build_model("box(10, 10, 10)", export_format="glb")
    assert b["status"] == "unavailable"

    r = await sculta_render_preview("box(10, 10, 10)", mode="svg")
    assert r["status"] == "unavailable"
