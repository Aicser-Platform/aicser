'use client';

/** Where alerts, reminders and tasks that need you reach you besides the inbox: the chat apps you use Aicser in.
 * An app appears once you've written to Aicser there (or linked Telegram). Hidden where the server has no Agent. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Switch } from '@/components/aicser-ui/switch';
import { fetchApi } from '@/utils/api';
import { notify } from '@/lib/ui/notify';

type Reach = { linked: string[]; on: string[]; chosen: string[] | null };
const NAMES: Record<string, string> = { telegram: 'Telegram', slack: 'Slack', teams: 'Microsoft Teams' };

export function ChatAppsReach() {
  const t = useTranslations('settings');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['agent-reach'], queryFn: () => fetchApi<Reach>('api/agent/reach'), retry: false });
  if (!q.data) return null;
  const { linked, on } = q.data;
  const set = async (app: string, enabled: boolean) => {
    const next = enabled ? [...on, app] : on.filter((x) => x !== app);
    try {
      qc.setQueryData(['agent-reach'], await fetchApi<Reach>('api/agent/reach', { method: 'PUT', body: JSON.stringify({ on: next }) }));
    } catch {
      notify.error(t('notif_reach_failed'));
    }
  };
  return (
    <div className="flex flex-col gap-1.5 pt-2">
      <span className="text-sm font-medium">{t('notif_reach_title')}</span>
      {linked.length === 0 ? (
        <p className="m-0 text-xs text-muted-foreground">{t('notif_reach_none')}</p>
      ) : (
        linked.map((app) => (
          <label key={app} className="flex items-center justify-between gap-3 text-sm">
            {NAMES[app] ?? app}
            <Switch checked={on.includes(app)} onCheckedChange={(v) => void set(app, v)} aria-label={NAMES[app] ?? app} />
          </label>
        ))
      )}
    </div>
  );
}
