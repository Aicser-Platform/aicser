"""Where the CLI keeps its settings: ``$XDG_CONFIG_HOME/aicser/config.json`` (``~/.config``), readable by
you only, since it can hold your API key. Environment variables win over the file, so CI and
containers need no file at all:

- ``AICSER_URL``      your Aicser API, e.g. https://api.aicser.com
- ``AICSER_API_KEY``  a key from Settings → API keys (acts as you)
- ``AICSER_ORG``      which of your organizations to act in (optional)
- ``AICSER_PROJECT``  which project (optional)
"""

from __future__ import annotations

import json
import os
import stat
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Optional

DEFAULT_URL = "http://localhost:8001"


def config_dir() -> Path:
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(Path.home(), ".config")
    return Path(base) / "aicser"


def cache_dir() -> Path:
    base = os.environ.get("XDG_CACHE_HOME") or os.path.join(Path.home(), ".cache")
    return Path(base) / "aicser"


@dataclass
class Settings:
    url: str = DEFAULT_URL
    api_key: Optional[str] = None
    organization_id: Optional[str] = None
    project_id: Optional[str] = None


def _write_private(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, stat.S_IRUSR | stat.S_IWUSR)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(text)
    os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)


def load() -> Settings:
    path = config_dir() / "config.json"
    data = {}
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8")) or {}
        except (OSError, ValueError):
            data = {}
    s = Settings(**{k: v for k, v in data.items() if k in Settings.__dataclass_fields__})
    s.url = (os.environ.get("AICSER_URL") or s.url or DEFAULT_URL).rstrip("/")
    s.api_key = os.environ.get("AICSER_API_KEY") or s.api_key
    s.organization_id = os.environ.get("AICSER_ORG") or s.organization_id
    s.project_id = os.environ.get("AICSER_PROJECT") or s.project_id
    return s


def save(settings: Settings) -> Path:
    path = config_dir() / "config.json"
    _write_private(path, json.dumps({k: v for k, v in asdict(settings).items() if v}, indent=2))
    return path


def read_cache(name: str) -> Optional[dict]:
    path = cache_dir() / name
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def write_cache(name: str, data: dict) -> None:
    _write_private(cache_dir() / name, json.dumps(data))


def clear_cache(name: str) -> None:
    try:
        (cache_dir() / name).unlink()
    except OSError:
        pass
