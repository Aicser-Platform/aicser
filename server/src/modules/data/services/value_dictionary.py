"""What the values in a connection's columns are: the stored codes, what they mean, and which columns identify rows.

A question says "open disputes" or "written-off loans"; the data stores ``O`` and ``W``. Without the stored values a
model guesses the word and the query quietly matches nothing. The understanding pass fills this in once per pass:

- **Listed values.** A text, whole-number or yes/no column with at most ``MAX_LISTED`` distinct values gets them listed
  with their counts. ``complete`` says the whole table was read (not a sample), which is what lets a query check refuse
  a value that isn't there.
- **Meanings.** Code tables are found by shape, not by name: one with a type column, a code column and a label column
  (``CODE_TYPE, CODE, CODE_DESC``) holds many code lists; a small table with a code and a label (``STATUS_CD,
  STATUS_NAME``) holds one. A listed column gets meanings when all its values are codes of exactly one list and,
  where codes repeat across lists, the names agree (``LOAN_STATUS`` for ``STATUS``). Never a guess between two lists.
  People's own meanings (``business_metadata.value_meanings``) always win.
- **Identifiers and keys.** A column named like an identifier (``ACCT``, ``AGR_ID``, ``LOAN_NO``) is never an amount;
  a column whose values never repeat is a key (joins to it don't multiply rows).

Privacy: personal columns and columns under column or row security are never read; labels from a table about people
(customers, staff) are never used; long values (free text) aren't listed. Values reach the model, so this only keeps
what a code list would hold. Scale: one statistics query per table over at most ``SAMPLE_ROWS`` rows, one grouped
query per listed column, a cap on tables and columns, and a deadline that keeps whatever finished.
"""

from __future__ import annotations

import difflib
import logging
import re
import time
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

logger = logging.getLogger(__name__)

MAX_TABLES = 60
MAX_COLUMNS = 40  # profiled per table
SAMPLE_ROWS = 200_000
MAX_LISTED = 50  # more distinct values than this: not a code list
MAX_VALUE_CHARS = 60  # a longer value is text, not a code
MAX_CODE_ROWS = 5000  # a code table is small
MIN_ID_ROWS = 50
ID_RATIO = 0.95
NOTE_ITEMS = 15
NOTE_CHARS = 260

_TEMPORAL = re.compile(r"date|time", re.I)
_FRACTIONAL = re.compile(r"float|double|decimal|numeric|real|money|number\(\d+,\s*[1-9]", re.I)
_LISTABLE = re.compile(r"char|text|string|varchar|utf8|object|int|bool|bit|enum|category|number|^$", re.I)
_LONG_TEXT = re.compile(
    r"(^|_)(description|desc|comment|comments|note|notes|message|body|summary|address|addr|text|remarks?|rmk|"
    r"narrative|memo|email|phone|mobile|url|path)($|_)", re.I)
# Code tables
_TYPE_COL = re.compile(r"(^|_)(type|types|category|cat|group|grp|domain|field|kind|class|set|list|table|tbl|"
                       r"column|col|lookup|lkp|dim)(_?(name|nm|cd|code|id|key))?$", re.I)
_CODE_COL = re.compile(r"^(code|cd|value|val|key)$|(_|^)(code|cd|value|val|key|id)$", re.I)
_LABEL_COL = re.compile(r"(^|_)(desc|description|dsc|name|nm|label|lbl|meaning|text|txt|title|caption|display)"
                        r"(_?(en|eng|english|1))?$", re.I)
_ENGLISH = re.compile(r"(_|^)(en|eng|english)$", re.I)
_PEOPLE_TABLE = re.compile(r"customer|client|borrower|person|people|user|employee|staff|member|contact|patient|"
                           r"student|individual|party|guarantor|cust|emp", re.I)
_TOKEN = re.compile(r"[a-z]+|\d+")


# ---------------------------------------------------------------- reading what was stored


def _key(table: str, column: str) -> str:
    return f"{table}.{column}"


def norm(value: Any) -> str:
    """The comparable form of a value: trimmed, upper case; ``1.0`` and ``1`` alike; yes/no as TRUE/FALSE."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip().upper()


def entries(schema: Any) -> Dict[str, Dict[str, Any]]:
    """Listed columns by ``TABLE.COLUMN``, with people's own meanings laid over the detected ones."""
    if not isinstance(schema, dict):
        return {}
    und = schema.get("understanding") if isinstance(schema.get("understanding"), dict) else {}
    found = und.get("values") if isinstance(und.get("values"), dict) else {}
    bm = schema.get("business_metadata") if isinstance(schema.get("business_metadata"), dict) else {}
    own = bm.get("value_meanings") if isinstance(bm.get("value_meanings"), dict) else {}
    out = {k: dict(v) for k, v in found.items() if isinstance(v, dict)}
    for k, meanings in own.items():
        if isinstance(meanings, dict) and meanings:
            entry = out.setdefault(str(k), {"values": list(meanings), "complete": False})
            entry["meanings"] = {**(entry.get("meanings") or {}), **{str(a): str(b) for a, b in meanings.items()}}
            entry["by_people"] = True
    return out


def lookup(schema: Any, table: str, column: str, _cache: Optional[Dict[str, Dict[str, Any]]] = None) -> Optional[Dict[str, Any]]:
    """The entry for one column; the table may be given qualified (``sales.orders``) or not, in any case."""
    found = _cache if _cache is not None else entries(schema)
    want_t, want_c = table.split(".")[-1].strip('"`[]').lower(), column.strip('"`[]').lower()
    for k, v in found.items():
        t, _, c = k.rpartition(".")
        if c.lower() == want_c and t.split(".")[-1].lower() == want_t:
            return v
    return None


def identifiers(schema: Any) -> Set[str]:
    und = (schema or {}).get("understanding") if isinstance(schema, dict) else None
    return {str(x).lower() for x in ((und or {}).get("identifiers") or [])}


def keys(schema: Any) -> Set[str]:
    und = (schema or {}).get("understanding") if isinstance(schema, dict) else None
    return {str(x).lower() for x in ((und or {}).get("keys") or [])}


def meaning_of(entry: Dict[str, Any], value: Any) -> Optional[str]:
    meanings = entry.get("meanings") or {}
    want = norm(value)
    for code, label in meanings.items():
        if norm(code) == want:
            return str(label)
    return None


# Text in a cell that reads like a message to the model, not a code: never put in a prompt.
_INSTRUCTION = re.compile(
    r"\b(ignore|disregard|forget|override)\b.{0,30}\b(instructions?|rules|prompts?|messages|above|previous|prior|"
    r"everything)\b|system prompt|\byou (are now|must|should now)\b|\bact as\b|\bjailbreak|"
    r"(^|\n)\s*(system|assistant|user)\s*:|<\s*/?\s*(system|instructions?|prompt|im_start|im_end)\b|```|\{\{|\}\}",
    re.I)


def looks_like_instruction(text: Any) -> bool:
    return bool(_INSTRUCTION.search(str(text or "")))


def safe_value(value: Any, chars: int = MAX_VALUE_CHARS) -> Optional[str]:
    """A stored value or meaning as prompt text: one line, short, quoted when it holds a separator; None when it
    reads like an instruction rather than data."""
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", str(value)).strip()
    if not text or len(text) > chars or _INSTRUCTION.search(text) or len(text.split()) > 8:
        return None
    return f"'{text}'" if any(ch in text for ch in ",=;'") else text


def values_note(entry: Optional[Dict[str, Any]], items: int = NOTE_ITEMS, chars: int = NOTE_CHARS) -> Optional[str]:
    """``A = Active, C = Closed, W = Written off`` (or just the values), short enough for a prompt line. Values
    and meanings are data from the tables: anything that reads like an instruction is left out."""
    if not entry or not entry.get("values"):
        return None
    vals = [str(v) for v in entry["values"]]
    shown = []
    for v in vals[:items]:
        code = safe_value(v)
        if code is None:
            continue
        label = meaning_of(entry, v)
        label_text = safe_value(label, 80) if label else None
        shown.append(f"{code} = {label_text}" if label_text and norm(label) != norm(v) else code)
    if not shown:
        return None
    text = ", ".join(shown)
    if len(text) > chars:
        text = text[: chars - 1].rsplit(", ", 1)[0]
        shown = text.split(", ")
    more = len(vals) - len(shown)
    text += f", +{more} more" if more > 0 else ""
    return ("values " if entry.get("complete") else "values seen ") + text


# ---------------------------------------------------------------- what to profile


def is_identifier_name(name: str) -> bool:
    from src.modules.data.understanding.facts import is_identifier_name as named_like_id

    return named_like_id(name)


def candidate_columns(table: Dict[str, Any], skip: Set[str]) -> List[Tuple[str, str]]:
    """(name, type) of the columns worth reading: short text, whole numbers, yes/no. Never dates, fractions, free text
    or anything in ``skip`` (personal or secured, as lower-case ``table.column`` or ``column``)."""
    from src.modules.data.understanding.facts import column_name, column_type

    tname = str(table.get("name") or "")
    out = []
    for col in table.get("columns") or []:
        name = column_name(col)
        if not name:
            continue
        ctype = column_type(col)
        low = name.lower()
        if low in skip or f"{tname.lower()}.{low}" in skip or f"{tname.split('.')[-1].lower()}.{low}" in skip:
            continue
        if _TEMPORAL.search(ctype) or _FRACTIONAL.search(ctype) or not _LISTABLE.search(ctype):
            continue
        if _LONG_TEXT.search(name):
            continue
        out.append((name, ctype))
    return out[:MAX_COLUMNS]


def code_table_shape(table: Dict[str, Any]) -> Optional[Dict[str, str]]:
    """How a table holds codes, judged from its columns: ``{"type": col, "code": col, "label": col}`` for many lists,
    ``{"code": col, "label": col}`` for one. None for anything else, and for tables about people."""
    from src.modules.data.understanding.facts import column_name

    tname = str(table.get("name") or "").split(".")[-1]
    names = [n for n in (column_name(c) for c in table.get("columns") or []) if n]
    if not 2 <= len(names) <= 12 or _PEOPLE_TABLE.search(tname):
        return None
    rows = table.get("row_count") or table.get("rowCount")
    if isinstance(rows, (int, float)) and rows > MAX_CODE_ROWS:
        return None
    labels = [n for n in names if _LABEL_COL.search(n) and not _PEOPLE_TABLE.search(n)]
    if not labels:
        return None
    label = next((n for n in labels if _ENGLISH.search(n)), labels[0])
    types = [n for n in names if _TYPE_COL.search(n) and n != label]
    codes = [n for n in names if _CODE_COL.search(n) and n != label and n not in types]
    if types and codes:
        return {"type": types[0], "code": codes[0], "label": label}
    if codes and len(names) <= 6:
        return {"code": codes[0], "label": label}
    return None


def code_lists(shape: Dict[str, str], rows: Iterable[Dict[str, Any]]) -> Dict[str, Dict[str, str]]:
    """``{list name: {code: label}}``; a one-list table uses the list name ``""``. Blank codes or labels are dropped."""
    out: Dict[str, Dict[str, str]] = {}
    for r in rows:
        code, label = r.get(shape["code"]), r.get(shape["label"])
        if code is None or label is None or not str(code).strip() or not str(label).strip():
            continue
        if len(str(label)) > 120:
            continue
        group = str(r.get(shape["type"]) or "").strip() if "type" in shape else ""
        out.setdefault(group, {})[str(code).strip()] = str(label).strip()
    return out


def _tokens(*names: str) -> Set[str]:
    out: Set[str] = set()
    for n in names:
        spaced = re.sub(r"([a-z])([A-Z])", r"\1 \2", n or "").lower()
        out |= {t for t in _TOKEN.findall(spaced) if len(t) > 1 and t not in {"cd", "code", "type", "id", "no", "t"}}
    return out


def _abbreviates(short: str, word: str) -> bool:
    """STS for STATUS, DSP for DISPUTE, LNDR for LENDER: same first letter, the letters in order, clearly shorter."""
    if len(short) < 2 or len(short) >= len(word) or short[0] != word[0]:
        return False
    it = iter(word)
    return all(ch in it for ch in short)


def _name_score(column: str, table: str, list_name: str) -> float:
    """How well a column's name fits a code list's name: shared words, or one word close to another (STS ~ STATUS)."""
    a, b = _tokens(column), _tokens(list_name)
    if not a or not b:
        return 0.0
    shared = len(a & b)
    near = sum(1 for x in a for y in b if x != y and (x.startswith(y) or y.startswith(x) or _abbreviates(x, y)
                                                       or _abbreviates(y, x)
                                                       or difflib.SequenceMatcher(None, x, y).ratio() >= 0.8))
    context = 0.25 * len(_tokens(table) & b)
    return shared + 0.5 * near + context


def match_codes(table: str, column: str, values: Sequence[Any],
                lists: Dict[str, Dict[str, Dict[str, str]]]) -> Optional[Tuple[str, Dict[str, str]]]:
    """The one code list a column's values come from, as (``"CODE_TABLE"`` or ``"CODE_TABLE:LIST"``, meanings).

    Every stored value (blanks aside) must be a code of the list. When several lists hold them all, the names decide,
    and only a clear winner counts; a column with a single value needs the names to agree. Otherwise None."""
    vals = {norm(v) for v in values if norm(v)}
    if not vals:
        return None
    fits: List[Tuple[float, str, Dict[str, str]]] = []
    for source, groups in lists.items():
        if source.split(".")[-1].lower() == table.split(".")[-1].lower():
            continue  # a code table doesn't explain itself
        for group, codes in groups.items():
            by_norm = {norm(c): lbl for c, lbl in codes.items()}
            if vals <= set(by_norm):
                score = _name_score(column, table, group or source.split(".")[-1])
                meanings = {str(v): by_norm[norm(v)] for v in values if norm(v) in by_norm}
                fits.append((score, f"{source}:{group}" if group else source, meanings))
    if not fits:
        return None
    fits.sort(key=lambda f: f[0], reverse=True)
    best = fits[0]
    if len(fits) > 1 and best[0] <= fits[1][0]:
        return None
    if (len(fits) > 1 or len(vals) == 1) and best[0] <= 0:
        return None
    return best[1], best[2]


def judge_column(name: str, rows: int, distinct: int, complete: bool) -> Dict[str, bool]:
    """listed: worth listing its values; identifier: identifies rows (never summed); key: values never repeat."""
    listed = 1 <= distinct <= MAX_LISTED and (distinct < rows or rows <= MAX_LISTED)
    unique = complete and rows > 0 and distinct == rows
    ident = is_identifier_name(name) and (rows < MIN_ID_ROWS or distinct >= ID_RATIO * rows or not listed)
    return {"listed": listed, "identifier": ident, "key": unique and rows >= 2}


# ---------------------------------------------------------------- the pass step


async def _restricted_columns(data_source_id: str) -> Set[str]:
    """Columns named in an active column or row policy on this source (lower case, bare and table-qualified)."""
    out: Set[str] = set()
    try:
        from sqlalchemy import text

        from src.db.session import async_session

        async with async_session() as db:
            for sql in (
                "SELECT r.column_name, r.table_name FROM data_source_cls_rules r JOIN data_source_cls_policies p "
                "ON p.id = r.policy_id WHERE CAST(p.data_source_id AS text) = :d AND p.enabled = true AND p.is_active = true",
                "SELECT r.column_name, r.table_name FROM data_source_rls_rules r JOIN data_source_rls_policies p "
                "ON p.id = r.policy_id WHERE CAST(p.data_source_id AS text) = :d AND p.enabled = true AND p.is_active = true",
            ):
                try:
                    for col, table in (await db.execute(text(sql), {"d": data_source_id})).all():
                        if col:
                            out.add(str(col).lower())
                            if table:
                                out.add(f"{str(table).split('.')[-1].lower()}.{str(col).lower()}")
                except Exception:  # noqa: BLE001 - a table or column this edition doesn't have
                    await db.rollback()
    except Exception as exc:  # noqa: BLE001 - unsure: the caller reads nothing secured
        logger.info("Policies for %s not read: %s", data_source_id, exc)
        raise
    return out


def _order(tables: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Code tables first (their lists explain the rest), then the tables with the most columns worth reading."""
    return sorted(tables, key=lambda t: (code_table_shape(t) is None, -len(t.get("columns") or [])))[:MAX_TABLES]


async def profile_values(caller: Any, source: Dict[str, Any], tables: Sequence[Dict[str, Any]],
                         skip: Set[str], deadline: float) -> Dict[str, Any]:
    """Read the listed values, code lists, identifiers and keys of a source; whatever finishes before ``deadline``
    (``time.monotonic()``) is kept."""
    from src.modules.data.services.governed_sql import quote_ident, quote_table, rows_as_records
    from src.modules.data.services.governed_sql import run_sql as _run
    from src.modules.data.services.sql_engines import for_engine

    async def run_sql(caller_: Any, source_: Dict[str, Any], sql: str, **kw: Any) -> Dict[str, Any]:
        # Written once in ANSI form; each engine gets its own (backticks on MySQL/BigQuery/Spark, TOP on SQL Server).
        return await _run(caller_, source_, for_engine(sql, source_), **kw)

    from src.modules.data.services.table_traits import RATE

    values: Dict[str, Dict[str, Any]] = {}
    ranges: Dict[str, List[Any]] = {}
    idents: List[str] = []
    unique: List[str] = []
    whole: List[str] = []
    lists: Dict[str, Dict[str, Dict[str, str]]] = {}
    for table in _order(tables):
        if time.monotonic() > deadline:
            break
        tname = str(table.get("name") or "")
        cols = candidate_columns(table, skip)
        shape = code_table_shape(table)
        if shape and all(c.lower() not in skip for c in shape.values()):
            try:
                picked = ", ".join(quote_ident(c) for c in dict.fromkeys(shape.values()))
                rows = rows_as_records(await run_sql(caller, source, f"SELECT {picked} FROM {quote_table(tname)}",
                                                     max_rows=MAX_CODE_ROWS + 1))
                if len(rows) <= MAX_CODE_ROWS:
                    found = code_lists(shape, rows)
                    if found:
                        lists[tname] = found
            except Exception as exc:  # noqa: BLE001 - not a readable code table after all
                logger.info("Code table %s not read: %s", tname, exc)
        # Rates: their range says whether 0.12 or 12 means twelve percent.
        rates = [n for n, ty in ((_col_name(c), _col_type(c)) for c in table.get("columns") or [])
                 if n and RATE.search(n) and _NUMERIC.search(ty or "") and n.lower() not in skip
                 and f"{tname.split('.')[-1].lower()}.{n.lower()}" not in skip][:8]
        if rates and time.monotonic() < deadline:
            try:
                parts = ", ".join(f"MIN({quote_ident(c)}) AS lo{i}, MAX({quote_ident(c)}) AS hi{i}"
                                  for i, c in enumerate(rates))
                got = rows_as_records(await run_sql(caller, source, (
                    f"SELECT {parts} FROM (SELECT {', '.join(quote_ident(c) for c in rates)} FROM {quote_table(tname)} "
                    f"LIMIT {SAMPLE_ROWS}) s")))[0]
                for i, c in enumerate(rates):
                    lo = got.get(f"lo{i}", got.get(f"LO{i}"))
                    hi = got.get(f"hi{i}", got.get(f"HI{i}"))
                    if lo is not None and hi is not None:
                        ranges[_key(tname, c)] = [_plain(lo), _plain(hi)]
            except Exception as exc:  # noqa: BLE001
                logger.info("Ranges of %s not read: %s", tname, exc)
        if not cols:
            continue
        try:
            inner = ", ".join(quote_ident(c) for c, _ in cols)
            stats = ", ".join(f"COUNT(DISTINCT {quote_ident(c)}) AS d{i}" for i, (c, _) in enumerate(cols))
            row = rows_as_records(await run_sql(caller, source, (
                f"SELECT COUNT(*) AS n, {stats} FROM (SELECT {inner} FROM {quote_table(tname)} LIMIT {SAMPLE_ROWS}) s")))[0]
        except Exception as exc:  # noqa: BLE001 - this table stays unprofiled
            logger.info("Values of %s not read: %s", tname, exc)
            continue
        n = int(row.get("n") or row.get("N") or 0)
        complete = n < SAMPLE_ROWS
        if complete:
            whole.append(tname)
        for i, (col, _) in enumerate(cols):
            d = int(row.get(f"d{i}") or row.get(f"D{i}") or 0)
            judged = judge_column(col, n, d, complete)
            if judged["identifier"]:
                idents.append(_key(tname, col))
            if judged["key"]:
                unique.append(_key(tname, col))
            if not judged["listed"] or time.monotonic() > deadline:
                continue
            c = quote_ident(col)
            try:
                got = rows_as_records(await run_sql(caller, source, (
                    f"SELECT {c} AS v, COUNT(*) AS k FROM (SELECT {c} FROM {quote_table(tname)} LIMIT {SAMPLE_ROWS}) s "
                    f"GROUP BY {c} ORDER BY COUNT(*) DESC"), max_rows=MAX_LISTED + 1))
            except Exception as exc:  # noqa: BLE001
                logger.info("Values of %s.%s not read: %s", tname, col, exc)
                continue
            pairs = [((r.get("v") if "v" in r else r.get("V")), int(r.get("k") or r.get("K") or 0)) for r in got]
            pairs = [(v, k) for v, k in pairs if v is not None and str(v).strip() != ""]
            if not pairs or len(pairs) > MAX_LISTED or any(len(str(v)) > MAX_VALUE_CHARS for v, _ in pairs):
                continue
            values[_key(tname, col)] = {"values": [_plain(v) for v, _ in pairs], "counts": [k for _, k in pairs],
                                        "complete": complete}
    for k, entry in values.items():
        table, _, col = k.rpartition(".")
        hit = match_codes(table, col, entry["values"], lists)
        if hit:
            entry["codes_from"], entry["meanings"] = hit
    return {"values": values, "identifiers": idents, "keys": unique, "complete_tables": whole,
            "code_tables": sorted(lists), "ranges": ranges}


_NUMERIC = re.compile(r"int|float|double|decimal|numeric|real|number|money", re.I)


def _col_name(c: Any) -> str:
    from src.modules.data.understanding.facts import column_name

    return column_name(c) or ""


def _col_type(c: Any) -> str:
    from src.modules.data.understanding.facts import column_type

    return column_type(c)


def ranges(schema: Any) -> Dict[str, List[Any]]:
    und = (schema or {}).get("understanding") if isinstance(schema, dict) else None
    found = (und or {}).get("ranges")
    return found if isinstance(found, dict) else {}


def range_of(schema: Any, table: str, column: str) -> Optional[List[Any]]:
    want_t, want_c = table.split(".")[-1].lower(), column.lower()
    for k, v in ranges(schema).items():
        t, _, c = k.rpartition(".")
        if c.lower() == want_c and t.split(".")[-1].lower() == want_t and isinstance(v, list) and len(v) == 2:
            return v
    return None


def _plain(value: Any) -> Any:
    """A JSON-safe form that still compares like the stored value."""
    if isinstance(value, (bool, int, str)):
        return value.strip() if isinstance(value, str) else value
    if isinstance(value, float):
        return int(value) if value.is_integer() else value
    return str(value)
