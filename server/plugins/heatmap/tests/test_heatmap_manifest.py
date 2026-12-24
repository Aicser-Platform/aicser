"""Unit tests for the Heatmap visual plug-in package (Issue 23)."""

from __future__ import annotations

import sys
from pathlib import Path

from src.modules.plugins.manifest import PluginManifest

HEATMAP_PLUGIN_ROOT = Path(__file__).resolve().parents[1]
if str(HEATMAP_PLUGIN_ROOT) not in sys.path:
    sys.path.insert(0, str(HEATMAP_PLUGIN_ROOT))


def test_heatmap_manifest_and_bundle_exist():
    import aicser_plugin_heatmap

    manifest = PluginManifest.model_validate(aicser_plugin_heatmap.manifest)
    assert manifest.id == "heatmap"
    assert manifest.default_enabled is True
    assert manifest.assets_dir == "static"
    assert len(manifest.contributions) == 1
    assert manifest.contributions[0].kind == "visual"
    assert manifest.contributions[0].chart_type == "heatmap"

    bundle_path = (
        HEATMAP_PLUGIN_ROOT
        / "aicser_plugin_heatmap"
        / manifest.assets_dir
        / manifest.contributions[0].bundle
    )
    assert bundle_path.is_file()
    content = bundle_path.read_text(encoding="utf-8")
    assert "mount(" in content
    assert "export default" in content
