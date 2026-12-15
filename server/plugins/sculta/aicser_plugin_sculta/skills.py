"""Sculta 3D design skills: offline parametric brief generator + safe CLI model export & rendering."""

from __future__ import annotations

import asyncio
import base64
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional

ALLOWED_EXPORT_FORMATS = {"glb", "obj", "stl", "3mf", "step"}
ALLOWED_RENDER_MODES = {"png", "svg"}
ALLOWED_CATEGORIES = {"product", "packaging", "enclosure", "architecture", "furniture"}
MAX_SCRIPT_CHARS = 16000
CLI_TIMEOUT_S = 30.0


class ScultaError(RuntimeError):
    """Input or runtime error surfaced cleanly to the agent."""


def _resolve_binary(config: Optional[Dict[str, Any]] = None) -> Optional[str]:
    configured = (config or {}).get("binary_path") or os.getenv("AICSER_SCULTA_BIN")
    if configured:
        found = shutil.which(str(configured))
        if found:
            return found
        if Path(str(configured)).is_file():
            return str(configured)
    return shutil.which("sculta")


def sculta_design_brief(
    brief: str,
    *,
    category: str = "product",
    width_mm: float = 80.0,
    depth_mm: float = 80.0,
    height_mm: float = 40.0,
    wall_mm: float = 2.5,
    bevel_mm: float = 2.0,
) -> Dict[str, Any]:
    """Generate a parametric Sculta-Pipe starter script and engineering checklist from a design brief (offline)."""
    clean_brief = (brief or "").strip()
    if not clean_brief:
        raise ScultaError("A design brief is required.")
    cat = (category or "product").strip().lower()
    if cat not in ALLOWED_CATEGORIES:
        raise ScultaError(f"category must be one of {sorted(ALLOWED_CATEGORIES)}")
    for label, val in (("width_mm", width_mm), ("depth_mm", depth_mm), ("height_mm", height_mm)):
        if val <= 0 or val > 100000:
            raise ScultaError(f"{label} must be between 0 and 100000 mm.")
    if wall_mm <= 0 or wall_mm >= min(width_mm, depth_mm, height_mm) / 2:
        wall_mm = round(max(1.0, min(width_mm, depth_mm, height_mm) * 0.08), 2)
    if bevel_mm < 0 or bevel_mm >= min(width_mm, depth_mm, height_mm) / 2:
        bevel_mm = round(max(0.5, min(width_mm, depth_mm, height_mm) * 0.05), 2)

    if cat in ("packaging", "enclosure"):
        script = (
            f"box({width_mm:g}, {depth_mm:g}, {height_mm:g})\n"
            f"| bevel(vertical, {bevel_mm:g})\n"
            f"| shell(top, {wall_mm:g})\n"
            f"| bevel(top_rim, {round(min(bevel_mm, wall_mm * 0.4), 2):g})"
        )
    elif cat == "architecture":
        script = (
            f"box({width_mm:g}, {depth_mm:g}, {height_mm:g})\n"
            f"| bevel(vertical, {bevel_mm:g})"
        )
    else:
        script = (
            f"box({width_mm:g}, {depth_mm:g}, {height_mm:g})\n"
            f"| bevel(all, {bevel_mm:g})"
        )

    checklist: List[str] = [
        f"Verify outer envelope: {width_mm:g} × {depth_mm:g} × {height_mm:g} mm",
        f"Check minimum wall thickness ({wall_mm:g} mm) and manifold watertightness before export",
        "Render studio PNG preview (sculta_render_preview) to inspect silhouette and proportions",
        "Export .glb for web/storefront 3D preview or .stl / .step for 3D printing & CNC manufacturing",
    ]
    return {
        "status": "ok",
        "brief": clean_brief,
        "category": cat,
        "dimensions_mm": {"width": width_mm, "depth": depth_mm, "height": height_mm, "wall": wall_mm, "bevel": bevel_mm},
        "sculta_pipe": script,
        "recommended_exports": ["glb", "stl", "step"] if cat != "architecture" else ["glb", "obj", "svg"],
        "checklist": checklist,
    }


async def _run_sculta(binary: str, args: List[str], *, cwd: str) -> tuple[int, str, str]:
    proc = await asyncio.create_subprocess_exec(
        binary,
        *args,
        cwd=cwd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=CLI_TIMEOUT_S)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.communicate()
        raise ScultaError(f"Sculta timed out after {CLI_TIMEOUT_S:g}s.")
    return proc.returncode or 0, stdout_b.decode("utf-8", errors="replace"), stderr_b.decode("utf-8", errors="replace")


async def sculta_build_model(
    script: str,
    *,
    export_format: str = "glb",
    name: str = "model",
    config: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Compile a Sculta-Pipe 3D script into a manifold 3D asset (.glb, .obj, .stl, .3mf, .step)."""
    code = (script or "").strip()
    if not code:
        raise ScultaError("A Sculta-Pipe script is required.")
    if len(code) > MAX_SCRIPT_CHARS:
        raise ScultaError(f"Script exceeds {MAX_SCRIPT_CHARS} characters.")
    fmt = (export_format or "glb").strip().lower().lstrip(".")
    if fmt not in ALLOWED_EXPORT_FORMATS:
        raise ScultaError(f"export_format must be one of {sorted(ALLOWED_EXPORT_FORMATS)}")

    binary = _resolve_binary(config)
    if not binary:
        return {
            "status": "unavailable",
            "message": (
                "Sculta CLI is not installed on this server. Install sculta (https://github.com/wrong-nebula/sculta), "
                "set AICSER_SCULTA_BIN, or connect a Sculta MCP server in Settings › Plug-ins."
            ),
            "script": code,
            "export_format": fmt,
        }

    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in (name or "model"))[:60] or "model"
    with tempfile.TemporaryDirectory(prefix="aicser_sculta_") as tmp:
        src = Path(tmp) / f"{safe_name}.sculta"
        out = Path(tmp) / f"{safe_name}.{fmt}"
        src.write_text(code, encoding="utf-8")
        rc, stdout, stderr = await _run_sculta(binary, ["build", str(src), "-o", str(out)], cwd=tmp)
        if rc != 0 or not out.is_file():
            raise ScultaError((stderr or stdout or "Sculta build failed.").strip()[:500])
        data = out.read_bytes()
        return {
            "status": "ok",
            "filename": out.name,
            "format": fmt,
            "size_bytes": len(data),
            "b64_data": base64.b64encode(data).decode("ascii"),
        }


async def sculta_render_preview(
    script: str,
    *,
    mode: str = "png",
    name: str = "preview",
    config: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Render a zero-GPU studio PNG preview or vector SVG blueprint from a Sculta-Pipe script."""
    code = (script or "").strip()
    if not code:
        raise ScultaError("A Sculta-Pipe script is required.")
    if len(code) > MAX_SCRIPT_CHARS:
        raise ScultaError(f"Script exceeds {MAX_SCRIPT_CHARS} characters.")
    m = (mode or "png").strip().lower().lstrip(".")
    if m not in ALLOWED_RENDER_MODES:
        raise ScultaError(f"mode must be one of {sorted(ALLOWED_RENDER_MODES)}")

    binary = _resolve_binary(config)
    if not binary:
        return {
            "status": "unavailable",
            "message": (
                "Sculta CLI is not installed on this server. Install sculta (https://github.com/wrong-nebula/sculta) "
                "or connect a Sculta MCP server in Settings › Plug-ins."
            ),
            "script": code,
            "mode": m,
        }

    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in (name or "preview"))[:60] or "preview"
    with tempfile.TemporaryDirectory(prefix="aicser_sculta_") as tmp:
        src = Path(tmp) / f"{safe_name}.sculta"
        out = Path(tmp) / f"{safe_name}.{m}"
        src.write_text(code, encoding="utf-8")
        subcmd = "draw" if m == "svg" else "render"
        rc, stdout, stderr = await _run_sculta(binary, [subcmd, str(src), "-o", str(out)], cwd=tmp)
        if rc != 0 or not out.is_file():
            raise ScultaError((stderr or stdout or f"Sculta {subcmd} failed.").strip()[:500])
        data = out.read_bytes()
        return {
            "status": "ok",
            "filename": out.name,
            "mode": m,
            "mime_type": "image/svg+xml" if m == "svg" else "image/png",
            "size_bytes": len(data),
            "b64_data": base64.b64encode(data).decode("ascii"),
        }
