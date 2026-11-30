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
import { ChevronDown, Search } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { AppLogo } from '@/components/connections/AppLogo';
import { GATEWAY_LOGOS } from '@/components/connections/gatewayLogos';
import { AppKeyDialog } from '@/components/connections/AppKeyDialog';
import { SignInSetUpDialog } from '@/components/connections/AppSignIns';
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
  /** Gateway apps: signing in, or a key of one's own. */
  /** setup: signs in, but its sign-in isn't set up on this installation yet. */
  methods?: ('oauth' | 'key' | 'setup')[];
  personal?: AppConnectionInfo | null;
  organization?: AppConnectionInfo | null;
}

interface GatewayConnection {
  id: string;
  service: string;
  name: string;
  status?: string;
}

interface AppsListing {
  apps: CatalogApp[];
  connected: number;
  can_manage_organization: boolean;
  /** Whoever runs Aicser: sets an app's sign-in up from the list. */
  can_set_up_sign_in?: boolean;
  gateway: { configured: boolean; apps: CatalogApp[]; connections?: GatewayConnection[] };
}

export const APP_CATEGORIES = ['productivity', 'communication', 'files', 'crm', 'finance', 'design', 'code', 'commerce', 'other'] as const;

/** Apps matching the words typed and the category picked (name, description and category all count). */
export function filterApps(apps: CatalogApp[], query: string, category: string): CatalogApp[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return apps.filter((a) =>
    (category === 'all' || a.category === category)
    && words.every((w) => `${a.name} ${a.description} ${a.category}`.toLowerCase().includes(w)));
}

/** At most this many apps are drawn at once (the gateway lists over a thousand); searching narrows them. */
export const SHOWN_AT_ONCE = 60;

export function AppsCatalog() {
  const t = useTranslations('connections_apps');
  const router = useRouter();
  const params = useSearchParams();
  const [data, setData] = useState<AppsListing | null>(null);
  const [missing, setMissing] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [busy, setBusy] = useState<string | null>(null);
  const [limit, setLimit] = useState(SHOWN_AT_ONCE);
  const [keyFor, setKeyFor] = useState<CatalogApp | null>(null);
  const [setUpFor, setSetUpFor] = useState<string | null>(null);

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
    // A gateway app's sign-in comes back with the app and how it went.
    const service = params?.get('service');
    const gatewayStatus = service ? params?.get('status') : null;
    const refused = service && params?.get('code');
    if (gatewayStatus) {
      if (refused) notify.error(params?.get('message') || t('connect_failed'));
      else notify.success(t('connected', { app: service as string }));
      router.replace('/data?tab=integrations', { scroll: false });
      return;
    }
    const error = params?.get('error');
    if (connected) notify.success(t('connected', { app: connected }));
    if (error) notify.error(error);
    if (connected || error) router.replace('/data?tab=integrations', { scroll: false });
  }, [params, router, t]);

  // Aicser's own apps first, then the well-known ones (those with a logo of their own), then the long tail.
  const all = useMemo(() => [...(data?.apps ?? []), ...(data?.gateway.apps ?? []).slice().sort(
    (x, y) => Number(!(x.logo || GATEWAY_LOGOS.has(x.id.slice(3)))) - Number(!(y.logo || GATEWAY_LOGOS.has(y.id.slice(3)))))], [data]);
  const shown = useMemo(() => filterApps(all, query, category), [all, query, category]);
  // What the person (or the organization) already connected comes first.
  const has = (a: CatalogApp) => Boolean(a.personal || a.organization || data?.gateway.connections?.some((c) => `oc:${c.service}` === a.id));
  const visible = shown.slice().sort((x, y) => Number(!has(x)) - Number(!has(y))).slice(0, limit);
  const gatewayConnected = useMemo(() => {
    const map = new Map<string, GatewayConnection>();
    for (const c of data?.gateway.connections ?? []) map.set(`oc:${c.service}`, c);
    return map;
  }, [data]);

  if (missing) return <Alert title={t('unavailable')} />;
  if (!data) return <div className="flex justify-center p-8"><Spinner /></div>;

  const connect = async (app: CatalogApp, forOrganization = false) => {
    if (app.origin === 'builtin' && app.url) {
      router.push(app.url);
      return;
    }
    if (app.origin === 'gateway' && !app.methods?.includes('oauth')) {
      setKeyFor(app);
      return;
    }
    setBusy(app.id);
    try {
      const out = await fetchApi<{ authorize_url: string }>(`connections/apps/${encodeURIComponent(app.id)}/connect`, {
        method: 'POST',
        body: JSON.stringify({ for_organization: forOrganization }),
      });
      window.location.assign(out.authorize_url);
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

  const disconnectGateway = async (conn: GatewayConnection) => {
    try {
      await fetchApi(`connections/apps/gateway/${encodeURIComponent(conn.id)}`, { method: 'DELETE' });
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
          <Input className="pl-8" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(SHOWN_AT_ONCE); }} placeholder={t('search')} aria-label={t('search')} />
        </div>
        <span className="text-sm text-muted-foreground">{t('connected_count', { count: data.connected })}</span>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('categories')}>
        {categories.map((c) => (
          <Button key={c} size="sm" variant={category === c ? 'default' : 'outline'} className="rounded-full" onClick={() => { setCategory(c); setLimit(SHOWN_AT_ONCE); }}>
            {t(`cat_${c}` as never)}
          </Button>
        ))}
      </div>
      {shown.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{t('none_match')}</p> : null}
      <ul className="m-0 grid list-none grid-cols-1 gap-2 p-0 md:grid-cols-2">
        {visible.map((app) => {
          const mine = app.personal;
          const org = app.organization;
          const viaGateway = app.origin === 'gateway' ? gatewayConnected.get(app.id) : undefined;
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
              ) : viaGateway ? (
                <Button size="sm" variant="ghost" onClick={() => void disconnectGateway(viaGateway)}>{t('disconnect')}</Button>
              ) : app.methods?.length === 1 && app.methods[0] === 'setup' ? (
                // Signs in, but nobody registered Aicser with it here yet.
                data.can_set_up_sign_in ? (
                  <Button size="sm" variant="outline" onClick={() => setSetUpFor(app.id.slice(3))}>{t('set_up_sign_in')}</Button>
                ) : (
                  <span className="text-xs text-muted-foreground" title={t('sign_in_not_set_up_hint')}>{t('sign_in_not_set_up')}</span>
                )
              ) : (
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" disabled={busy === app.id} onClick={() => void connect(app)}>
                    {busy === app.id ? <Spinner /> : null}
                    {app.origin === 'builtin' ? t('open') : t('connect')}
                  </Button>
                  {data.can_manage_organization && app.origin === 'mcp' && !org ? (
                    // Connecting for everyone is the rarer, bigger choice: one step away, said in full.
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-sm" variant="ghost" disabled={busy === app.id} aria-label={t('more_ways', { app: app.name })}><ChevronDown /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="max-w-72">
                        <DropdownMenuItem onSelect={() => void connect(app, true)} className="flex-col items-start gap-0.5">
                          <span>{t('connect_for_everyone')}</span>
                          <span className="text-xs text-muted-foreground">{t('connect_for_everyone_hint')}</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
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
      {shown.length > visible.length ? (
        <Button variant="outline" size="sm" className="self-center" onClick={() => setLimit((n) => n + SHOWN_AT_ONCE)}>
          {t('show_more', { count: shown.length - visible.length })}
        </Button>
      ) : null}
      {setUpFor ? <SignInSetUpDialog service={setUpFor} onClose={() => { setSetUpFor(null); void load(); }} /> : null}
      {keyFor ? (
        <AppKeyDialog
          app={keyFor}
          onClose={() => setKeyFor(null)}
          onConnected={() => {
            notify.success(t('connected', { app: keyFor.name }));
            setKeyFor(null);
            void load();
          }}
        />
      ) : null}
    </div>
  );
}
