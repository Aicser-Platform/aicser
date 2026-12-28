import { z } from 'zod';
import { fetchApi } from '@/utils/api';
import type { ScheduleRule } from '@/lib/schedule/rule';

/** A data source's own refresh (server: data/refresh_schedule): when it runs, the moving date window its widgets
 * read as {{window_start}} / {{window_end}}, and how the last run went. */
export const RefreshSettingsSchema = z.looseObject({
  data_source_id: z.string(),
  rule: z.record(z.string(), z.unknown()).nullish(),
  window_days: z.number().nullish(),
  window: z.looseObject({ start: z.string(), end: z.string() }).nullish(),
  notify: z.boolean().catch(true),
  enabled: z.boolean().catch(false),
  next_run_at: z.string().nullish(),
  last_run_at: z.string().nullish(),
  last_success_at: z.string().nullish(),
  status: z.string().catch('idle'),
  failures: z.number().catch(0),
  stale: z.boolean().catch(false),
  can_edit: z.boolean().catch(false),
});
export type RefreshSettings = z.infer<typeof RefreshSettingsSchema>;

const RunSchema = z.looseObject({
  queued: z.boolean().catch(false),
  running: z.boolean().catch(false),
  success: z.boolean().optional(),
  reason: z.string().optional(),
});

const base = (id: string) => `data/data-sources/${encodeURIComponent(id)}/refresh`;

export async function getRefreshSettings(id: string): Promise<RefreshSettings> {
  return RefreshSettingsSchema.parse(await fetchApi(base(id)));
}

export async function saveRefreshSettings(id: string, body: {
  rule: ScheduleRule | null; window_days: number | null; notify: boolean; enabled: boolean;
}): Promise<RefreshSettings> {
  return RefreshSettingsSchema.parse(await fetchApi(base(id), { method: 'PUT', body: JSON.stringify(body) }));
}

export async function runRefresh(id: string): Promise<z.infer<typeof RunSchema>> {
  return RunSchema.parse(await fetchApi(`${base(id)}/run`, { method: 'POST' }));
}
