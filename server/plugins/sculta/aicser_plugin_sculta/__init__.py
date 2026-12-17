"""Aicser Sculta 3D Design Plug-in.

Contributes AI Skills and an MCP server declaration for headless 3D modeling, studio PNG renders, vector SVG
technical blueprints, and CAD exports (.glb, .obj, .stl, .3mf, .step) powered by Sculta (wrong-nebula/sculta).
The manifest imports nothing heavy: skills load lazily on first use. Off by default.
"""

manifest = {
    "id": "sculta",
    "name": "Sculta 3D Design",
    "version": "1.0.0",
    "api_version": "1",
    "description": (
        "Headless 3D modeling, studio PNG previews, SVG blueprints, and CAD exports (GLB/STL/STEP) "
        "for product prototyping, packaging, and architectural design"
    ),
    "author": "Aicser Core Team",
    "homepage": "https://github.com/wrong-nebula/sculta",
    "requires_feature": None,
    "default_enabled": False,
    "contributions": [
        {
            "kind": "ai_skill",
            "skill_name": "sculta_design_brief",
            "description": (
                "Turn a 3D product, packaging, enclosure, or architectural brief into a parametric Sculta-Pipe "
                "modeling script, dimension table, and manufacturing checklist. Works offline."
            ),
            "permission_code": "ai:use",
            "target": "aicser_plugin_sculta.skills:sculta_design_brief",
        },
        {
            "kind": "ai_skill",
            "skill_name": "sculta_build_model",
            "description": (
                "Execute a declarative Sculta-Pipe 3D script (e.g. box | bevel | shell) and export a manifold "
                "3D file (.glb, .obj, .stl, .3mf, or .step). Requires the sculta CLI."
            ),
            "permission_code": "ai:use",
            "target": "aicser_plugin_sculta.skills:sculta_build_model",
        },
        {
            "kind": "ai_skill",
            "skill_name": "sculta_render_preview",
            "description": (
                "Render a zero-GPU studio PNG preview or vector SVG technical blueprint from a Sculta-Pipe "
                "3D script. Requires the sculta CLI."
            ),
            "permission_code": "ai:use",
            "target": "aicser_plugin_sculta.skills:sculta_render_preview",
        },
        {
            "kind": "mcp_server",
            "server_name": "sculta",
            "description": (
                "Sculta headless 3D modeling MCP server (wrong-nebula/sculta). Run it next to Aicser and add "
                "its URL in Settings › Plug-ins to expose interactive 3D modeling tools directly to agents."
            ),
            "default_url": None,
        },
    ],
}
