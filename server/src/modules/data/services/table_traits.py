"""How a table's rows are meant to be counted, read from its column names and the values profiled for them.

The usual real-world shapes that make a correct-looking query answer wrong:

- **Snapshots**: one row per record per date (month-end positions, daily balances). A balance, an exposure or a
  headcount adds up only within one date; across dates it counts each record once per date. Flows (payments,
  sales) add up across dates as usual, so only stock measures are concerned.
- **History rows** (slowly changing tables): past versions sit next to the current one; only the current row counts.
- **Deleted and test rows** kept in the table with a flag.
- **Several currencies** in one amount column, named by a currency column, with the rates in another table.
- **Rates** stored as fractions (0.12) or as percents (12), told apart by their range.

``traits`` reports these for one table; ``table_note`` says them in a line for the schema prompt; ``range_note``
says what a rate's range means. query_checks notes a query that ignores them.
"""

from __future__ import annotations

import re
from typing import Any, Dict, Iterable, Optional

_SNAPSHOT = re.compile(
    r"(^|_)(month_?end|eom|eod|as_?of(_date|_dt)?|snapshot(_date|_dt)?|snap(_date|_dt)?|period(_end|_date|_key)?|"
    r"report(ing)?_(date|dt|month)|rpt_(date|dt)|position_(date|dt)|pos_(date|dt)|balance_(date|dt)|bal_(date|dt)|"
    r"business_(date|dt)|bus_(date|dt)|cob(_date|_dt)?|data_(date|dt)|month_(no|key|id)|yyyymm|ym)$",
    re.I,
)
# Measures that are a level at a point in time, not a flow over it.
_STOCK = re.compile(
    r"(^|_)(bal|balance|outstanding|os|exposure|position|limit|lmt|inventory|stock|on_hand|headcount|holdings?|nav|"
    r"aum|book_value|carrying|arrears|dpd|days_past_due|provision|ecl)($|_)",
    re.I,
)
_VALID_TO = re.compile(r"(^|_)((dbt_)?valid|eff|effective|version|row_expiration)_?(to|end|until|thru)(_date|_dt|_ts)?$|"
                       r"(^|_)row_expiration(_date|_dt)?$", re.I)
_CURRENT = re.compile(r"^(is_)?(current|curr|latest)(_(flag|flg|ind|yn|record|row|version))?$|"
                      r"(^|_)(is_current|current_flag|curr_flag|current_ind|latest_flag)$", re.I)
_DELETED_FLAG = re.compile(r"^(is_)?(deleted|removed|purged|voided?|del)(_(flag|flg|ind|yn))?$|(^|_)is_deleted$", re.I)
_DELETED_AT = re.compile(r"(^|_)(deleted|removed|purged)_(at|on|dt|date|ts|time)$", re.I)
_TEST = re.compile(r"^(is_)?(test|dummy|sandbox|demo|fake)(_(flag|flg|ind|yn|account|record|row))?$", re.I)
_CURRENCY = re.compile(r"(^|_)(ccy|currency|curr|cur|crncy)(_(code|cd))?$", re.I)
_FX_RATE = re.compile(r"(^|_)(rate|fx|exch(ange)?)($|_)", re.I)
RATE = re.compile(r"(^|_)(rate|pct|percent|percentage|ratio|share|margin|yield|apr|apy)($|_)", re.I)


def _cols(table: Dict[str, Any]) -> list:
    from src.modules.data.understanding.facts import column_name

    return [n for n in (column_name(c) for c in table.get("columns") or []) if n]


def _varies(schema: Any, table: str, column: str) -> bool:
    """False only when the profile shows the column holds one value (no deleted or past rows in it at all)."""
    from src.modules.data.services import value_dictionary as V

    entry = V.lookup(schema, table, column)
    return not (entry and entry.get("complete") and len(entry.get("values") or []) < 2)


def is_stock(column: str) -> bool:
    return bool(_STOCK.search(column or ""))


def _currencies(table: Dict[str, Any], schema: Any) -> Dict[str, Any]:
    """{currency, currencies, rates} when the table's amounts are in more than one currency; ``rates`` is the table
    that converts them (the same currency column, one row each, next to a rate)."""
    from src.modules.data.services import value_dictionary as V
    from src.modules.data.understanding.facts import guess_role, tables_of

    name, cols = str(table.get("name") or ""), _cols(table)
    col = next((c for c in cols if _CURRENCY.search(c)), None)
    entry = V.lookup(schema, name, col) if col else None
    held = [str(v) for v in (entry or {}).get("values") or [] if V.safe_value(v)]
    if len(held) < 2 or not any(guess_role(c) == "amount" for c in cols):
        return {}
    out: Dict[str, Any] = {"currency": col, "currencies": held[:5]}
    for other in tables_of(schema):
        names = {c.lower() for c in _cols(other)}
        if str(other["name"]) != name and str(col).lower() in names and any(_FX_RATE.search(c) for c in names):
            out["rates"] = str(other["name"])
            break
    return out


def traits(table: Dict[str, Any], schema: Any = None) -> Dict[str, Any]:
    """{snapshot, repeats, current, valid_to, deleted, deleted_at, test, currency, currencies, rates} for one table; absent keys don't apply."""
    from src.modules.data.services import value_dictionary as V

    name = str(table.get("name") or "")
    cols = _cols(table)
    out: Dict[str, Any] = {}
    snap = next((c for c in cols if _SNAPSHOT.search(c)), None)
    if snap:
        out["snapshot"] = snap
        bare = name.split(".")[-1].lower()
        idents = {i.split(".")[-1].lower() for i in V.identifiers(schema) if i.lower().split(".")[-2:-1] == [bare]}
        unique = {k.split(".")[-1].lower() for k in V.keys(schema) if k.lower().split(".")[-2:-1] == [bare]}
        # An identifier that repeats in this table: each record is there once per date.
        out["repeats"] = bool(idents - unique)
    current = next((c for c in cols if _CURRENT.search(c) and _varies(schema, name, c)), None)
    valid_to = next((c for c in cols if _VALID_TO.search(c)), None)
    if current:
        out["current"] = current
    if valid_to:
        out["valid_to"] = valid_to
    deleted = next((c for c in cols if _DELETED_FLAG.search(c) and _varies(schema, name, c)), None)
    if deleted:
        out["deleted"] = deleted
    deleted_at = next((c for c in cols if _DELETED_AT.search(c)), None)
    if deleted_at:
        out["deleted_at"] = deleted_at
    test = next((c for c in cols if _TEST.search(c) and _varies(schema, name, c)), None)
    if test:
        out["test"] = test
    out.update(_currencies(table, schema))
    return out


def table_note(t: Dict[str, Any]) -> str:
    """The traits as one prompt line ("" when none)."""
    parts = []
    if t.get("snapshot"):
        parts.append(f"one row per record per {t['snapshot']}: balances and counts add up within one {t['snapshot']} "
                     "only (pick a date, usually the latest); a rate or share as of a date covers only the records that "
                     "have a row on that date, in the total too (inner join, not left join)")
    if t.get("current"):
        parts.append(f"keeps past versions: count current rows only ({t['current']})")
    elif t.get("valid_to"):
        parts.append(f"keeps past versions: current rows have {t['valid_to']} empty or far in the future")
    if t.get("deleted"):
        parts.append(f"leave out deleted rows ({t['deleted']})")
    elif t.get("deleted_at"):
        parts.append(f"rows with {t['deleted_at']} set were deleted")
    if t.get("test"):
        parts.append(f"leave out test rows ({t['test']})")
    if t.get("currency"):
        note = f"amounts are in several currencies ({t['currency']}: {', '.join(t['currencies'])}), never add them as stored"
        if t.get("rates"):
            note += (f"; an amount \"in USD\" means every row converted with {t['rates']} (join on {t['currency']}), not "
                     "only the rows already in that currency")
        parts.append(note)
    return "; ".join(parts)


def range_note(column: str, low: Any, high: Any) -> Optional[str]:
    """What a rate's stored range means: a fraction (0.12 → ×100 for %) or a percent (12)."""
    try:
        lo, hi = float(low), float(high)
    except (TypeError, ValueError):
        return None
    if not RATE.search(column or "") or lo < -1 or hi <= 0:
        return None
    if hi <= 1.0:
        return f"a fraction {lo:g}–{hi:g} (×100 for a percent)"
    if hi <= 100.0:
        return f"a percent {lo:g}–{hi:g}"
    return None


def stated(columns: Iterable[str], name: Optional[str]) -> bool:
    """The query names this column somewhere (to pick a date, filter, split or join on it)."""
    return bool(name) and any(c.lower() == str(name).lower() for c in columns)
