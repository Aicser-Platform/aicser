"""The headless Chromium that draws exports (PDF, chart and slide pictures) and reads web pages for the Agent, confined.

Chromium's own sandbox needs user namespaces, which container runtimes refuse, so it runs with ``--no-sandbox``. A page
drawn for an export shows people's content, so the browser is treated as reachable by hostile script:

- it gets none of the server's environment (Playwright hands the whole of it over by default);
- the kernel (core/os_sandbox.py, Landlock) leaves it the system's libraries and fonts, its own program and its own
  profile folder: not uploads, the app's files or other processes' memory; and only the frontend's port and HTTPS;
- pages may load from the frontend, and over HTTPS from public addresses (map tiles, a logo), nothing else.

Where the kernel has no Landlock the browser still runs, without the second of these.
"""

from __future__ import annotations

import asyncio
import logging
import os
import stat
import sys
import tempfile
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlsplit

from src.core.config import settings

logger = logging.getLogger(__name__)

ARGS = ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
_KEEP_ENV = ("PATH", "LANG", "LC_ALL", "TZ", "FONTCONFIG_FILE", "FONTCONFIG_PATH", "LD_LIBRARY_PATH")


def frontend_base() -> str:
    return (settings.INTERNAL_FRONTEND_URL or settings.FRONTEND_URL or "http://localhost:3000").rstrip("/")


def _origin(url: str) -> str:
    p = urlsplit(url)
    return f"{p.scheme}://{p.hostname}:{p.port or (443 if p.scheme == 'https' else 80)}"


@lru_cache(maxsize=4)
def _wrapper(real: str, ports: str) -> str:
    """A program that confines itself and then becomes Chromium (Playwright starts one executable, not a command)."""
    folder = Path(tempfile.mkdtemp(prefix="aicser_browser_"))
    script = folder / "chromium"
    sandbox = Path(sys.modules["src.core.runtime_env"].__file__).with_name("os_sandbox.py")
    script.write_text(f'#!/bin/sh\nexec "{sys.executable}" -I "{sandbox}" browser "{ports}" "{real}" "$@"\n')
    script.chmod(stat.S_IRWXU)
    return str(script)


def _program(pw: Any) -> str:
    """What Playwright itself starts headless: the headless shell beside the full browser (whose desktop libraries the
    server image doesn't carry), or the full browser where there is no shell."""
    full = Path(pw.chromium.executable_path)
    version = full.parents[1].name.rpartition("-")[2]
    for name in ("chrome-headless-shell", "headless_shell"):
        for found in full.parents[2].glob(f"chromium_headless_shell-{version}/*/{name}"):
            return str(found)
    return str(full)


async def launch_chromium(pw: Any, *, ports: Optional[str] = None) -> Any:
    """``ports``: the TCP ports pages may reach (the frontend's and HTTPS unless said otherwise)."""
    port = urlsplit(frontend_base()).port or (443 if frontend_base().startswith("https") else 80)
    env = {k: os.environ[k] for k in _KEEP_ENV if k in os.environ}
    options: dict = {"headless": True, "args": ARGS, "env": env}
    from src.core.os_sandbox import landlock_abi

    if landlock_abi() >= 1:
        options["executable_path"] = _wrapper(_program(pw), ports or f"{port},443")
    else:
        logger.warning("This kernel has no Landlock: the browser runs without file isolation")
    return await pw.chromium.launch(**options)


async def _public(host: str) -> bool:
    import ipaddress
    import socket

    try:
        found = await asyncio.get_running_loop().run_in_executor(None, lambda: socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM))
    except OSError:
        return False
    return bool(found) and all(ipaddress.ip_address(f[4][0].split("%")[0]).is_global for f in found)


async def guard(page: Any, *, allow: Optional[str] = None) -> Any:
    """Only the frontend, and public HTTPS for what a page shows (tiles, pictures, fonts)."""
    home = _origin(allow or frontend_base())
    seen: dict = {}

    async def decide(route: Any) -> None:
        url = route.request.url
        parts = urlsplit(url)
        ok = parts.scheme in ("data", "blob", "about") or _origin(url) == home
        if not ok and parts.scheme == "https" and parts.hostname and not route.request.is_navigation_request():
            if parts.hostname not in seen:
                seen[parts.hostname] = await _public(parts.hostname)
            ok = seen[parts.hostname]
        if ok:
            await route.continue_()
        else:
            logger.info("Export page kept from %s://%s", parts.scheme, parts.hostname)
            await route.abort("blockedbyclient")

    await page.route("**/*", decide)
    return page
