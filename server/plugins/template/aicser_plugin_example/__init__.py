"""Aicser Example Visual Plug-in."""

manifest = {
    "id": "example",
    "name": "Example Visual",
    "version": "1.0.0",
    "api_version": "1",
    "description": "Starter visual plug-in template",
    "author": "Aicser",
    "requires_feature": None,
    "default_enabled": True,
    "assets_dir": "static",
    "contributions": [
        {
            "kind": "visual",
            "chart_type": "example",
            "label": "Example Visual",
            "bundle": "index.js",
            "icon": "BarChartOutlined",
        }
    ],
}
