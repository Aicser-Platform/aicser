"""Aicser Heatmap Visual Plug-in."""

manifest = {
    "id": "heatmap",
    "name": "Heatmap",
    "version": "1.0.0",
    "api_version": "1",
    "description": "Visualize matrix values across two dimensions with a color scale",
    "author": "Aicser Core Team",
    "homepage": "https://aicser.com",
    "requires_feature": None,
    "default_enabled": True,
    "assets_dir": "static",
    "contributions": [
        {
            "kind": "visual",
            "chart_type": "heatmap",
            "label": "Heatmap",
            "bundle": "index.js",
            "icon": "HeatMapOutlined",
        }
    ],
}
