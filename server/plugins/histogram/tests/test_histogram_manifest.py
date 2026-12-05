"""Unit tests for the Histogram visual plug-in package (Issue 23)."""

from __future__ import annotations

import sys
from pathlib import Path

from src.modules.plugins.manifest import PluginManifest

HISTOGRAM_PLUGIN_ROOT = Path(__file__).resolve().parents[1]
if str(HISTOGRAM_PLUGIN_ROOT) not in sys.path:
    sys.path.insert(0, str(HISTOGRAM_PLUGIN_ROOT))


def test_histogram_manifest_and_bundle_exist():
    import aicser_plugin_histogram

    manifest = PluginManifest.model_validate(aicser_plugin_histogram.manifest)
    assert manifest.id == "histogram"
    assert manifest.default_enabled is True
    assert manifest.assets_dir == "static"
    assert len(manifest.contributions) == 1
    assert manifest.contributions[0].kind == "visual"
    assert manifest.contributions[0].chart_type == "histogram"

    bundle_path = (
        HISTOGRAM_PLUGIN_ROOT
        / "aicser_plugin_histogram"
        / manifest.assets_dir
        / manifest.contributions[0].bundle
    )
    assert bundle_path.is_file()
    content = bundle_path.read_text(encoding="utf-8")
    assert "mount(" in content
    assert "export default" in content
