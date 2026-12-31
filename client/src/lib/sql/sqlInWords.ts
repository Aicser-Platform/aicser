/**
 * A query read back in plain words: what it works out, per what, from where, filtered on what, in what order.
 * Pure and best-effort: a query it can't follow gives null, and the SQL itself stays one click away.
 */

export type SqlMeasure =
  | { kind: 'sum' | 'avg' | 'min' | 'max' | 'count' | 'count_distinct'; column: string }
  | { kind: 'count_rows' }
  | { kind: 'named'; column: string };

export type SqlWords = {
  measures: SqlMeasure[];
  columns: string[];
  everyColumn: boolean;
  groups: string[];
  tables: string[];
  filters: string[];
  order: { column: string; desc: boolean } | null;
  limit: number | null;
};

const CLAUSES = ['from', 'where', 'group by', 'having', 'order by', 'limit', 'offset', 'union', 'qualify', 'window'];

/** The query with comments and string contents taken out, so keywords inside them are not read. */
function cleaned(sql: string) {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Paren depth at each character, so only the outer query's clauses are read. */
function depths(sql: string) {
  const out: number[] = [];
  let depth = 0;
  for (const ch of sql) {
    if (ch === '(') depth += 1;
    out.push(depth);
    if (ch === ')') depth = Math.max(0, depth - 1);
  }
  return out;
}

function topLevelIndex(sql: string, depth: number[], word: string, from = 0) {
  const re = new RegExp(`\\b${word.replace(' ', '\\s+')}\\b`, 'gi');
  re.lastIndex = from;
  for (let m = re.exec(sql); m; m = re.exec(sql)) {
    if (depth[m.index] === 0) return m.index;
  }
  return -1;
}

function splitTopLevel(text: string) {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

const bare = (name: string) => name.replace(/["`[\]]/g, '').split('.').pop() ?? name;
const words = (name: string) => bare(name).replace(/_/g, ' ').trim();

function measureOf(item: string): SqlMeasure | { column: string } | null {
  const aliased = /^(.*\S)\s+(?:as\s+)?("?\w+"?)$/i.exec(item);
  const hasAlias = !!aliased && !/^(end|asc|desc|null)$/i.test(bare(aliased[2]));
  const body = hasAlias && aliased ? aliased[1].trim() : item;
  const name = hasAlias && aliased ? words(aliased[2]) : null;
  const agg = /^(sum|avg|average|min|max|count)\s*\(\s*(distinct\s+)?([^)]*)\)$/i.exec(body);
  if (agg) {
    if (name) return { kind: 'named', column: name };
    const fn = agg[1].toLowerCase();
    const arg = agg[3].trim();
    if (fn === 'count' && (arg === '*' || arg === '1' || !arg)) return { kind: 'count_rows' };
    const column = words(arg);
    if (!/^[\w\s.]+$/.test(column)) return null;
    if (fn === 'count') return { kind: agg[2] ? 'count_distinct' : 'count', column };
    return { kind: fn === 'average' ? 'avg' : (fn as 'sum' | 'avg' | 'min' | 'max'), column };
  }
  if (/\b(sum|avg|count|min|max)\s*\(/i.test(body)) return name ? { kind: 'named', column: name } : null;
  if (/^[\w".]+$/.test(body)) return { column: name ?? words(body) };
  return name ? { column: name } : null;
}

export function sqlInWords(sql: string | null | undefined): SqlWords | null {
  if (!sql) return null;
  let text = cleaned(sql).replace(/;\s*$/, '');
  if (!/^(with|select)\b/i.test(text)) return null;
  let depth = depths(text);
  // A WITH query: read its last SELECT, the one whose rows come back.
  if (/^with\b/i.test(text)) {
    let last = -1;
    for (let i = topLevelIndex(text, depth, 'select'); i >= 0; i = topLevelIndex(text, depth, 'select', i + 1)) last = i;
    if (last < 0) return null;
    text = text.slice(last);
    depth = depths(text);
  }
  const at = Object.fromEntries(CLAUSES.map((c) => [c, topLevelIndex(text, depth, c)])) as Record<string, number>;
  const end = (start: number) => {
    const later = Object.values(at).filter((i) => i > start);
    return later.length ? Math.min(...later) : text.length;
  };
  const clause = (name: string) => (at[name] >= 0 ? text.slice(at[name] + name.length, end(at[name])).trim() : '');

  const selectList = text.slice(6, at.from >= 0 ? at.from : end(0)).replace(/^\s*(distinct|all)\b/i, '').trim();
  const measures: SqlMeasure[] = [];
  const columns: string[] = [];
  let everyColumn = false;
  for (const item of splitTopLevel(selectList)) {
    if (/^(\w+\.)?\*$/.test(item)) {
      everyColumn = true;
      continue;
    }
    const read = measureOf(item);
    if (!read) continue;
    if ('kind' in read) measures.push(read);
    else columns.push(read.column);
  }

  const from = clause('from');
  const tables = [...new Set([...` ${from}`.matchAll(/(?:^\s|,\s*|\bjoin\s+)((?:"?\w+"?\.)*"?\w+"?)/gi)]
    .map((m) => words(m[1]))
    .filter((name) => name && !/^(select|lateral|unnest|on|as|left|right|inner|outer|full|cross)$/i.test(name)))];

  const groups = clause('group by') ? splitTopLevel(clause('group by')).filter((g) => !/^\d+$/.test(g)).map(words) : [];
  const filterText = clause('where');
  const filters = [...new Set([...filterText.matchAll(/((?:"?\w+"?\.)?"?\w+"?)\s*(?:=|<>|!=|<=|>=|<|>|\bnot\s+in\b|\bin\b|\bnot\s+like\b|\blike\b|\bilike\b|\bbetween\b|\bis\b)/gi)]
    .map((m) => words(m[1]))
    .filter((name) => name && !/^(and|or|not|''|\d+)$/i.test(name)))];

  const orderText = clause('order by');
  let order: SqlWords['order'] = null;
  if (orderText) {
    const first = splitTopLevel(orderText)[0] ?? '';
    const m = /^(.*?)(?:\s+(asc|desc))?(?:\s+nulls\s+(?:first|last))?$/i.exec(first);
    const target = (m?.[1] ?? '').trim();
    const position = /^\d+$/.test(target) ? Number(target) : null;
    const items = splitTopLevel(selectList);
    const named = position && items[position - 1] ? measureOf(items[position - 1]) : measureOf(target);
    const column: string | null = named && 'column' in named ? named.column : null;
    if (column) order = { column, desc: (m?.[2] ?? '').toLowerCase() === 'desc' };
  }
  const limitMatch = /^(\d+)/.exec(clause('limit'));
  const limit = limitMatch ? Number(limitMatch[1]) : null;

  if (!measures.length && !columns.length && !everyColumn) return null;
  return { measures, columns, everyColumn, groups, tables, filters, order, limit };
}
