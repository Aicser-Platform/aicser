import { z } from 'zod';
import { fetchApi } from '@/utils/api';

/** What Aicser understood about a connection (server: data/understanding), worked out in the background when
 * data arrives or changes. Every part is optional: a step that didn't run is simply absent. */
const JoinSchema = z.looseObject({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  across: z.boolean().catch(false),
  match_rate: z.number().nullish(),
  to_unique: z.boolean().nullish(),
  kept_off: z.boolean().nullish(),
  active: z.boolean().catch(true),
});

const CheckSchema = z.looseObject({
  table: z.string(),
  check: z.string(),
  column: z.string().nullish(),
  params: z.record(z.string(), z.unknown()).catch({}),
});

const ChangesSchema = z.looseObject({
  tables_added: z.array(z.string()).catch([]),
  tables_removed: z.array(z.string()).catch([]),
  columns_added: z.array(z.string()).catch([]),
  columns_removed: z.array(z.string()).catch([]),
  counts: z.record(z.string(), z.number()).catch({}),
  metrics_affected: z.array(z.string()).catch([]),
});

export const UnderstandingSchema = z.looseObject({
  status: z.enum(['working', 'ready', 'failed']).nullish(),
  reason: z.string().nullish(),
  finished_at: z.string().nullish(),
  found: z.looseObject({ tables: z.number(), columns: z.number() }).nullish(),
  roles_guessed: z.number().nullish(),
  personal: z.array(z.string()).catch([]),
  personal_count: z.number().nullish(),
  inherited: z.looseObject({ from: z.string().nullish(), columns: z.number(), personal: z.number().catch(0) }).nullish(),
  joins: z.array(JoinSchema).catch([]),
  model: z.looseObject({ metrics: z.number(), dimensions: z.number() }).nullish(),
  descriptions: z.record(z.string(), z.string()).catch({}),
  checks: z.array(CheckSchema).catch([]),
  changes: ChangesSchema.nullish(),
});

export type Understanding = z.infer<typeof UnderstandingSchema>;
export type SuggestedCheck = z.infer<typeof CheckSchema>;

const ResponseSchema = z.looseObject({ understanding: UnderstandingSchema.catch({} as Understanding), can_edit: z.boolean().catch(false) });

const base = (id: string) => `data/data-sources/${encodeURIComponent(id)}/understanding`;

export async function getUnderstanding(id: string): Promise<{ understanding: Understanding; can_edit: boolean }> {
  return ResponseSchema.parse(await fetchApi(base(id)));
}

export async function runUnderstanding(id: string): Promise<void> {
  await fetchApi(`${base(id)}/run`, { method: 'POST' });
}

export interface AcceptInput {
  descriptions?: string[];
  dismiss_descriptions?: boolean;
  checks_done?: number[];
  dismiss_checks?: boolean;
  changes_seen?: boolean;
}

export async function acceptUnderstanding(id: string, body: AcceptInput): Promise<{ accepted: number }> {
  return z.looseObject({ accepted: z.number().catch(0) }).parse(
    await fetchApi(`${base(id)}/accept`, { method: 'POST', body: JSON.stringify(body) }),
  );
}

/** Adds a suggested check through the catalog's own endpoint (its editor rule applies). */
export async function addSuggestedCheck(id: string, c: SuggestedCheck): Promise<void> {
  await fetchApi('/api/catalog/quality/tests', {
    method: 'POST',
    body: JSON.stringify({ data_source_id: id, table: c.table, column: c.column ?? null, check: c.check, params: c.params, schedule: 'daily' }),
  });
}
