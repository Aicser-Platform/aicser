"""Turn ``key=value`` words into a tool's arguments, typed by its input schema.

    aicser run pipeline__list_runs pipeline_id=7f3c… limit=5
    aicser run docs_create title="Q3 review" markdown=@report.md     # @file reads a file
    aicser run slides_create --args '{"title": "Deck", "slides": [...]}'

Numbers, booleans, lists and objects follow the schema (``tags=a,b`` or ``tags='["a","b"]'``);
anything the schema doesn't know is taken as JSON when it parses, else as text.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional


class ArgumentError(ValueError):
    pass


def _read(value: str) -> str:
    if value.startswith("@") and len(value) > 1:
        path = Path(value[1:]).expanduser()
        try:
            return path.read_text(encoding="utf-8")
        except OSError as exc:
            raise ArgumentError(f"Can't read {path}: {exc.strerror}") from None
    return value


def _coerce(raw: str, schema: Optional[Dict[str, Any]], name: str) -> Any:
    kind = (schema or {}).get("type")
    if isinstance(kind, list):
        kind = next((k for k in kind if k != "null"), None)
    if kind in ("integer", "number"):
        try:
            return int(raw) if kind == "integer" else float(raw)
        except ValueError:
            raise ArgumentError(f"{name} must be a number (got {raw!r}).") from None
    if kind == "boolean":
        if raw.lower() in ("true", "yes", "1", "on"):
            return True
        if raw.lower() in ("false", "no", "0", "off"):
            return False
        raise ArgumentError(f"{name} must be true or false (got {raw!r}).")
    if kind in ("array", "object"):
        try:
            value = json.loads(raw)
        except ValueError:
            if kind == "array":
                return [part.strip() for part in raw.split(",") if part.strip()]
            raise ArgumentError(f"{name} must be a JSON object.") from None
        if (kind == "array") != isinstance(value, list):
            raise ArgumentError(f"{name} must be a JSON {'list' if kind == 'array' else 'object'}.")
        return value
    if kind == "string":
        return raw
    try:  # not described by the schema: JSON if it parses, else text
        return json.loads(raw)
    except ValueError:
        return raw


def parse(words: List[str], schema: Optional[Dict[str, Any]] = None, json_args: Optional[str] = None) -> Dict[str, Any]:
    props = (schema or {}).get("properties") or {}
    args: Dict[str, Any] = {}
    if json_args:
        try:
            loaded = json.loads(_read(json_args))
        except ValueError as exc:
            raise ArgumentError(f"--args isn't valid JSON: {exc}") from None
        if not isinstance(loaded, dict):
            raise ArgumentError("--args must be a JSON object.")
        args.update(loaded)
    for word in words:
        if "=" not in word:
            raise ArgumentError(f"Expected key=value, got {word!r}.")
        key, raw = word.split("=", 1)
        key = key.strip()
        if not key:
            raise ArgumentError(f"Expected key=value, got {word!r}.")
        args[key] = _coerce(_read(raw), props.get(key), key)
    missing = [r for r in (schema or {}).get("required") or [] if r not in args]
    if missing:
        raise ArgumentError("Missing: " + ", ".join(missing) + ". See `aicser describe <tool>`.")
    return args
