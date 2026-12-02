"""How results look: readable for people by default, exact JSON with --json (for scripts and agents)."""

from __future__ import annotations

import json
import shutil
import sys
from typing import Any, Dict, List, Sequence


def emit_json(data: Any) -> None:
    sys.stdout.write(json.dumps(data, indent=2, ensure_ascii=False, default=str) + "\n")


def table(rows: Sequence[Sequence[Any]], headers: Sequence[str]) -> str:
    width = shutil.get_terminal_size((120, 20)).columns
    cells = [[str(c) for c in headers]] + [[("" if c is None else str(c)) for c in r] for r in rows]
    sizes = [max(len(r[i]) for r in cells) for i in range(len(headers))]
    room = max(20, width - sum(sizes[:-1]) - 2 * (len(sizes) - 1))
    sizes[-1] = min(sizes[-1], room)
    lines = []
    for n, row in enumerate(cells):
        parts = [row[i][: sizes[i]].ljust(sizes[i]) if i < len(row) - 1 else
                 (row[i] if len(row[i]) <= sizes[i] else row[i][: sizes[i] - 1] + "…") for i in range(len(row))]
        lines.append("  ".join(parts).rstrip())
        if n == 0:
            lines.append("  ".join("─" * s for s in sizes))
    return "\n".join(lines)


def tools_table(tools: List[Dict[str, Any]]) -> str:
    return table([(t["name"], t.get("effect", ""), t.get("description", "")) for t in tools],
                 ["TOOL", "EFFECT", "WHAT IT DOES"])


def schema_lines(schema: Dict[str, Any]) -> List[str]:
    props = (schema or {}).get("properties") or {}
    required = set((schema or {}).get("required") or [])
    lines = []
    for name, prop in props.items():
        kind = prop.get("type") or ("enum" if prop.get("enum") else "any")
        if isinstance(kind, list):
            kind = "/".join(kind)
        extra = f" one of: {', '.join(map(str, prop['enum']))}" if prop.get("enum") else ""
        desc = prop.get("description") or ""
        lines.append(f"  {name}{'' if name in required else '?'}  ({kind}){extra}  {desc}".rstrip())
    return lines or ["  (no arguments)"]


def pretty(data: Any) -> str:
    """A result for people: short lists as tables, everything else as indented JSON."""
    if isinstance(data, dict) and len(data) == 1:
        (only,) = data.values()
        if isinstance(only, list):
            data = only
    if isinstance(data, list) and data and all(isinstance(r, dict) for r in data):
        keys = []
        for row in data[:50]:
            for k, v in row.items():
                if k not in keys and not isinstance(v, (dict, list)) and len(keys) < 6:
                    keys.append(k)
        if keys:
            text = table([[row.get(k) for k in keys] for row in data[:50]], [k.upper() for k in keys])
            return text + (f"\n… {len(data) - 50} more (use --json for all)" if len(data) > 50 else "")
    return json.dumps(data, indent=2, ensure_ascii=False, default=str)
