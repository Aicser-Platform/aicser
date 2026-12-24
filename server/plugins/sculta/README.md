# Aicser Sculta 3D Design Plug-in

Adds lightweight, zero-GPU 3D modeling, studio PNG rendering, vector SVG technical blueprints, and CAD exports (`.glb`, `.obj`, `.stl`, `.3mf`, `.step`) to Aicser AI Agents using [Sculta](https://github.com/wrong-nebula/sculta).

## What It Contributes

- **`sculta_design_brief`** *(works offline)* — Turns a product, packaging, enclosure, or architectural brief into a parametric Sculta-Pipe starter script, dimension spec, and print/manufacturing checklist.
- **`sculta_build_model`** — Runs a Sculta-Pipe script (`box | bevel | shell | cut`) via the `sculta` CLI (or `npx sculta-3d`) to export `.glb`, `.obj`, `.stl`, `.3mf`, or `.step`.
- **`sculta_render_preview`** — Renders a studio PNG preview or vector SVG technical blueprint (`sculta draw`) without requiring a GPU or headless Blender.
- **`sculta` MCP Server** — Connects a running Sculta MCP server in **Settings › Plug-ins** to expose native Sculta modeling tools to Aicser Agents.

## Setup

1. Install this plug-in into your Aicser server environment (`pip install -e server/plugins/sculta`).
2. Enable **Sculta 3D Design** in **Settings › Plug-ins**.
3. Optional: install the `sculta` binary on the worker/device (or configure `AICSER_SCULTA_BIN` / connect the Sculta MCP server URL). Without the binary installed, `sculta_design_brief` still works offline and execution skills return a clean `unavailable` status with setup guidance.
