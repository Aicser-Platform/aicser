import type { MetricSuggestion } from '@/api/semanticStudio';
import { columnRef } from '@/lib/semantic/refs';

// One list of suggestions to review, whatever found them (the schema draft, AI, an industry pack): nothing that is
// already defined, by name or by the same expression under another name, and nothing twice.

interface Defined {
  name: string;
  expression: string;
}

export interface Join {
  from_table: string;
  from_column: string;
  to_table: string;
  to_column: string;
  to_data_source_id?: string | null;
}

/** A modelled join as seen from `host`: one saved on the other connection, pointing back, is turned around. */
export function fromHost(host: string, j: Join & { data_source_id?: string | null }): Join {
  const owner = j.data_source_id ?? host;
  if (owner === host) return j.to_data_source_id === host ? { ...j, to_data_source_id: null } : j;
  if (j.to_data_source_id && j.to_data_source_id !== host) return j;
  return {
    from_table: j.to_table,
    from_column: j.to_column,
    to_table: j.from_table,
    to_column: j.from_column,
    to_data_source_id: owner,
  };
}

/** An expression's identity: case, spaces and quoting don't make it a different definition. */
export function sameExpression(expression: string): string {
  return expression.replace(/["`\s]/g, '').toLowerCase();
}

/** Candidates not defined yet, first one wins among equals; keeps their order. */
export function freshDefinitions<T extends Defined>(candidates: T[], existing: Defined[]): T[] {
  const names = new Set(existing.map((d) => d.name.toLowerCase()));
  const expressions = new Set(existing.map((d) => sameExpression(d.expression)).filter(Boolean));
  const out: T[] = [];
  for (const c of candidates) {
    const name = c.name.toLowerCase();
    const expression = sameExpression(c.expression);
    if (!expression || names.has(name) || expressions.has(expression)) continue;
    names.add(name);
    expressions.add(expression);
    out.push(c);
  }
  return out;
}

/** A join's identity either way round: a→b and b→a join the same tables. */
export function joinKey(j: Join): string {
  const peer = j.to_data_source_id ?? '';
  const a = `${j.from_table}.${j.from_column}`.toLowerCase();
  const b = `${j.to_table}.${j.to_column}`.toLowerCase();
  return `${peer}|${a < b ? `${a}|${b}` : `${b}|${a}`}`;
}

/** Joins not modelled yet, in either direction, and each once. */
export function freshJoins<T extends Join>(candidates: T[], existing: Join[]): T[] {
  const seen = new Set(existing.map(joinKey));
  return candidates.filter((c) => {
    const key = joinKey(c);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const NUMBER = /int|float|double|decimal|numeric|real|number/i;

/** Pack measures are column names: the ones this table has become SUM drafts. */
export function packSuggestions(
  measures: string[],
  table: { name: string; columns: { name: string; type: string }[] },
  taken: string[]
): MetricSuggestion[] {
  const wanted = new Set(measures.map((m) => m.toLowerCase()));
  return table.columns
    .filter((c) => wanted.has(c.name.toLowerCase()) && NUMBER.test(c.type))
    .map((c) => ({
      name: `total_${c.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')}`,
      title: `Total ${c.name.replace(/_/g, ' ')}`,
      expression: `SUM(${columnRef(table.name, c.name)})`,
    }))
    .filter((s) => !taken.includes(s.name));
}
