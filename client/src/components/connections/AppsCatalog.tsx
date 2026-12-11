'use client';

/**
 * Connections › Apps: the apps people connect with their own sign-in (the vendor's MCP server, an Aicser
 * connector, or the self-hosted app gateway). A connected app's tools join Ask and the Agent; anything that can
 * change something in the app asks first. Admins can also connect an app for everyone in the organization.
 * Enterprise (GET /api/connections/apps); renders nothing where that isn't available.
 */
import dynamic from 'next/dynamic';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronDown, Search } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { AppLogo } from '@/components/connections/AppLogo';
import { GATEWAY_LOGOS } from '@/components/connections/gatewayLogos';
import { AppKeyDialog } from '@/components/connections/AppKeyDialog';
import { SignInSetUpDialog } from '@/components/connections/AppSignIns';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Pager } from '@/components/ui/Pager';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';
import { asDynamicModule } from '@/utils/asDynamicModule';

const AppRegistrationPanel = dynamic<{ family: string }>(
  () => import('@/ee-lazy/AppRegistrationPanel').then((m) => asDynamicModule(m.AppRegistrationPanel as never, () => null)) as never, { ssr: false });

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
  /** Whether it can be connected right now; only a ready app can be clicked. */
  status?: 'ready' | 'unregistered' | 'unreachable';
  /** The registration whoever runs Aicser enters so people can sign in. */
  registration?: string | null;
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

/** Apps on one page (full rows at two, three and four columns; the gateway lists over a thousand). */
export const PAGE_SIZE = 48;

export type AppGroup = 'connected' | 'popular' | 'more';

/** The order apps are listed in: connected, then the well-known ones, then the long tail; in each, what can be
 * connected now comes before what can't. */
export function orderApps(apps: CatalogApp[], connected: (a: CatalogApp) => boolean, hasLogo: (a: CatalogApp) => boolean): { app: CatalogApp; group: AppGroup }[] {
  const groups: AppGroup[] = ['connected', 'popular', 'more'];
  return apps
    .map((app) => ({ app, group: (connected(app) ? 'connected' : app.origin === 'gateway' ? 'more' : 'popular') as AppGroup }))
    .sort((x, y) => groups.indexOf(x.group) - groups.indexOf(y.group)
      || Number((x.app.status ?? 'ready') !== 'ready') - Number((y.app.status ?? 'ready') !== 'ready')
      || Number(!hasLogo(x.app)) - Number(!hasLogo(y.app)));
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
  const [page, setPage] = useState(1);
  const top = useRef<HTMLDivElement>(null);
  const [registerFor, setRegisterFor] = useState<CatalogApp | null>(null);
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

  const all = useMemo(() => [...(data?.apps ?? []), ...(data?.gateway.apps ?? [])], [data]);
  const shown = useMemo(() => filterApps(all, query, category), [all, query, category]);
  const has = (a: CatalogApp) => Boolean(a.personal || a.organization || data?.gateway.connections?.some((c) => `oc:${c.service}` === a.id));
  const ordered = orderApps(shown, has, (a) => Boolean(a.logo || GATEWAY_LOGOS.has(a.id.slice(3))));
  const at = Math.min(page, Math.max(1, Math.ceil(ordered.length / PAGE_SIZE)));
  const visible = ordered.slice((at - 1) * PAGE_SIZE, at * PAGE_SIZE);
  const groups = (['connected', 'popular', 'more'] as const)
    .map((group) => ({ group, apps: visible.filter((v) => v.group === group).map((v) => v.app) })).filter((g) => g.apps.length);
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
      void load(); // the list now says it can't be connected, instead of offering it again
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
    <div ref={top} className="flex scroll-mt-4 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input className="pl-8" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={t('search')} aria-label={t('search')} />
        </div>
        <span className="text-sm text-muted-foreground">{t('connected_count', { count: data.connected })}</span>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('categories')}>
        {categories.map((c) => (
          <Button key={c} size="sm" variant={category === c ? 'default' : 'outline'} className="rounded-full" onClick={() => { setCategory(c); setPage(1); }}>
            {t(`cat_${c}` as never)}
          </Button>
        ))}
      </div>
      {shown.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{t('none_match')}</p> : null}
      {groups.map(({ group, apps }) => (
        <section key={group} className="flex flex-col gap-2" aria-label={t(`group_${group}`)}>
          {groups.length > 1 ? <h3 className="m-0 text-sm font-medium text-muted-foreground">{t(`group_${group}`)}</h3> : null}
          <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {apps.map((app) => {
              const mine = app.personal;
              const org = app.organization;
              const viaGateway = app.origin === 'gateway' ? gatewayConnected.get(app.id) : undefined;
              const problem = (mine?.status && mine.status !== 'connected' ? mine : null) || (org?.status && org.status !== 'connected' ? org : null);
              const off = (app.status ?? 'ready') !== 'ready';
              const why = app.status === 'unregistered' ? t('not_registered') : app.status === 'unreachable' ? t('not_working') : null;
              const canRegister = app.status === 'unregistered' && data.can_set_up_sign_in && (app.origin === 'gateway' || app.registration);
              return (
                <li key={app.id} className="flex min-w-0 flex-col gap-2 rounded-lg border p-3">
                  <div className="flex items-center gap-2.5">
                    <span className={off ? 'opacity-60' : undefined}><AppLogo app={app} /></span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium" title={app.name}>{app.name}</span>
                    {mine || viaGateway ? <Badge variant="outline">{t('yours')}</Badge> : null}
                    {org ? <Badge variant="outline" title={t('for_everyone')}>{t('shared')}</Badge> : null}
                  </div>
                  <p className="m-0 line-clamp-2 min-h-8 text-xs text-muted-foreground" title={app.description}>
                    {problem?.last_error || app.description}
                  </p>
                  <div className="mt-auto flex min-h-7 items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-xs text-muted-foreground" title={app.status === 'unregistered' ? t('sign_in_not_set_up_hint') : undefined}>
                      {mine || viaGateway ? null : why}
                    </span>
                    <div className="flex shrink-0 gap-1">
                      {mine ? (
                        <Button size="sm" variant="ghost" onClick={() => void disconnect(mine)}>{t('disconnect')}</Button>
                      ) : viaGateway ? (
                        <Button size="sm" variant="ghost" onClick={() => void disconnectGateway(viaGateway)}>{t('disconnect')}</Button>
                      ) : canRegister ? (
                        <Button size="sm" variant="outline" onClick={() => (app.origin === 'gateway' ? setSetUpFor(app.id.slice(3)) : setRegisterFor(app))}>{t('set_up_sign_in')}</Button>
                      ) : org ? null : (
                        <Button size="sm" variant="outline" disabled={off || busy === app.id} onClick={() => void connect(app)}>
                          {busy === app.id ? <Spinner /> : null}
                          {app.origin === 'builtin' ? t('open') : t('connect')}
                        </Button>
                      )}
                      {org && data.can_manage_organization ? (
                        <Button size="sm" variant="ghost" onClick={() => void disconnect(org)}>{t('disconnect_everyone')}</Button>
                      ) : null}
                      {app.origin === 'mcp' && !off && !mine && (org || data.can_manage_organization) ? (
                        // Connecting for everyone (or just oneself, beside the shared one) is the rarer choice: one step away.
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="icon-sm" variant="ghost" disabled={busy === app.id} aria-label={t('more_ways', { app: app.name })}><ChevronDown /></Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="max-w-72">
                            {org ? (
                              <DropdownMenuItem onSelect={() => void connect(app)}>{t('connect_mine')}</DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem onSelect={() => void connect(app, true)} className="flex-col items-start gap-0.5">
                                <span>{t('connect_for_everyone')}</span>
                                <span className="text-xs text-muted-foreground">{t('connect_for_everyone_hint')}</span>
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <Pager page={at} pageSize={PAGE_SIZE} total={ordered.length} onPage={(n) => { setPage(n); top.current?.scrollIntoView({ block: 'start' }); }} />
      {registerFor?.registration ? (
        <Dialog open onOpenChange={(open) => { if (!open) { setRegisterFor(null); void load(); } }}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
            <DialogHeader><DialogTitle>{registerFor.name}</DialogTitle></DialogHeader>
            <AppRegistrationPanel family={registerFor.registration} />
          </DialogContent>
        </Dialog>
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
