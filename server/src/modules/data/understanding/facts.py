"""The pure parts of understanding a connection: no database, no model, easy to test.

- ``tables_of``: one table list for every kind of source (a file keeps one flat column list).
- ``guess_role``: a column's role from its name and type, only when the signal is clear.
- ``schema_changes``: tables and columns added or removed since the last pass, and metrics that name a
  removed column.
- ``inherited_meaning``: what a table built from another one keeps of its meaning. Personal data is
  carried whenever any source column is personal (a rename must never drop the mark); a description or
  role only when the column comes from exactly one source column.
"""

from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

# Kept per pass; past this, only table names are tracked (enough to say "12 new tables").
MAX_TRACKED_TABLES = 1000
MAX_TRACKED_COLUMNS = 400
MAX_LISTED_CHANGES = 50

_TEMPORAL = re.compile(r"date|time|timestamp", re.I)
_NUMERIC = re.compile(r"int|double|float|decimal|numeric|real|number|money", re.I)
_INTEGER = re.compile(r"int", re.I)
_TEXT = re.compile(r"char|text|string|varchar|utf8|object", re.I)

_DATE_NAMES = re.compile(r"(^|_)(date|day|month|week|quarter|created|updated|modified|timestamp)($|_)|_(at|on|dt|ts)$", re.I)
# Named like something that identifies a row (ACCT, AGR_ID, LOAN_NO, CARD_NUMBER). Codes (STATUS_CD) identify a
# category: never added up either, but they are categories, not ids.
_ID_NAMES = re.compile(
    r"^(id|uuid|guid|key|pk|acct|acc|account|ref|sku)$|"
    r"(_|^)(id|key|pk|no|nbr|num|number|acct|acc|account|ref|uuid|guid|sku|seq)$", re.I)
_CODE_NAMES = re.compile(r"(_|^)(code|cd)$", re.I)
# Ends like a measure: never an identifier, whatever else the name says (ACCT_BAL, ACCOUNT_AMOUNT).
_MEASURE_ENDS = re.compile(
    r"(^|_)(amt|amount|bal|balance|value|val|price|cost|fee|total|sum|qty|quantity|count|cnt|rate|pct|percent|"
    r"income|revenue|sales|salary|limit|principal|interest|days|age|score)$", re.I)
_AMOUNT_NAMES = re.compile(
    r"amount|revenue|sales|price|cost|total|value|balance|fee|tax|discount|profit|margin|salary|wage|spend|"
    r"paid|payment|income|expense|budget|gmv|arr|mrr|outstanding|exposure|principal|disburse|"
    r"(^|_)(amt|bal|prin|os|lmt)($|_)", re.I)
_COUNT_NAMES = re.compile(r"(^|_)(qty|quantity|count|units|num|number_of|visits|clicks|views|sessions|orders_count)($|_)", re.I)
_CATEGORY_NAMES = re.compile(
    r"(^|_)(status|type|category|kind|class|segment|tier|region|country|state|province|city|channel|source|"
    r"gender|department|team|group|level|stage|brand|product_line|plan|currency|method|reason|priority)($|_)", re.I)
_TEXT_NAMES = re.compile(r"(^|_)(description|comment|comments|note|notes|message|body|summary|address|text|remarks?)($|_)", re.I)


def column_name(col: Any) -> Optional[str]:
    if isinstance(col, str):
        return col or None
    if not isinstance(col, dict):
        return None
    name = col.get("name") or col.get("column_name")
    return str(name) if name else None


def column_type(col: Any) -> str:
    return str(col.get("type") or col.get("data_type") or "") if isinstance(col, dict) else ""


def tables_of(schema: Any, default_name: str = "data") -> List[Dict[str, Any]]:
    """Tables with their columns. A file's single flat column list is one table named after the source."""
    if not isinstance(schema, dict):
        return []
    tables = [t for t in schema.get("tables") or [] if isinstance(t, dict) and (t.get("name") or t.get("table"))]
    if tables:
        return [{**t, "name": str(t.get("name") or t.get("table"))} for t in tables]
    if isinstance(schema.get("columns"), list):
        return [{"name": default_name, "columns": schema["columns"]}]
    return []


def as_table_schema(schema: Any, default_name: str = "data") -> Dict[str, Any]:
    """The schema with a ``tables`` list, as detectors that read only ``tables`` expect."""
    base = dict(schema) if isinstance(schema, dict) else {}
    base["tables"] = tables_of(schema, default_name)
    return base


def is_identifier_name(name: str, codes: bool = True) -> bool:
    """A column named like an identifier (or, with ``codes``, a code): adding it up never means anything."""
    n = (name or "").strip()
    if not n or _MEASURE_ENDS.search(n):
        return False
    return bool(_ID_NAMES.search(n) or (codes and _CODE_NAMES.search(n)))


def guess_role(name: str, type_: str = "") -> Optional[str]:
    """amount, count, id, date, category or text, or None when the name and type don't say clearly."""
    n = name.strip()
    if not n:
        return None
    t = type_ or ""
    if _TEMPORAL.search(t) or (not _NUMERIC.search(t) and _DATE_NAMES.search(n)):
        return "date"
    if is_identifier_name(n, codes=False):
        return "id"
    if _NUMERIC.search(t) or not t:
        if _COUNT_NAMES.search(n) and (not t or _INTEGER.search(t) or _NUMERIC.search(t)):
            return "count"
        if _AMOUNT_NAMES.search(n):
            return "amount"
    if _TEXT.search(t) or not t:
        if _TEXT_NAMES.search(n):
            return "text"
        if _CATEGORY_NAMES.search(n):
            return "category"
    return None


def guess_roles(tables: Sequence[Dict[str, Any]], known: Dict[str, Any]) -> Dict[str, str]:
    """Roles for columns that have none yet, keyed "table.column" (a single table: the bare column).
    Never replaces a role someone set."""
    known_lower = {str(k).lower() for k in (known or {})}
    single = len(tables) == 1
    out: Dict[str, str] = {}
    for table in tables:
        for col in table.get("columns") or []:
            name = column_name(col)
            if not name:
                continue
            key = name if single else f"{table['name']}.{name}"
            if key.lower() in known_lower or name.lower() in known_lower:
                continue
            role = guess_role(name, column_type(col))
            if role:
                out[key] = role
    return out


def inventory(tables: Sequence[Dict[str, Any]]) -> Dict[str, List[str]]:
    """table -> sorted column names, capped so a huge warehouse stays a small record."""
    out: Dict[str, List[str]] = {}
    for i, table in enumerate(tables):
        cols = [] if i >= MAX_TRACKED_TABLES else sorted(
            {c for c in (column_name(x) for x in table.get("columns") or []) if c})[:MAX_TRACKED_COLUMNS]
        out[str(table["name"])] = cols
    return out


def _names_column(expression: str, column: str) -> bool:
    return re.search(rf"(?<![\w]){re.escape(column)}(?![\w])", expression or "", re.I) is not None


def schema_changes(before: Optional[Dict[str, List[str]]], after: Dict[str, List[str]],
                   metrics: Iterable[Tuple[str, str]] = ()) -> Optional[Dict[str, Any]]:
    """What changed between two inventories, or None on the first pass or when nothing did."""
    if before is None:
        return None
    added_tables = sorted(set(after) - set(before))
    removed_tables = sorted(set(before) - set(after))
    added_cols: List[str] = []
    removed_cols: List[str] = []
    for table in sorted(set(after) & set(before)):
        old, new = set(before[table] or []), set(after[table] or [])
        if not old or not new:  # past the tracking cap: only the table is known
            continue
        added_cols += [f"{table}.{c}" for c in sorted(new - old)]
        removed_cols += [f"{table}.{c}" for c in sorted(old - new)]
    if not (added_tables or removed_tables or added_cols or removed_cols):
        return None
    gone = [c.split(".", 1)[1] for c in removed_cols] + [t for t in removed_tables]
    affected = sorted({name for name, expr in metrics if any(_names_column(expr, g) for g in gone)})
    return {
        "tables_added": added_tables[:MAX_LISTED_CHANGES],
        "tables_removed": removed_tables[:MAX_LISTED_CHANGES],
        "columns_added": added_cols[:MAX_LISTED_CHANGES],
        "columns_removed": removed_cols[:MAX_LISTED_CHANGES],
        "counts": {"tables_added": len(added_tables), "tables_removed": len(removed_tables),
                   "columns_added": len(added_cols), "columns_removed": len(removed_cols)},
        "metrics_affected": affected[:MAX_LISTED_CHANGES],
    }


def _entry(mapping: Any, key: str) -> Any:
    """A value keyed "table.column" or bare "column", ignoring case. A qualified key matches the same table, or a
    bare entry for the column; a bare key matches any table's column of that name."""
    if not isinstance(mapping, dict) or not key:
        return None
    want = key.lower()
    bare = want.split(".")[-1]
    lowered = {str(k).lower(): v for k, v in mapping.items()}
    if want in lowered:
        return lowered[want]
    for k, v in lowered.items():
        if k.endswith(f".{want}"):
            return v
    if "." in want:
        return lowered.get(bare)
    return next((v for k, v in lowered.items() if k.split(".")[-1] == bare), None)


def inherited_meaning(parent_bm: Dict[str, Any], parent_personal: Iterable[str],
                      column_sources: Dict[str, Sequence[str]], own_bm: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    """Per output column key ("table.column" or bare), the meaning it takes from its source columns (also
    "table.column" or bare): ``{"description", "role", "personal"}``. Only fills what the output doesn't say
    already; personal data is always carried."""
    personal = {str(p).split(".")[-1].lower() for p in parent_personal or [] if str(p).strip()}
    own_personal = {str(p).lower() for p in (own_bm or {}).get("personal_columns") or []}
    out: Dict[str, Dict[str, Any]] = {}
    for column, sources in column_sources.items():
        srcs = [s for s in (sources or []) if s]
        if not srcs:
            continue
        meaning: Dict[str, Any] = {}
        marked = column.lower() in own_personal or column.split(".")[-1].lower() in own_personal
        if not marked and any(s.split(".")[-1].lower() in personal for s in srcs):
            meaning["personal"] = True
        if len(srcs) == 1:
            src = srcs[0]
            desc = _entry(parent_bm.get("column_descriptions"), src)
            if desc and not _entry((own_bm or {}).get("column_descriptions"), column):
                meaning["description"] = str(desc)
            role = _entry(parent_bm.get("column_roles"), src)
            if role and not _entry((own_bm or {}).get("column_roles"), column):
                meaning["role"] = str(role)
        if meaning:
            out[column] = meaning
    return out


def same_name_sources(columns: Iterable[str], parent_columns: Iterable[str]) -> Dict[str, List[str]]:
    """Output column -> the parent column of the same name: the map when the steps can't be traced."""
    parent = {c.lower(): c for c in parent_columns if c}
    return {c: [parent[c.lower()]] for c in columns if c and c.lower() in parent}


def qualify(mapping: Dict[str, List[str]], out_table: Optional[str], src_table: Optional[str]) -> Dict[str, List[str]]:
    """Prefix output columns with their table (several tables) and sources with theirs."""
    return {(f"{out_table}.{c}" if out_table else c): [f"{src_table}.{s}" if src_table else s for s in v]
            for c, v in mapping.items()}


# ---------------------------------------------------------------- joins the data shows

# Shared by unrelated tables: the same name here says nothing about the same thing.
_COMMON_COLUMNS = {
    "id", "code", "cd", "key", "value", "val", "name", "label", "title", "type", "status", "state", "category", "date",
    "month", "year", "day", "no", "number", "num", "seq", "rank", "description", "desc", "note", "notes", "amount",
    "amt", "count", "total", "qty", "quantity", "rate", "flag", "active", "version",
}


def key_joins(tables: Sequence[Dict[str, Any]], keys: Sequence[str]) -> List[Dict[str, Any]]:
    """Joins no naming pattern gives away: a column whose values never repeat in one table (``T02_LENDER.SRC_ORG``,
    ``T07_FX.CCY``) and the same column elsewhere. ``keys`` are the ``table.column`` found to never repeat. A name
    any table may have is left out, as is one that is a key in several tables (no single owner)."""
    unique = {str(k).lower() for k in keys}
    holders: Dict[str, List[tuple]] = {}
    for t in tables:
        for c in t.get("columns") or []:
            name = column_name(c)
            if name:
                holders.setdefault(name.lower(), []).append((str(t["name"]), name))
    out = []
    for low, where in holders.items():
        owners = [h for h in where if f"{h[0]}.{h[1]}".lower() in unique]
        if low in _COMMON_COLUMNS or len(owners) != 1:
            continue
        to_table, to_column = owners[0]
        out += [{"from_table": t, "from_column": c, "to_table": to_table, "to_column": to_column, "join_type": "LEFT"}
                for t, c in where if t != to_table]
    return out


def multiplying_joins(joins: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Checked joins whose target repeats while both tables also join one that owns the key: positions to parties by
    loan number counts a position once per party; through the loans it is right."""
    owners: Dict[str, set] = {}
    for j in joins:
        if j.get("to_unique") and not j.get("kept_off"):
            owners.setdefault(j["from"], set()).add(j["to"])
    return [j for j in joins if j.get("to_unique") is False and not j.get("kept_off")
            and owners.get(j["from"], set()) & owners.get(j["to"], set())]
