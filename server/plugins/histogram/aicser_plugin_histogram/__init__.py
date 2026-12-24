"""Aicser Histogram Visual Plug-in."""

manifest = {
    "id": "histogram",
    "name": "Histogram",
    "version": "1.0.0",
    "api_version": "1",
    "description": "Display distribution of numeric values across frequency bins",
    "author": "Aicser Core Team",
    "homepage": "https://aicser.com",
    "requires_feature": None,
    "default_enabled": True,
    "assets_dir": "static",
    "contributions": [
        {
            "kind": "visual",
            "chart_type": "histogram",
            "label": "Histogram",
            "bundle": "index.js",
            "icon": "BarChartOutlined",
        }
    ],
}
