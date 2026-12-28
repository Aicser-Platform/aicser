"""Dashboard parameters: typed values a dashboard's widgets share (a region list, a top-N number, a start date), set
once and used by every widget's SQL, by saved views, schedules and the address.

Defined in the dashboard's ``config.parameters``:

    {"id": "regions", "label": "Regions", "type": "text" | "number" | "date", "multi": true,
     "options": ["North", "South"],                       # fixed choices (values must be one of them)
     "options_sql": {"data_source_id": "…", "sql": "SELECT DISTINCT region FROM sales"},   # or read from data
     "default": ["North"], "min": 1, "max": 100}

A widget's SQL uses marks (the same grammar the desktop app writes for its own filters, ``config.sql_filters``):

- ``{{regions}}``: the value, quoted for SQL; a multi-value parameter becomes ``'North', 'South'`` (write
  ``region IN ({{regions}})``);
- ``{{city: c.city}}``: a condition, ``(c.city IN (…))``, or ``1=1`` when every value is wanted;
- ``[[ AND region IN ({{regions}}) ]]``: an optional part, kept only when every mark in it has a value.

A widget keeps its SQL twice: ``chart_options.sample_sql`` with every mark at its default (what any runner can run as
it is) and ``chart_options.filter_sql`` with the marks. Marks typed straight into ``sample_sql`` work too.

Values are checked against the parameter's type and choices before they reach SQL, and always go in as literals
(numbers as numbers, text and dates quoted); a value with a backslash or a NUL is refused in every dialect.
"""

from __future__ import annotations

import math
import re
from typing import Any, Dict, List, Optional, Tuple

TYPES = ("text", "number", "date")
MAX_VALUES = 200
MAX_TEXT = 200
_ID = re.compile(r"^\w{1,64}$")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MARK = re.compile(r"\{\{\s*(\w+)\s*(?::([\s\S]*?))?\}\}")
OPTIONAL = re.compile(r"\[\[([\s\S]*?)\]\]")

Values = Dict[str, List[Any]]


def _text(v: Any) -> str:
    return v.strip() if isinstance(v, str) else ""


def _number(v: Any) -> Optional[float]:
    if isinstance(v, bool):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def read(config: Any) -> List[Dict[str, Any]]:
    """The dashboard's parameters, each checked; one that can't be used is left out."""
    raw = config.get("parameters") if isinstance(config, dict) else None
    out: List[Dict[str, Any]] = []
    seen = set()
    for p in raw if isinstance(raw, list) else []:
        if not isinstance(p, dict):
            continue
        pid = _text(p.get("id"))
        kind = p.get("type") if p.get("type") in TYPES else "text"
        if not _ID.match(pid) or pid in seen:
            continue
        seen.add(pid)
        param: Dict[str, Any] = {"id": pid, "label": _text(p.get("label")) or pid, "type": kind,
                                 "multi": p.get("multi") is True}
        options = [v for v in (p.get("options") if isinstance(p.get("options"), list) else []) if _usable(kind, v)]
        if options:
            param["options"] = [_as(kind, v) for v in options][:MAX_VALUES]
        src = p.get("options_sql")
        if isinstance(src, dict) and _text(src.get("sql")) and _text(src.get("data_source_id")):
            param["options_sql"] = {"data_source_id": _text(src.get("data_source_id")), "sql": _text(src.get("sql"))}
        for bound in ("min", "max"):
            if kind == "number" and _number(p.get(bound)) is not None:
                param[bound] = _number(p.get(bound))
        param["default"] = coerce(param, p.get("default"))
        out.append(param)
    return out


def _usable(kind: str, v: Any) -> bool:
    if kind == "number":
        return _number(v) is not None
    if not isinstance(v, (str, int, float)) or isinstance(v, bool):
        return False
    s = str(v)
    if kind == "date":
        return bool(_DATE.match(s[:10]))
    return 0 < len(s) <= MAX_TEXT and "\\" not in s and "\x00" not in s


def _as(kind: str, v: Any) -> Any:
    if kind == "number":
        f = _number(v)
        return int(f) if f is not None and f.is_integer() else f
    return str(v)[:10] if kind == "date" else str(v)


def coerce(param: Dict[str, Any], raw: Any) -> List[Any]:
    """The values a parameter takes from ``raw`` (one value or a list): checked, deduplicated, within its choices
    and bounds; empty when none is usable."""
    items = raw if isinstance(raw, list) else ([] if raw is None or raw == "" else [raw])
    kind = param.get("type", "text")
    fixed = param.get("options") if not param.get("options_sql") else None
    allowed = {str(o) for o in fixed} if fixed else None
    out: List[Any] = []
    for v in items[:MAX_VALUES]:
        if not _usable(kind, v):
            continue
        value = _as(kind, v)
        if allowed is not None and str(value) not in allowed:
            continue
        if kind == "number":
            if "min" in param and value < param["min"]:
                continue
            if "max" in param and value > param["max"]:
                continue
        if value not in out:
            out.append(value)
    return out if param.get("multi") else out[:1]


def _desktop_filters(config: Any) -> List[Dict[str, Any]]:
    """The desktop app's own filters (config.sql_filters): their marks are filled by the same rules."""
    raw = config.get("sql_filters") if isinstance(config, dict) else None
    out = []
    for f in raw if isinstance(raw, list) else []:
        if not isinstance(f, dict) or not _ID.match(_text(f.get("id"))):
            continue
        options = [o for o in (f.get("options") if isinstance(f.get("options"), list) else [])
                   if _usable("number" if isinstance(o, (int, float)) and not isinstance(o, bool) else "text", o)]
        period = f.get("type") == "period"
        default = f.get("default") if period else None
        if period and default is None and options:
            default = options[-1]
        out.append({"id": _text(f.get("id")), "type": "text", "multi": not period and f.get("single") is not True,
                    "options": options, "default": [default] if default is not None else [], "desktop": True})
    return out


def values_for(config: Any, picked: Any = None, *, fixed_only: bool = False) -> Tuple[Values, List[Dict[str, Any]]]:
    """Every parameter's values: what was picked (checked), else its default. ``fixed_only`` (anonymous viewers):
    a parameter without fixed choices keeps its default, so a viewer can't type values the author never offered."""
    params = read(config) + _desktop_filters(config)
    chosen = picked if isinstance(picked, dict) else {}
    values: Values = {}
    for p in params:
        default = p["default"] if isinstance(p.get("default"), list) else []
        if p["id"] in chosen and not (fixed_only and (not p.get("options") or p.get("options_sql"))):
            got = coerce(p, chosen[p["id"]]) if not p.get("desktop") else [
                v for v in (chosen[p["id"]] if isinstance(chosen[p["id"]], list) else [chosen[p["id"]]])
                if _usable("number" if isinstance(v, (int, float)) and not isinstance(v, bool) else "text", v)
                and (not p.get("options") or v in p["options"])][:MAX_VALUES]
            # Picked and cleared means "all of them" for a choice; a single-value one falls back to its default.
            values[p["id"]] = got if got or p.get("multi") else default
        else:
            values[p["id"]] = default
    return values, params


def literal(v: Any) -> str:
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return repr(int(v)) if float(v).is_integer() else repr(float(v))
    return "'" + str(v).replace("'", "''") + "'"


def fill(marked: str, values: Values) -> Optional[str]:
    """The SQL with its marks filled; None when a mark that puts a value in has none."""
    ok = True

    def one(m: "re.Match[str]") -> str:
        nonlocal ok
        pid, expr = m.group(1), m.group(2)
        if pid not in values and expr is None:
            ok = False
            return ""
        vals = values.get(pid) or []
        # A condition on a filter taken off the dashboard lets every row through (as in the desktop app).
        if expr is not None:
            return f"({expr.strip()} IN ({', '.join(literal(v) for v in vals)}))" if vals else "1=1"
        if not vals:
            ok = False
            return ""
        return ", ".join(literal(v) for v in vals)

    def optional(m: "re.Match[str]") -> str:
        part = m.group(1)
        marks = MARK.findall(part)
        if any(not values.get(pid) for pid, expr in marks if not expr):
            return ""
        return part

    sql = MARK.sub(one, OPTIONAL.sub(optional, marked or ""))
    return sql if ok else None


def has_marks(sql: Any) -> bool:
    return isinstance(sql, str) and bool(MARK.search(sql))


def _same(a: str, b: str) -> bool:
    return re.sub(r"\s+", " ", a or "").strip() == re.sub(r"\s+", " ", b or "").strip()


def marked_sql(chart_options: Any, defaults: Values) -> Optional[str]:
    """A widget's marked SQL: ``filter_sql`` while it still matches its ``sample_sql`` (else the SQL was changed
    since and the marks are stale), or ``sample_sql`` when the marks were typed into it."""
    if not isinstance(chart_options, dict):
        return None
    marked, sample = chart_options.get("filter_sql"), chart_options.get("sample_sql")
    if has_marks(marked) and isinstance(sample, str):
        filled = fill(marked, defaults)
        if filled is not None and _same(filled, sample):
            return marked
    return sample if has_marks(sample) else None


def sql_for(chart_options: Any, config: Any, picked: Any = None, *, fixed_only: bool = False,
            extra: Optional[Values] = None) -> Optional[str]:
    """The SQL a widget runs for these picks, or None when it has no marks (run it as it is). ``extra``: values from
    outside the dashboard (its source's moving date window); the dashboard's own parameter of the same id wins."""
    if not isinstance(chart_options, dict):
        return None
    base = dict(extra or {})
    defaults, _ = values_for(config)
    defaults = {**base, **defaults}
    marked = marked_sql(chart_options, defaults)
    if not marked:
        return None
    values, _ = values_for(config, picked, fixed_only=fixed_only)
    values = {**base, **values}
    return fill(marked, values) or fill(marked, defaults)


def validate_config(config: Any) -> List[str]:
    """Problems to show the author when saving (plain words): duplicates, a default outside the choices."""
    raw = config.get("parameters") if isinstance(config, dict) else None
    if raw is None:
        return []
    if not isinstance(raw, list):
        return ["Parameters must be a list."]
    problems = []
    ids = [_text(p.get("id")) for p in raw if isinstance(p, dict)]
    for pid in ids:
        if not _ID.match(pid):
            problems.append(f"'{pid}' can't be a parameter name: use letters, digits and _ only.")
    dupes = sorted({i for i in ids if ids.count(i) > 1})
    if dupes:
        problems.append(f"Parameter names must be unique: {', '.join(dupes)}.")
    for p in read(config):
        given = next((r.get("default") for r in raw if isinstance(r, dict) and _text(r.get("id")) == p["id"]), None)
        if given not in (None, "", []) and not p["default"]:
            problems.append(f"The default of '{p['label']}' isn't one of its allowed values.")
    return problems
