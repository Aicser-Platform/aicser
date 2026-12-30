"""Checks on SQL a model wrote, against what the data really holds (value_dictionary), before and after it runs.

Before it runs, a query is stopped once, with the fix in the message, when it would quietly answer wrong:

- **A value the column doesn't hold.** ``status = 'open'`` where the column stores ``O`` and ``C`` matches nothing and
  answers 0. Checked for ``=``, ``<>``, ``IN``, ``NOT IN`` and ``LIKE`` (also inside ``CASE WHEN``, the way rates are
  written), through ``UPPER``/``LOWER``/``TRIM``/``CAST``, only on a column whose full list of values is known. The
  message lists the stored values with their meanings, and the one the word most likely means.
- **Adding up an identifier or a code.** ``SUM(ACCT)`` is not money; ``AVG(STATUS)`` is not a measure.

The same query sent again within a few minutes runs as written: the data may hold a value newer than the list, and
the model has seen the warning. Only SQL a model wrote is checked (``ai_written``): saved charts and people's own SQL
run unchanged.

After it runs, a short note travels with the result (``checks``) when the numbers deserve a second look:

- every number came back 0, or no rows came back, while filters were applied: which filters matched nothing;
- a join to a table whose key repeats (one row per month, say) while counting or summing: rows counted more than once.

Nothing here raises: a query that can't be parsed is left alone.
"""

from __future__ import annotations

import contextvars
import difflib
import logging
import re
import time
from contextlib import contextmanager
from typing import Any, Dict, Iterator, List, Optional, Set, Tuple

from src.modules.data.services import value_dictionary as V
from src.modules.data.services.sql_engines import dialect_of

logger = logging.getLogger(__name__)

REPEAT_WINDOW_S = 300
MAX_REMEMBERED = 2000
NOTE_FILTERS = 3

_AI_WRITTEN: contextvars.ContextVar[bool] = contextvars.ContextVar("aicser_ai_written_sql", default=False)
_flagged: Dict[Tuple[str, str, str], float] = {}

# Engines whose '=' ignores case by default (their usual collation): a case-only difference still matches there.
_CASE_BLIND = {"mysql", "tsql"}


# ---------------------------------------------------------------- whose SQL this is


def mark_ai_written() -> None:
    """For the rest of this task, queries are a model's: checked."""
    _AI_WRITTEN.set(True)


@contextmanager
def ai_written() -> Iterator[None]:
    token = _AI_WRITTEN.set(True)
    try:
        yield
    finally:
        _AI_WRITTEN.reset(token)


def is_ai_written() -> bool:
    return _AI_WRITTEN.get()


# ---------------------------------------------------------------- parsing


def _parse(sql: str, dialect: Optional[str]):
    import sqlglot

    for d in dict.fromkeys([dialect, None]):
        try:
            tree = sqlglot.parse_one(sql, read=d) if d else sqlglot.parse_one(sql)
            if tree is not None:
                return tree
        except Exception:  # noqa: BLE001 - try the generic reader, then give up quietly
            continue
    return None


_TABLE = "\0table"  # inside a table's column map: the table's name as stored


def _schema_columns(schema: Any) -> Dict[str, Dict[str, str]]:
    """{table (bare, lower): {column lower: column as stored, _TABLE: table as stored}}."""
    from src.modules.data.understanding.facts import column_name, tables_of

    out: Dict[str, Dict[str, str]] = {}
    for t in tables_of(schema):
        cols = {_TABLE: str(t["name"]).split(".")[-1]}
        for c in t.get("columns") or []:
            n = column_name(c)
            if n:
                cols[n.lower()] = n
        out[str(t["name"]).split(".")[-1].lower()] = cols
    return out


def _scope_tables(node) -> Dict[str, str]:
    """{alias or name (lower): table (bare, lower)} for the SELECT that holds ``node``; CTE and subquery names map to
    themselves so they are never mistaken for a stored table."""
    from sqlglot import exp

    select = node.find_ancestor(exp.Select)
    out: Dict[str, str] = {}
    if select is None:
        return out
    ctes = {c.alias_or_name.lower() for c in select.root().find_all(exp.CTE)}
    for source in [select.args.get("from"), *(select.args.get("joins") or [])]:
        if source is None:
            continue
        for t in source.find_all(exp.Table):
            if t.find_ancestor(exp.Select) is not select:
                continue
            name = t.name.lower()
            real = f"cte:{name}" if name in ctes else name
            out[t.alias_or_name.lower()] = real
            out.setdefault(name, real)
        for sub in source.find_all(exp.Subquery):
            if sub.alias:
                out[sub.alias.lower()] = f"sub:{sub.alias.lower()}"
    return out


def _resolve(col, tables: Dict[str, Dict[str, str]]) -> Optional[Tuple[str, str]]:
    """(table, column) as stored, for a column reference, when it can be told for sure."""
    scope = _scope_tables(col)
    name = col.name.lower()
    if col.table:
        real = scope.get(col.table.lower())
        candidates = [real] if real else []
    else:
        candidates = [t for t in dict.fromkeys(scope.values()) if name in tables.get(t, {})]
        if len(candidates) != 1:
            return None
    if not candidates or candidates[0] is None or ":" in candidates[0]:
        return None
    t = candidates[0]
    if name not in tables.get(t, {}):
        return None
    return tables[t][_TABLE], tables[t][name]


def _bare_column(node):
    """The column under UPPER/LOWER/TRIM/CAST wrappers, and whether a case change was applied."""
    from sqlglot import exp

    folded = False
    while isinstance(node, (exp.Upper, exp.Lower, exp.Trim, exp.Cast, exp.TryCast, exp.Paren, exp.Coalesce)):
        folded = folded or isinstance(node, (exp.Upper, exp.Lower))
        node = node.this
    return (node, folded) if isinstance(node, exp.Column) else (None, folded)


def _literal(node) -> Optional[Any]:
    from sqlglot import exp

    if isinstance(node, exp.Paren):
        node = node.this
    if isinstance(node, exp.Neg) and isinstance(node.this, exp.Literal):
        return "-" + node.this.this
    if isinstance(node, exp.Literal):
        return node.this
    if isinstance(node, exp.Boolean):
        return bool(node.this)
    return None


# ---------------------------------------------------------------- the value check


def _like_regex(pattern: str) -> re.Pattern:
    out = "".join(".*" if ch == "%" else "." if ch == "_" else re.escape(ch) for ch in pattern)
    return re.compile(f"^{out}$", re.I | re.S)


def _holds(entry: Dict[str, Any], literal: Any, fold: bool) -> bool:
    vals = entry.get("values") or []
    if fold:
        return any(V.norm(v) == V.norm(literal) for v in vals)
    want = str(literal).strip() if not isinstance(literal, bool) else literal
    for v in vals:
        if isinstance(v, bool) or isinstance(literal, bool):
            if V.norm(v) == V.norm(literal):
                return True
        elif str(v).strip() == want or (_numeric(v) and _numeric(literal) and float(v) == float(literal)):
            return True
    return False


def _numeric(x: Any) -> bool:
    try:
        float(str(x))
        return not isinstance(x, bool)
    except ValueError:
        return False


def likely_code(entry: Dict[str, Any], word: Any) -> Optional[Any]:
    """The stored value a word most likely means: its meaning or its value spelled the same (case aside), then a
    meaning that starts with it ('written off' ~ 'Written-off'), then a close spelling."""
    w = re.sub(r"[^a-z0-9]+", " ", str(word).lower()).strip()
    if not w:
        return None
    vals = entry.get("values") or []
    labels = {str(v): re.sub(r"[^a-z0-9]+", " ", (V.meaning_of(entry, v) or "").lower()).strip() for v in vals}
    for v in vals:
        if str(v).strip().lower() == w or labels[str(v)] == w:
            return v
    starts = [v for v in vals if labels[str(v)] and (labels[str(v)].startswith(w) or w.startswith(labels[str(v)]))]
    if len(starts) == 1:
        return starts[0]
    pool = {labels[str(v)] or str(v).lower(): v for v in vals}
    near = difflib.get_close_matches(w, list(pool), n=1, cutoff=0.75)
    return pool[near[0]] if near else None


def _value_issue(table: str, column: str, entry: Dict[str, Any], literal: Any, like: bool, negated: bool,
                 dialect: Optional[str], fold: bool) -> Optional[Dict[str, Any]]:
    if not entry.get("complete"):
        return None
    blind = fold or dialect in _CASE_BLIND
    if like:
        rx = _like_regex(str(literal))
        if any(rx.match(str(v)) for v in entry.get("values") or []):
            return None
    elif _holds(entry, literal, blind):
        return None
    word = str(literal).strip("%") if like else literal
    guess = likely_code(entry, word)
    note = V.values_note(entry) or ""
    effect = "so this filter excludes nothing" if negated else "so this matches no rows"
    msg = f"{column} in {table} never holds {_quoted(literal)}, {effect}. Its {note}."
    if guess is not None:
        msg += f" For {_quoted(word)}, use {_quoted(guess)}."
    msg += " Filter on the stored value."
    return {"kind": "value", "message": msg, "use": [guess] if guess is not None else list(entry.get("values") or [])[:8]}


def _quoted(v: Any) -> str:
    return str(v) if isinstance(v, (bool, int, float)) else f"'{v}'"


def _amount_columns(table: str, tables: Dict[str, Dict[str, str]], skip: Set[str]) -> List[str]:
    from src.modules.data.understanding.facts import guess_role

    cols = tables.get(table.lower(), {})
    return [c for low, c in cols.items()
            if low != _TABLE and guess_role(c) == "amount" and f"{table.lower()}.{low}" not in skip][:4]


def check_sql(sql: str, schema: Any, dialect: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """The first way this SQL would quietly answer wrong, as {kind, message, use}; None when there is none."""
    from sqlglot import exp

    listed = V.entries(schema)
    idents = V.identifiers(schema)
    if not listed and not idents:
        return None
    tree = _parse(sql, dialect)
    if tree is None:
        return None
    tables = _schema_columns(schema)

    for agg in tree.find_all(exp.Sum, exp.Avg):
        col, _ = _bare_column(agg.this)
        hit = _resolve(col, tables) if col is not None else None
        if not hit:
            continue
        t, c = hit
        key = f"{t}.{c}".lower()
        entry = V.lookup(schema, t, c, listed)
        if key in idents or (entry and entry.get("meanings")):
            what = "identifies records" if key in idents else "holds codes"
            others = _amount_columns(t, tables, idents)
            msg = (f"{c} {what}, so adding it up gives no real amount. Count it instead "
                   f"(COUNT(DISTINCT {c})) or use an amount column")
            msg += f" such as {', '.join(others)}." if others else "."
            return {"kind": "identifier", "message": msg, "use": others}

    checks: List[Tuple[Any, List[Any], bool, bool]] = []  # (column side, literals, like, negated)
    for node in tree.find_all(exp.EQ, exp.NEQ, exp.In, exp.Like, exp.ILike):
        negated = isinstance(node, exp.NEQ) or isinstance(node.parent, exp.Not)
        if isinstance(node, exp.In):
            if node.args.get("query") is not None:
                continue
            lits = [_literal(e) for e in node.expressions]
            if any(lit is None for lit in lits):
                continue
            checks.append((node.this, lits, False, negated))
            continue
        left, right = node.this, node.expression
        like = isinstance(node, (exp.Like, exp.ILike))
        for side, other in ((left, right), (right, left)):
            lit = _literal(other)
            if lit is not None and _bare_column(side)[0] is not None:
                checks.append((side, [lit], like, negated))
                break
    for side, lits, like, negated in checks:
        col, folded = _bare_column(side)
        hit = _resolve(col, tables) if col is not None else None
        if not hit:
            continue
        entry = V.lookup(schema, hit[0], hit[1], listed)
        if not entry:
            continue
        ilike = isinstance(side.parent, exp.ILike)
        for lit in lits:
            issue = _value_issue(hit[0], hit[1], entry, lit, like, negated, dialect, folded or ilike)
            if issue:
                return issue
    return None


def count_identifiers(sql: str, schema: Any, dialect: Optional[str] = None) -> Tuple[str, List[str]]:
    """The SQL with every SUM/AVG of an identifier turned into a count of its distinct values, and those columns.

    "Sum the loan number" has no answer; how many loans there are does. An identifier is one the understanding pass
    found, or a column named like one. The query is returned as written when there is nothing to change.
    """
    from sqlglot import exp

    from src.modules.data.understanding.facts import is_identifier_name

    if not re.search(r"\b(sum|avg)\s*\(", sql or "", re.I):
        return sql, []
    tree = _parse(sql, dialect)
    if tree is None:
        return sql, []
    idents, tables = V.identifiers(schema), _schema_columns(schema)
    changed: List[str] = []
    for agg in list(tree.find_all(exp.Sum, exp.Avg)):
        col, _ = _bare_column(agg.this)
        if col is None:
            continue
        hit = _resolve(col, tables)
        known = bool(hit) and ".".join(hit).lower() in idents
        # A name inside a WITH block or subquery can hold anything (COUNT(*) AS loan_no): only stored columns.
        if not known and not (hit and is_identifier_name(col.name, codes=False)):
            continue
        alias = agg.parent if isinstance(agg.parent, exp.Alias) else None
        inner: Any = col.copy()
        if not isinstance(agg.parent, exp.Window):  # few engines count distinct values over a window
            inner = exp.Distinct(expressions=[inner])
        agg.replace(exp.Count(this=inner))
        # "Total AGR_ID" over a count would name the wrong thing; kept when the query refers to it elsewhere.
        if alias is not None and re.match(r"(sum|total|avg|average|mean)(?![a-z])", alias.alias, re.I):
            if not any(c.name.lower() == alias.alias.lower() for c in tree.find_all(exp.Column)):
                alias.set("alias", exp.to_identifier(f"count_{col.name}", quoted=True))
        if col.name not in changed:
            changed.append(col.name)
    return (tree.sql(dialect=dialect), changed) if changed else (sql, [])


def before_query(sql: str, source: Any, user_id: Optional[str]) -> Optional[Dict[str, Any]]:
    """The issue to stop this query with, once; None to run it (no issue, not a model's SQL, or sent again)."""
    if not is_ai_written() or not isinstance(source, dict):
        return None
    try:
        issue = check_sql(sql, source.get("schema"), dialect_of(source))
    except Exception:  # noqa: BLE001 - a check never blocks on its own failure
        logger.debug("query check skipped", exc_info=True)
        return None
    if not issue:
        return None
    key = (str(user_id or ""), str(source.get("id") or ""), re.sub(r"\s+", " ", sql.strip().lower()))
    now = time.monotonic()
    if now - _flagged.get(key, -1e9) < REPEAT_WINDOW_S:
        _flagged.pop(key, None)
        return None
    if len(_flagged) >= MAX_REMEMBERED:
        for k, _ in sorted(_flagged.items(), key=lambda kv: kv[1])[: MAX_REMEMBERED // 2]:
            _flagged.pop(k, None)
    _flagged[key] = now
    return issue


def stopped(issue: Dict[str, Any]) -> Dict[str, Any]:
    """A query result that carries the issue the way a failed query carries its error."""
    return {"success": False, "error": issue["message"], "error_type": "check", "did_you_mean": issue.get("use") or [],
            "data": [], "columns": [], "row_count": 0}


# ---------------------------------------------------------------- after it ran


def _all_zero(rows: List[Any]) -> bool:
    if len(rows) != 1 or not isinstance(rows[0], dict):
        return False
    from decimal import Decimal

    nums = [v for v in rows[0].values() if v is None or (isinstance(v, (int, float, Decimal)) and not isinstance(v, bool))]
    return bool(nums) and len(nums) == len(rows[0]) and all(not v for v in nums)


def _filters(tree, listed, schema, tables) -> List[str]:
    from sqlglot import exp

    out: List[str] = []
    for node in tree.find_all(exp.EQ, exp.NEQ, exp.In, exp.Like, exp.ILike, exp.GT, exp.GTE, exp.LT, exp.LTE):
        if not any(_literal(x) is not None for x in node.iter_expressions()) and not isinstance(node, exp.In):
            continue
        text = node.sql()
        if len(text) > 90:
            continue
        col, _ = _bare_column(node.this)
        hit = _resolve(col, tables) if col is not None else None
        entry = V.lookup(schema, hit[0], hit[1], listed) if hit else None
        note = V.values_note(entry, items=8, chars=120) if entry else None
        out.append(text + (f" ({note})" if note else ""))
        if len(out) >= NOTE_FILTERS:
            break
    return out


def _fan_out(tree, schema, tables) -> Optional[str]:
    from sqlglot import exp

    if not list(tree.find_all(exp.Join)):
        return None
    counts = [a for a in tree.find_all(exp.Count, exp.Sum)
              if not (isinstance(a, exp.Count) and isinstance(a.this, exp.Distinct))]
    if not counts:
        return None
    und = ((schema or {}).get("understanding") if isinstance(schema, dict) else None) or {}
    repeats = {str(j.get("to") or "").lower() for j in und.get("joins") or []
               if isinstance(j, dict) and j.get("to_unique") is False}
    unique = V.keys(schema)
    whole = {str(t).split(".")[-1].lower() for t in und.get("complete_tables") or []}
    seen = {k.lower() for k in V.entries(schema)} | V.identifiers(schema)
    for join in tree.find_all(exp.Join):
        on = join.args.get("on")
        if on is None:
            continue
        for eq in on.find_all(exp.EQ):
            for side in (eq.this, eq.expression):
                col, _ = _bare_column(side)
                hit = _resolve(col, tables) if col is not None else None
                if not hit:
                    continue
                t, c = hit
                key = f"{t}.{c}".lower()
                joined = join.this.name.lower() if isinstance(join.this, exp.Table) else ""
                if t.lower() != joined:
                    continue
                stored_repeat = any(r == key or r.endswith("." + key) for r in repeats)
                profiled_repeat = t.lower() in whole and key in {k.split(".", 1)[-1] if k.count(".") > 1 else k for k in seen} \
                    and key not in unique
                if stored_repeat or profiled_repeat:
                    return (f"{t} has more than one row per {c}, so joined rows are counted more than once. "
                            f"Count distinct keys, or add up {t} before joining.")
    return None


_CURRENCY_COL = re.compile(r"(^|_)(ccy|currency|curr|cur|crncy)(_|$)", re.I)


def _mixed_currency(tree, schema, tables) -> Optional[str]:
    """A total or average over money that the table holds in several currencies, in a query that never mentions
    the currency (no split, filter or conversion): the number adds different money."""
    from sqlglot import exp

    from src.modules.data.understanding.facts import guess_role

    for agg in tree.find_all(exp.Sum, exp.Avg):
        col, _ = _bare_column(agg.this)
        hit = _resolve(col, tables) if col is not None else None
        if not hit or guess_role(hit[1]) != "amount":
            continue
        t, c = hit
        money = [n for low, n in tables.get(t.lower(), {}).items() if low != _TABLE and _CURRENCY_COL.search(n)]
        for cur in money[:1]:
            entry = V.lookup(schema, t, cur) or {}
            vals = [str(v) for v in entry.get("values") or [] if str(v or "").strip()]
            if len(vals) < 2:
                continue
            # Split by it, filtered on it, or joined on it to convert: the query minds the currency.
            if any(x.name.lower() == cur.lower() for x in agg.root().find_all(exp.Column)):
                continue
            shown = ", ".join(vals[:5]) + ("…" if len(vals) > 5 else "")
            return (f"{t}.{c} holds amounts in several currencies ({cur}: {shown}), so this total adds different "
                    f"money. Add up per {cur} or convert first, and say which currency each figure is in.")
    return None


def _trait_notes(tree, schema, tables) -> List[str]:
    """Totals and counts that ignore how a table's rows are meant to be counted (table_traits): stock measures or
    repeated records added up across snapshot dates, past versions, deleted or test rows left in."""
    from sqlglot import exp

    from src.modules.data.services import table_traits as TT
    from src.modules.data.understanding.facts import tables_of

    aggs = list(tree.find_all(exp.AggFunc))
    if not aggs:
        return []
    named = [c.name for c in tree.find_all(exp.Column)]
    by_bare = {str(t["name"]).split(".")[-1].lower(): t for t in tables_of(schema)}
    used = {t.name.lower(): by_bare[t.name.lower()] for t in tree.find_all(exp.Table) if t.name.lower() in by_bare}
    notes: List[str] = []
    for bare, tdict in used.items():
        tr = TT.traits(tdict, schema)
        if not tr:
            continue
        stored = str(tdict["name"]).split(".")[-1]
        snap = tr.get("snapshot")
        if snap and not TT.stated(named, snap):
            stock = []
            for agg in tree.find_all(exp.Sum):
                col, _ = _bare_column(agg.this)
                hit = _resolve(col, tables) if col is not None else None
                if hit and hit[0].lower() == bare and TT.is_stock(hit[1]):
                    stock.append(hit[1])
            counted = tr.get("repeats") and any(
                isinstance(a, exp.Count) and not isinstance(a.this, exp.Distinct)
                and bare in _scope_tables(a).values() for a in aggs)
            if stock:
                notes.append(f"{stored} holds one row per record per {snap}, so adding up {stock[0]} across dates "
                             f"counts each balance once per date. Pick one {snap} (usually the latest), or average "
                             "the per-date totals.")
            elif counted:
                notes.append(f"{stored} holds each record once per {snap}, so counting its rows counts each record "
                             f"once per date. Pick one {snap}, or count distinct records.")
        if tr.get("current") and not TT.stated(named, tr["current"]) and not TT.stated(named, tr.get("valid_to")):
            notes.append(f"{stored} keeps past versions of its rows: count current rows only ({tr['current']}).")
        elif tr.get("valid_to") and not tr.get("current") and not TT.stated(named, tr["valid_to"]):
            notes.append(f"{stored} keeps past versions of its rows: current rows have {tr['valid_to']} empty or far "
                         "in the future.")
        if tr.get("deleted") and not TT.stated(named, tr["deleted"]):
            notes.append(f"{stored} keeps deleted rows ({tr['deleted']}): leave them out unless the question asks "
                         "for them.")
        elif tr.get("deleted_at") and not tr.get("deleted") and not TT.stated(named, tr["deleted_at"]):
            notes.append(f"{stored} keeps deleted rows: those with {tr['deleted_at']} set should not count.")
        if tr.get("test") and not TT.stated(named, tr["test"]):
            notes.append(f"{stored} keeps test rows ({tr['test']}): leave them out.")
    return notes[:3]


def _outer_snapshot(tree, schema) -> Optional[str]:
    """A rate as of a date whose table of positions is LEFT JOINed: records with no row on that date (closed loans)
    stay in the total and pull the rate down."""
    from sqlglot import exp

    from src.modules.data.services import table_traits as TT
    from src.modules.data.understanding.facts import tables_of

    if next(tree.find_all(exp.Div, exp.Avg), None) is None:
        return None
    snaps = {}
    for t in tables_of(schema):
        snap = TT.traits(t, schema).get("snapshot")
        if snap:
            snaps[str(t["name"]).split(".")[-1].lower()] = (str(t["name"]).split(".")[-1], snap)
    ctes = {c.alias_or_name.lower(): c.this for c in tree.find_all(exp.CTE)}
    for join in tree.find_all(exp.Join):
        if str(join.side or "").upper() != "LEFT":
            continue
        alias = join.this.alias_or_name.lower()
        parts, followed = [join.this], set()
        for part in parts:  # what the joined side reads, through every step it is built from
            for t in part.find_all(exp.Table):
                step = t.name.lower()
                if step in ctes and step not in followed:
                    followed.add(step)
                    parts.append(ctes[step])
        read = next((snaps[t.name.lower()] for part in parts for t in part.find_all(exp.Table)
                     if t.name.lower() in snaps and t.name.lower() not in ctes), None)
        select = join.find_ancestor(exp.Select)
        where = select.args.get("where") if select is not None else None
        if not read or (where is not None and any(c.table.lower() == alias for c in where.find_all(exp.Column))):
            continue  # a filter on the joined side already leaves out the records without a row
        dated = [c for part in [*parts, join.args.get("on")] if part is not None
                 for cond in part.find_all(exp.EQ, exp.GTE, exp.LTE, exp.GT, exp.LT, exp.Between, exp.In)
                 for c in cond.find_all(exp.Column)]
        if any(c.name.lower() == read[1].lower() for c in dated):
            return (f"{read[0]} is LEFT JOINed for one {read[1]}, so records with no row on that date are still in the "
                    "rate's total. A rate as of a date covers the records present then: use an inner JOIN, unless the "
                    "question asks for a share of all records.")
    return None


CUT_NOTE = "This grouped result stopped at its LIMIT"


def _cut_note(tree: Any, rows: List[Any]) -> Optional[str]:
    """A grouped result that came back exactly as long as its LIMIT: the rest of the data is unknown to the answer."""
    from sqlglot import exp

    if not isinstance(tree, exp.Select) or tree.args.get("offset") is not None or not rows:
        return None
    lim = tree.args.get("limit")
    node = lim.expression if isinstance(lim, exp.Limit) else lim.args.get("count") if isinstance(lim, exp.Fetch) else None
    if not isinstance(node, exp.Literal) or node.is_string or str(node.this) != str(len(rows)):
        return None
    grouped = (tree.args.get("group") is not None or tree.args.get("distinct") is not None
               or any(p.find(exp.AggFunc) is not None for p in tree.expressions))
    if not grouped:
        return None
    if tree.args.get("order") is not None:
        return (f"{CUT_NOTE} of {len(rows)}, so it shows only the top of the ranking: rows tied at the cut, the ones "
                "after it and the real total are unknown. If the person named this count, keep it and read a few "
                "more rows to check for ties; otherwise run it again without the LIMIT and answer from all of it.")
    return (f"{CUT_NOTE} of {len(rows)}, so it covers only part of the data. Run it again without the LIMIT and "
            "answer from all of it, or group into fewer rows if it is too long.")


def after_checks(sql: str, source: Any, result: Any) -> List[str]:
    """Short notes for numbers that deserve a second look; empty when they look fine."""
    if not is_ai_written() or not isinstance(result, dict) or not result.get("success") or not isinstance(source, dict):
        return []
    try:
        schema = source.get("schema")
        rows = result.get("data") or []
        tree = _parse(sql, dialect_of(source))
        if tree is None:
            return []
        tables = _schema_columns(schema)
        notes: List[str] = []
        if not rows or _all_zero(rows):
            found = _filters(tree, V.entries(schema), schema, tables)
            if found:
                what = "No rows came back" if not rows else "Every number came back 0"
                notes.append(f"{what} with these filters: {'; '.join(found)}. Check each filter uses a value the data "
                             "really holds before answering that there are none.")
        fan = _fan_out(tree, schema, tables)
        if fan:
            notes.append(fan)
        mixed = _mixed_currency(tree, schema, tables)
        if mixed:
            notes.append(mixed)
        notes.extend(_trait_notes(tree, schema, tables))
        outer = _outer_snapshot(tree, schema)
        if outer:
            notes.append(outer)
        cut = _cut_note(tree, rows)
        if cut:
            notes.append(cut)
        return notes
    except Exception:  # noqa: BLE001 - notes are a help, never a failure
        logger.debug("result checks skipped", exc_info=True)
        return []
