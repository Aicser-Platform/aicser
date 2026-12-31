'use client';

/** When Aicser may write to you unasked, and which kinds of note you'd rather not get. Quiet hours follow your own
 * timezone; anything that needs you now (a failure, a decision waiting) still reaches you. Saved as you change it. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Switch } from '@/components/aicser-ui/switch';
import { fetchApi } from '@/utils/api';
import { notify } from '@/lib/ui/notify';

export type Attention = { quiet_hours: [number, number]; muted: string[]; mutable: string[]; timezone: string | null };
const KEY = ['attention-settings'];
const PATH = 'users/settings/notifications/attention';
const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** "21:00" in the person's own clock style. */
export function hourLabel(h: number, locale?: string): string {
  return new Date(2000, 0, 1, h).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

export function QuietHours() {
  const t = useTranslations('settings');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => fetchApi<Attention>(PATH), retry: false });
  if (!q.data) return null;
  const a = q.data;
  const [start, end] = a.quiet_hours;
  const on = start !== end;
  const save = async (body: { quiet_hours?: [number, number]; muted?: string[] }) => {
    const before = qc.getQueryData<Attention>(KEY);
    qc.setQueryData<Attention>(KEY, { ...a, ...body });
    try {
      qc.setQueryData(KEY, await fetchApi<Attention>(PATH, { method: 'PUT', body: JSON.stringify(body) }));
    } catch {
      qc.setQueryData(KEY, before);
      notify.error(t('notif_quiet_failed'));
    }
  };
  return (
    <Card>
      <CardContent className="flex flex-col gap-2">
        <div className="flex flex-col gap-1.5 pt-1">
          <label className="flex items-center justify-between gap-3 text-sm font-medium">
            {t('notif_quiet_title')}
            <Switch
              checked={on}
              aria-label={t('notif_quiet_title')}
              onCheckedChange={(v) => void save({ quiet_hours: v ? [21, 7] : [0, 0] })}
            />
          </label>
          <p className="m-0 text-xs text-muted-foreground">{t('notif_quiet_desc')}</p>
          {on ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <NativeSelect
                className="w-32"
                aria-label={t('notif_quiet_from')}
                value={String(start)}
                onChange={(e) => void save({ quiet_hours: [Number(e.target.value), end] })}
              >
                {HOURS.filter((h) => h !== end).map((h) => (
                  <NativeSelectOption key={h} value={String(h)}>
                    {hourLabel(h)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <span className="text-muted-foreground">{t('notif_quiet_to')}</span>
              <NativeSelect
                className="w-32"
                aria-label={t('notif_quiet_until')}
                value={String(end)}
                onChange={(e) => void save({ quiet_hours: [start, Number(e.target.value)] })}
              >
                {HOURS.filter((h) => h !== start).map((h) => (
                  <NativeSelectOption key={h} value={String(h)}>
                    {hourLabel(h)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {a.timezone ? (
                <span className="text-xs text-muted-foreground">{a.timezone.replace(/_/g, ' ')}</span>
              ) : null}
            </div>
          ) : null}
        </div>
        {a.mutable.length ? (
          <div className="flex flex-col gap-1.5 pt-1">
            <span className="text-sm font-medium">{t('notif_kinds_title')}</span>
            {a.mutable.map((kind) => (
              <label key={kind} className="flex items-center justify-between gap-3 text-sm">
                <span className="flex flex-col">
                  {t(`notif_kind_${kind}`)}
                  <span className="text-xs text-muted-foreground">{t(`notif_kind_${kind}_desc`)}</span>
                </span>
                <Switch
                  checked={!a.muted.includes(kind)}
                  aria-label={t(`notif_kind_${kind}`)}
                  onCheckedChange={(v) =>
                    void save({ muted: v ? a.muted.filter((m) => m !== kind) : [...a.muted, kind] })
                  }
                />
              </label>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
