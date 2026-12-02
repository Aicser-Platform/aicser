"""Typed Python signatures for Aicser tools, generated from their input schemas (Code Mode).

    async def apps.shop_orders(*, open: bool = None) -> dict:
        \"\"\"A shop's open orders … \"\"\"

Scripts in the sandbox call ``aicser.api.<area>.<function>(...)`` (route tools are named ``<area>__<function>``) or
``aicser.tool(name, ...)``; these stubs are what the model and a person read to write the call right the first time.
"""

from __future__ import annotations

import keyword
import re
from typing import Any, Dict, List

_TYPES = {"string": "str", "integer": "int", "number": "float", "boolean": "bool", "array": "list", "object": "dict"}
_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _type(schema: Dict[str, Any]) -> str:
    t = schema.get("type")
    if isinstance(t, list):
        t = next((x for x in t if x != "null"), "string")
    if schema.get("enum"):
        return "Literal[" + ", ".join(repr(v) for v in schema["enum"][:12]) + "]"
    if t == "array" and isinstance(schema.get("items"), dict):
        return f"list[{_type(schema['items'])}]"
    return _TYPES.get(str(t), "Any")


def call_path(tool_name: str) -> str:
    """How a script calls it: apps__shop_orders → aicser.api.apps.shop_orders; run_query → aicser.api.run_query."""
    return "aicser.api." + ".".join(p.replace("-", "_") for p in tool_name.split("__"))


def stub(name: str, description: str, input_schema: Dict[str, Any]) -> str:
    props: Dict[str, Any] = (input_schema or {}).get("properties") or {}
    required = set((input_schema or {}).get("required") or [])
    args: List[str] = []
    docs: List[str] = []
    for key in sorted(props, key=lambda k: (k not in required, k)):
        if not _IDENT.match(key) or keyword.iskeyword(key):
            continue
        schema = props[key] if isinstance(props[key], dict) else {}
        default = "" if key in required else " = None"
        args.append(f"{key}: {_type(schema)}{default}")
        if schema.get("description"):
            docs.append(f"        {key}: {str(schema['description'])[:160]}")
    signature = f"async def {call_path(name)}(" + ("*, " + ", ".join(args) if args else "") + ") -> dict:"
    body = [f'    """{(description or "").strip()[:400]}']
    if docs:
        body += ["", "    Args:", *docs]
    body.append('    """')
    return "\n".join([signature, *body])
