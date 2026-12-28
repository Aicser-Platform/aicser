import type { DashboardParameter, ParameterValues } from '@/types/dashboard';

const ID = /^[A-Za-z_]\w{0,63}$/;
const TYPES = new Set(['text', 'number', 'date']);

function asList(value: unknown): Array<string | number> {
  if (value == null || value === '') return [];
  const list = Array.isArray(value) ? value : [value];
  return list.filter((v): v is string | number => typeof v === 'string' || typeof v === 'number');
}

/** The dashboard's parameters from its config, malformed entries left out. */
export function readParameters(config: unknown): DashboardParameter[] {
  const raw = (config as { parameters?: unknown } | null | undefined)?.parameters;
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DashboardParameter[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const id = typeof p.id === 'string' ? p.id.trim() : '';
    if (!ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const type = TYPES.has(String(p.type)) ? (p.type as DashboardParameter['type']) : 'text';
    out.push({
      ...(p as object),
      id,
      type,
      label: typeof p.label === 'string' && p.label.trim() ? p.label.trim() : id,
      multi: p.multi === true,
      options_from_data: p.options_from_data === true || !!p.options_sql,
      options: Array.isArray(p.options) ? asList(p.options) : undefined,
      default: asList(p.default),
    } as DashboardParameter);
  }
  return out;
}

export function defaultParameterValues(params: DashboardParameter[]): ParameterValues {
  return Object.fromEntries(params.map((p) => [p.id, asList(p.default)]));
}

/** The values to show: each picked value where there is one, else the parameter's default. */
export function effectiveParameterValues(params: DashboardParameter[], picked: ParameterValues): ParameterValues {
  return Object.fromEntries(params.map((p) => [p.id, p.id in picked ? asList(picked[p.id]) : asList(p.default)]));
}

/** For the address: only the values that differ from the defaults, or null when none do. */
export function encodeParametersParam(params: DashboardParameter[], picked: ParameterValues): string | null {
  const changed: ParameterValues = {};
  for (const p of params) {
    if (!(p.id in picked)) continue;
    const value = asList(picked[p.id]);
    if (JSON.stringify(value) !== JSON.stringify(asList(p.default))) changed[p.id] = value;
  }
  return Object.keys(changed).length ? JSON.stringify(changed) : null;
}

export function decodeParametersParam(raw: string | null | undefined): ParameterValues {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw.trim().startsWith('{') ? raw : decodeURIComponent(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: ParameterValues = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (ID.test(key)) out[key] = asList(value);
    }
    return out;
  } catch {
    return {};
  }
}

const MARK = /\{\{\s*(\w+)\s*(?::[\s\S]*?)?\}\}/g;

/** The parameter ids a widget's SQL uses. */
export function widgetParameterIds(chartOptions: Record<string, unknown> | undefined): string[] {
  const sql = [chartOptions?.filter_sql, chartOptions?.sample_sql].find((s) => typeof s === 'string' && s.includes('{{'));
  if (typeof sql !== 'string') return [];
  return [...new Set([...sql.matchAll(MARK)].map((m) => m[1]))];
}

export type ParameterProblem = { kind: 'name' | 'duplicate' | 'range' | 'default'; label: string };

/** What a parameter list needs before it can be saved (the server checks the same). */
export function parameterProblems(params: DashboardParameter[]): ParameterProblem[] {
  const problems: ParameterProblem[] = [];
  const seen = new Set<string>();
  for (const p of params) {
    const id = (p.id || '').trim();
    const label = p.label || id;
    if (!ID.test(id)) {
      problems.push({ kind: 'name', label: id });
      continue;
    }
    if (seen.has(id)) problems.push({ kind: 'duplicate', label: id });
    seen.add(id);
    if (p.type === 'number' && p.min != null && p.max != null && p.min > p.max) problems.push({ kind: 'range', label });
    const choices = p.options?.map(String);
    if (choices?.length && !p.options_sql && asList(p.default).some((v) => !choices.includes(String(v)))) {
      problems.push({ kind: 'default', label });
    }
  }
  return problems;
}
