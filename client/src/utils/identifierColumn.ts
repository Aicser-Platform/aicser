/**
 * Columns that name a record (AGR_ID, account_no, customerId) rather than measure something: they are counted, never
 * added up. The same rule as the server's `is_identifier_name` (data/understanding/facts.py).
 */
const ID_NAMES =
  /^(id|uuid|guid|key|pk|acct|acc|account|ref|sku)$|(_|^)(id|key|pk|no|nbr|num|number|acct|acc|account|ref|uuid|guid|sku|seq)$/i;
const MEASURE_ENDS =
  /(^|_)(amt|amount|bal|balance|value|val|price|cost|fee|total|sum|qty|quantity|count|cnt|rate|pct|percent|income|revenue|sales|salary|limit|principal|interest|days|age|score)$/i;

export function isIdentifierColumn(name?: unknown): boolean {
  const bare =
    String(name ?? '')
      .split('.')
      .pop() ?? '';
  const n = bare
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_');
  return Boolean(n) && !MEASURE_ENDS.test(n) && ID_NAMES.test(n);
}

/** SUM(x) or AVG(x) of one plain column, quoted or not, with or without its table. */
const ADDED_UP =
  /\b(?:sum|avg)\s*\(\s*((?:(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|\w+)\s*\.\s*)*(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|(\w+)))\s*\)/gi;

/** Identifier columns this SQL adds up. `known` are identifiers found in the data ("T03_AGRMT.ACCT"). */
export function summedIdentifiers(sql: string, known: string[] = []): string[] {
  const listed = new Set(known.map((k) => (k.split('.').pop() ?? k).toLowerCase()));
  const found = new Map<string, string>();
  for (const m of sql.matchAll(ADDED_UP)) {
    const column = m[2] ?? m[3] ?? m[4] ?? m[5] ?? '';
    if (isIdentifierColumn(column) || listed.has(column.toLowerCase())) found.set(column.toLowerCase(), column);
  }
  return [...found.values()];
}

/** A title like "Total AGR_ID" or sum_agr_id, right after the column it was given to. */
const TOTAL_TITLE =
  /^(\s+as\s+)("(?:sum|total|avg|average|mean)(?![a-z])[^"]*"|(?:sum|total|avg|average|mean)(?![a-z])\w*)/i;

/** The same SQL counting the distinct values of those columns instead, no longer titled a total. */
export function countIdentifiers(sql: string, columns: string[]): string {
  const wanted = new Set(columns.map((c) => c.toLowerCase()));
  let out = '';
  let at = 0;
  for (const m of sql.matchAll(ADDED_UP)) {
    const column = m[2] ?? m[3] ?? m[4] ?? m[5] ?? '';
    if (!wanted.has(column.toLowerCase())) continue;
    out += `${sql.slice(at, m.index)}COUNT(DISTINCT ${m[1]})`;
    at = m.index + m[0].length;
    const title = TOTAL_TITLE.exec(sql.slice(at));
    // Kept when the query refers to it elsewhere (ORDER BY, an outer query).
    const bare = title?.[2].replace(/"/g, '').toLowerCase();
    if (title && bare && sql.toLowerCase().split(bare).length === 2) {
      out += `${title[1]}"count_${column}"`;
      at += title[0].length;
    }
  }
  return out + sql.slice(at);
}
