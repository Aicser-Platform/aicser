"""Making a picture with the organization's image model, for any module or plug-in, without importing the module
that does it (Enterprise registers it). Off unless the organization turned picture making on (Settings › AI ›
Pictures); when off, or without a provider, callers draw instead (office_files/drawn_pictures.py).
"""

from __future__ import annotations

from typing import Any, Awaitable, Callable, Dict, Optional

# fn(caller, prompt, orientation) -> {"src": data URI, "credit": str} or None
Generator = Callable[[Any, str, str], Awaitable[Optional[Dict[str, str]]]]
_generator: Optional[Generator] = None


def register(fn: Generator) -> None:
    global _generator
    _generator = fn


async def generate(caller: Any, prompt: str, orientation: str = "landscape") -> Optional[Dict[str, str]]:
    if _generator is None:
        try:  # Enterprise registers it when its module loads
            import importlib

            importlib.import_module("src.enterprise.modules.office_media.pictures")
        except Exception:  # noqa: BLE001 - Community: no image model
            return None
    return await _generator(caller, prompt, orientation) if _generator else None
