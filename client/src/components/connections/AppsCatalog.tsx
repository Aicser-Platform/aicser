'use client';

/**
 * Connections › Apps: the apps people connect with their own sign-in (the vendor's MCP server, an Aicser
 * connector, or the self-hosted app gateway). A connected app's tools join Ask and the Agent; anything that can
 * change something in the app asks first. Admins can also connect an app for everyone in the organization.
 * Enterprise (GET /api/connections/apps); renders nothing where that isn't available.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';

export interface AppConnectionInfo {
  id: string;
  status: string;
  tools: number;
  last_error?: string | null;
}

export interface CatalogApp {
  id: string;
  name: string;
  category: string;
  description: string;
  origin: 'mcp' | 'builtin' | 'gateway';
  url?: string | null;
  can?: string[];
  /** The app's logo (a path on this site, or an https address for gateway apps). */
  logo?: string | null;
  personal?: AppConnectionInfo | null;
  organization?: AppConnectionInfo | null;
}

interface AppsListing {
  apps: CatalogApp[];
  connected: number;
  can_manage_organization: boolean;
  gateway: { configured: boolean; apps: CatalogApp[]; connections?: { service: string; name: string }[] };
}

export const APP_CATEGORIES = ['productivity', 'communication', 'files', 'crm', 'finance', 'design', 'code', 'commerce', 'other'] as const;

/** Apps matching the words typed and the category picked (name, description and category all count). */
export function filterApps(apps: CatalogApp[], query: string, category: string): CatalogApp[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return apps.filter((a) =>
    (category === 'all' || a.category === category)
    && words.every((w) => `${a.name} ${a.description} ${a.category}`.toLowerCase().includes(w)));
}

/** The app's own logo on a white tile (logos are drawn for light backgrounds); its initial when there is none. */
export function AppLogo({ app }: { app: Pick<CatalogApp, 'name' | 'logo'> }) {
  const [broken, setBroken] = useState(false);
  if (!app.logo || broken) {
    return (
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-sm font-semibold" aria-hidden>
        {app.name.slice(0, 1)}
      </span>
    );
  }
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-white" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/no-noninteractive-element-interactions -- small static logos; onError is a load event */}
      <img src={app.logo} alt="" width={20} height={20} loading="lazy" className="size-5 object-contain" onError={() => setBroken(true)} />
    </span>
  );
}

export function AppsCatalog() {
  const t = useTranslations('connections_apps');
  const router = useRouter();
  const params = useSearchParams();
  const [data, setData] = useState<AppsListing | null>(null);
  const [missing, setMissing] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await fetchApi<AppsListing>('connections/apps'));
    } catch {
      setMissing(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // Back from an app's sign-in page.
  useEffect(() => {
    const connected = params?.get('connected');
    const error = params?.get('error');
    if (connected) notify.success(t('connected', { app: connected }));
    if (error) notify.error(error);
    if (connected || error) router.replace('/data?tab=apps', { scroll: false });
  }, [params, router, t]);

  const all = useMemo(() => [...(data?.apps ?? []), ...(data?.gateway.apps ?? [])], [data]);
  const shown = useMemo(() => filterApps(all, query, category), [all, query, category]);
  const gatewayConnected = new Set((data?.gateway.connections ?? []).map((c) => `oc:${c.service}`));

  if (missing) return <Alert title={t('unavailable')} />;
  if (!data) return <div className="flex justify-center p-8"><Spinner /></div>;

  const connect = async (app: CatalogApp, forOrganization = false) => {
    if (app.origin === 'builtin' && app.url) {
      router.push(app.url);
      return;
    }
    setBusy(app.id);
    try {
      const out = await fetchApi<{ authorize_url: string }>(`connections/apps/${encodeURIComponent(app.id)}/connect`, {
        method: 'POST',
        body: JSON.stringify({ for_organization: forOrganization }),
      });
      if (app.origin === 'gateway') {
        // The gateway's sign-in page opens beside Aicser; come back and the app shows as connected.
        window.open(out.authorize_url, '_blank', 'noopener');
        notify.info(t('gateway_opened'));
      } else {
        window.location.assign(out.authorize_url);
      }
    } catch (error) {
      notify.error(error instanceof Error ? error.message : t('connect_failed'));
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async (conn: AppConnectionInfo) => {
    try {
      await fetchApi(`connections/apps/connections/${encodeURIComponent(conn.id)}`, { method: 'DELETE' });
      void load();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : t('connect_failed'));
    }
  };

  const categories = ['all', ...APP_CATEGORIES.filter((c) => all.some((a) => a.category === c))];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input className="pl-8" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('search')} aria-label={t('search')} />
        </div>
        <span className="text-sm text-muted-foreground">{t('connected_count', { count: data.connected })}</span>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('categories')}>
        {categories.map((c) => (
          <Button key={c} size="sm" variant={category === c ? 'default' : 'outline'} className="rounded-full" onClick={() => setCategory(c)}>
            {t(`cat_${c}` as never)}
          </Button>
        ))}
      </div>
      {shown.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{t('none_match')}</p> : null}
      <ul className="m-0 grid list-none grid-cols-1 gap-2 p-0 md:grid-cols-2">
        {shown.map((app) => {
          const mine = app.personal;
          const org = app.organization;
          const viaGateway = app.origin === 'gateway' && gatewayConnected.has(app.id);
          const problem = (mine?.status && mine.status !== 'connected' ? mine : null) || (org?.status && org.status !== 'connected' ? org : null);
          return (
            <li key={app.id} className="flex items-center gap-3 rounded-lg border px-3 py-2.5">
              <AppLogo app={app} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {app.name}
                  {mine || viaGateway ? <Badge variant="outline">{t('yours')}</Badge> : null}
                  {org ? <Badge variant="outline">{t('for_everyone')}</Badge> : null}
                </div>
                <p className="m-0 truncate text-xs text-muted-foreground" title={app.description}>
                  {problem?.last_error || app.description}
                </p>
              </div>
              {mine ? (
                <Button size="sm" variant="ghost" onClick={() => void disconnect(mine)}>{t('disconnect')}</Button>
              ) : viaGateway ? null : (
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" disabled={busy === app.id} onClick={() => void connect(app)}>
                    {busy === app.id ? <Spinner /> : null}
                    {app.origin === 'builtin' ? t('open') : t('connect')}
                  </Button>
                  {data.can_manage_organization && app.origin === 'mcp' && !org ? (
                    <Button size="sm" variant="ghost" disabled={busy === app.id} onClick={() => void connect(app, true)} title={t('connect_for_everyone_hint')}>
                      {t('connect_for_everyone')}
                    </Button>
                  ) : null}
                  {org && data.can_manage_organization ? (
                    <Button size="sm" variant="ghost" onClick={() => void disconnect(org)}>{t('disconnect_everyone')}</Button>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
