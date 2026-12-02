"""Connect AI coding tools to Aicser over MCP.

By default nothing secret is written: VS Code, Cursor and Claude Code find Aicser's sign-in (OAuth)
from the server and ask you to sign in once, so each person acts as themselves. With ``--with-key``
the configuration *refers* to your API key — VS Code asks for it, Cursor and Claude Code read
``AICSER_API_KEY`` from the environment — and never stores it. Claude Desktop only starts local
servers, so it runs ``aicser mcp serve`` (the bridge), which uses the key you saved with
``aicser login``.

Existing settings are merged, never replaced; a file that isn't valid JSON is left untouched.
"""

from __future__ import annotations

import json
import os
import platform
import shutil
import subprocess
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

CLIENTS = ("vscode", "cursor", "claude-code", "claude-desktop")
NAME = "aicser"


class InstallError(RuntimeError):
    pass


def mcp_url(api_url: str) -> str:
    return api_url.rstrip("/") + "/mcp"


def _merge(path: Path, update: Callable[[Dict[str, Any]], None]) -> Path:
    data: Dict[str, Any] = {}
    if path.exists():
        text = path.read_text(encoding="utf-8").strip()
        if text:
            try:
                data = json.loads(text)
            except ValueError:
                raise InstallError(f"{path} isn't valid JSON; fix it or add Aicser by hand (`aicser mcp install "
                                   f"--client <name> --print`).") from None
    update(data)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    return path


def vscode_entry(url: str, with_key: bool) -> Dict[str, Any]:
    entry: Dict[str, Any] = {"type": "http", "url": url}
    if with_key:
        entry["headers"] = {"Authorization": "Bearer ${input:aicser-api-key}"}
    return entry


VSCODE_INPUT = {"type": "promptString", "id": "aicser-api-key", "description": "Aicser API key", "password": True}


def cursor_entry(url: str, with_key: bool) -> Dict[str, Any]:
    entry: Dict[str, Any] = {"url": url}
    if with_key:
        entry["headers"] = {"Authorization": "Bearer ${env:AICSER_API_KEY}"}
    return entry


def claude_code_entry(url: str, with_key: bool) -> Dict[str, Any]:
    entry: Dict[str, Any] = {"type": "http", "url": url}
    if with_key:
        entry["headers"] = {"Authorization": "Bearer ${AICSER_API_KEY}"}
    return entry


def desktop_entry() -> Dict[str, Any]:
    return {"command": "aicser", "args": ["mcp", "serve"]}


def claude_desktop_config() -> Path:
    system = platform.system()
    if system == "Darwin":
        return Path.home() / "Library" / "Application Support" / "Claude" / "claude_desktop_config.json"
    if system == "Windows":
        return Path(os.environ.get("APPDATA", Path.home())) / "Claude" / "claude_desktop_config.json"
    return Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "Claude" / "claude_desktop_config.json"


def snippet(client: str, url: str, with_key: bool) -> str:
    if client == "vscode":
        body: Dict[str, Any] = {"servers": {NAME: vscode_entry(url, with_key)}}
        if with_key:
            body["inputs"] = [VSCODE_INPUT]
        return json.dumps(body, indent=2)
    if client == "cursor":
        return json.dumps({"mcpServers": {NAME: cursor_entry(url, with_key)}}, indent=2)
    if client == "claude-code":
        header = ' --header "Authorization: Bearer $AICSER_API_KEY"' if with_key else ""
        return f"claude mcp add --transport http {NAME} {url} --scope user{header}"
    if client == "claude-desktop":
        return json.dumps({"mcpServers": {NAME: desktop_entry()}}, indent=2)
    raise InstallError(f"Unknown client {client!r}; choose one of {', '.join(CLIENTS)}.")


def install(client: str, url: str, *, scope: str = "user", with_key: bool = False, cwd: Optional[Path] = None,
            run: Callable[..., Any] = subprocess.run, which: Callable[[str], Optional[str]] = shutil.which) -> List[str]:
    """Do it, and say what was done (one line per step)."""
    cwd = cwd or Path.cwd()
    if client == "vscode":
        if scope == "user" and not with_key and which("code"):
            run(["code", "--add-mcp", json.dumps({"name": NAME, **vscode_entry(url, False)})], check=True)
            return ["Added Aicser to VS Code (user settings). Open Copilot Chat in Agent mode and sign in when asked."]
        path = cwd / ".vscode" / "mcp.json"

        def update(data: Dict[str, Any]) -> None:
            data.setdefault("servers", {})[NAME] = vscode_entry(url, with_key)
            if with_key:
                inputs = [i for i in data.get("inputs") or [] if i.get("id") != VSCODE_INPUT["id"]]
                data["inputs"] = inputs + [VSCODE_INPUT]

        return [f"Wrote {_merge(path, update)}. VS Code will "
                f"{'ask for your API key' if with_key else 'ask you to sign in'} the first time."]
    if client == "cursor":
        path = (Path.home() if scope == "user" else cwd) / ".cursor" / "mcp.json"
        _merge(path, lambda d: d.setdefault("mcpServers", {}).__setitem__(NAME, cursor_entry(url, with_key)))
        note = " It reads AICSER_API_KEY from your environment." if with_key else " Sign in when Cursor asks."
        return [f"Wrote {path}.{note}"]
    if client == "claude-code":
        if scope == "user" and which("claude"):
            cmd = ["claude", "mcp", "add", "--transport", "http", NAME, url, "--scope", "user"]
            if with_key:
                cmd += ["--header", "Authorization: Bearer ${AICSER_API_KEY}"]
            run(cmd, check=True)
            return ["Added Aicser to Claude Code (user scope). Run /mcp in Claude Code to sign in."]
        path = cwd / ".mcp.json"
        _merge(path, lambda d: d.setdefault("mcpServers", {}).__setitem__(NAME, claude_code_entry(url, with_key)))
        return [f"Wrote {path}. Claude Code offers it when you open this folder; run /mcp to sign in."]
    if client == "claude-desktop":
        path = claude_desktop_config()
        _merge(path, lambda d: d.setdefault("mcpServers", {}).__setitem__(NAME, desktop_entry()))
        return [f"Wrote {path}. Restart Claude Desktop; it starts `aicser mcp serve` with the key from `aicser login`."]
    raise InstallError(f"Unknown client {client!r}; choose one of {', '.join(CLIENTS)}.")
