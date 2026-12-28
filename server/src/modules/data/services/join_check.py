"""How well a join holds before it is saved: do the names refer to the same thing, how many keys find a match,
and does the target key repeat (which would count joined rows more than once).

The banking sample once kept accounts.account_id = customers.customer_id: both are small integers, so half the
values "matched", yet the pair joins two different things.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

SAMPLE_KEYS = 5000
LOW_MATCH = 0.9


def names_agree(from_table: str, from_column: str, to_table: str, to_column: str) -> bool:
    """The two columns name the same thing: the same column name, or a key named after the target table joined
    to that table's own id."""
    from src.modules.data.model_service import _entity_from_key_column, _entity_matches_table

    if from_column.lower() == to_column.lower():
        return True
    entity = _entity_from_key_column(from_column)
    if entity and _entity_matches_table(entity, to_table) and (
        to_column.lower() in ("id", "pk", "uuid") or _entity_from_key_column(to_column) == entity):
        return True
    reverse = _entity_from_key_column(to_column)
    return bool(reverse and _entity_matches_table(reverse, from_table) and from_column.lower() in ("id", "pk", "uuid"))


def warnings_for(check: Dict[str, Any]) -> List[str]:
    out: List[str] = []
    f, t = check["from"], check["to"]
    if not check["names_agree"]:
        out.append(f"{f} and {t} name different things; check this is the right pair of columns.")
    rate = check.get("match_rate")
    if isinstance(rate, (int, float)) and check.get("keys"):
        if rate == 0:
            out.append(f"No value of {f} is found in {t}, so the join would return nothing.")
        elif rate < LOW_MATCH:
            out.append(f"Only {round(rate * 100)}% of {f} values are found in {t}.")
    if check.get("to_unique") is False:
        out.append(f"{t} repeats values, so joined rows would be counted more than once.")
    return out


async def check_join(caller: Any, source: Dict[str, Any], from_table: str, from_column: str, to_table: str,
                     to_column: str) -> Dict[str, Any]:
    """The check for one join within one source. Values the data can't give (a failing query) are left out; the
    name check always runs."""
    from src.modules.data.services.governed_sql import quote_ident, quote_table, rows_as_records, run_sql

    check: Dict[str, Any] = {"from": f"{from_table}.{from_column}", "to": f"{to_table}.{to_column}",
                             "names_agree": names_agree(from_table, from_column, to_table, to_column)}
    fc, tc = quote_ident(from_column), quote_ident(to_column)
    ft, tt = quote_table(from_table), quote_table(to_table)
    try:
        rows = rows_as_records(await run_sql(caller, source, (
            f"SELECT COUNT(*) AS n_keys, COUNT(t.k) AS n_matched FROM "
            f"(SELECT DISTINCT {fc} AS k FROM {ft} WHERE {fc} IS NOT NULL LIMIT {SAMPLE_KEYS}) f "
            f"LEFT JOIN (SELECT DISTINCT {tc} AS k FROM {tt}) t ON f.k = t.k")))
        keys, matched = int(rows[0]["n_keys"] or 0), int(rows[0]["n_matched"] or 0)
        check.update(keys=keys, matched=matched, match_rate=round(matched / keys, 4) if keys else None)
        rows = rows_as_records(await run_sql(caller, source, (
            f"SELECT COUNT({tc}) AS n, COUNT(DISTINCT {tc}) AS d FROM {tt}")))
        check["to_unique"] = int(rows[0]["n"] or 0) == int(rows[0]["d"] or 0)
    except Exception as exc:  # the name check still stands; a source that can't run this just has no rates
        logger.info("join check skipped for %s -> %s: %s", check["from"], check["to"], exc)
    check["warnings"] = warnings_for(check)
    return check
