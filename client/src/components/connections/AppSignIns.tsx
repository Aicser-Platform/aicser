'use client';

/**
 * Set up an app's sign-in once for everyone on this installation: register Aicser with the app (its developer site),
 * paste the client id and secret here, and people can then connect it with "Sign in" in Connections › Apps.
 * For whoever runs the installation (server: connections/router._operator).
 */
import { useId, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AppLogo } from '@/components/connections/AppLogo';
import { Alert } from '@/components/aicser-ui/alert';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { Field, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';
import { plainError } from '@/lib/ui/plainError';

export interface AppSignIn {
  service: string;
  name: string;
  configured: boolean;
  client_id: string | null;
  redirect_uri: string;
  needs_secret: boolean;
  scopes: string[];
  homepage: string | null;
  fields: { key: string; label?: string | null; required?: boolean | null; secret?: boolean | null; placeholder?: string | null; description?: string | null }[];
  extra: Record<string, string>;
}

const KEY = ['app-sign-ins'];

/** The apps, or null when this person doesn't run the installation (or there is no app gateway). */
export function useAppSignIns(): { apps: AppSignIn[] | null; loading: boolean } {
  const { data, isLoading } = useQuery({
    queryKey: KEY,
    queryFn: () => fetchApi<{ apps: AppSignIn[] }>('connections/apps/sign-ins').then((r) => r.apps).catch(() => null),
    retry: false,
  });
  return { apps: data ?? null, loading: isLoading };
}

export function SetUp({ app, onDone, inDialog = false }: { app: AppSignIn; onDone: () => void; inDialog?: boolean }) {
  const t = useTranslations('app_sign_ins');
  const id = useId();
  const client = useQueryClient();
  const [clientId, setClientId] = useState(app.client_id ?? '');
  const [secret, setSecret] = useState('');
  const [extra, setExtra] = useState<Record<string, string>>(app.extra);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = clientId.trim() && (!app.needs_secret || secret || app.configured)
    && app.fields.every((f) => !f.required || extra[f.key]?.trim() || (f.secret && app.configured));

  const send = async (init: RequestInit) => {
    setBusy(true);
    setError(null);
    try {
      await fetchApi(`connections/apps/sign-ins/${encodeURIComponent(app.service)}`, init);
      await client.invalidateQueries({ queryKey: KEY });
      onDone();
    } catch (e) {
      setError(plainError(e, t('failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void send({ method: 'PUT', body: JSON.stringify({ client_id: clientId, client_secret: secret || null, extra: Object.fromEntries(Object.entries(extra).filter(([, v]) => v.trim())) }) });
      }}
    >
      {inDialog ? null : <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={onDone}><ArrowLeft />{t('back')}</Button>}
      <div className="flex items-center gap-3">
        <AppLogo app={{ id: `oc:${app.service}`, origin: 'gateway', name: app.name } as never} />
        <h3 className="m-0 flex-1 text-base font-semibold">{app.name}</h3>
        {app.homepage ? (
          <Button asChild variant="link" size="sm"><a href={app.homepage} target="_blank" rel="noreferrer">{t('site')}<ExternalLink /></a></Button>
        ) : null}
      </div>
      <ol className="m-0 flex flex-col gap-1 pl-5 text-sm text-muted-foreground">
        <li>{t('step_register', { app: app.name })}</li>
        <li>{t('step_redirect')}</li>
        <li>{t('step_paste')}</li>
      </ol>
      <Field>
        <FieldLabel htmlFor={`${id}-redirect`}>{t('redirect')}</FieldLabel>
        <div className="flex gap-2">
          <Input id={`${id}-redirect`} readOnly value={app.redirect_uri} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
          <Button type="button" variant="outline" size="icon" aria-label={t('copy')} onClick={() => void navigator.clipboard.writeText(app.redirect_uri).then(() => notify.success(t('copied')))}><Copy /></Button>
        </div>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-client`}>{t('client_id')}</FieldLabel>
        <Input id={`${id}-client`} autoComplete="off" value={clientId} onChange={(e) => setClientId(e.target.value)} />
      </Field>
      {app.needs_secret ? (
        <Field>
          <FieldLabel htmlFor={`${id}-secret`}>{t('client_secret')}</FieldLabel>
          <Input id={`${id}-secret`} type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={app.configured ? t('kept') : undefined} />
        </Field>
      ) : null}
      {app.fields.map((f) => (
        <Field key={f.key}>
          <FieldLabel htmlFor={`${id}-${f.key}`}>{f.label || f.key}</FieldLabel>
          <Input id={`${id}-${f.key}`} type={f.secret ? 'password' : 'text'} autoComplete="off" placeholder={f.placeholder ?? undefined} value={extra[f.key] ?? ''} onChange={(e) => setExtra({ ...extra, [f.key]: e.target.value })} />
          {f.description ? <FieldDescription>{f.description}</FieldDescription> : null}
        </Field>
      ))}
      {app.scopes.length ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t('scopes', { count: app.scopes.length })}</summary>
          <p className="m-0 mt-1 break-words font-mono">{app.scopes.join(' ')}</p>
        </details>
      ) : null}
      {error ? <Alert variant="destructive" title={error} /> : null}
      <div className="flex justify-between gap-2">
        {app.configured ? <Button type="button" variant="ghost" className="text-destructive" disabled={busy} onClick={() => void send({ method: 'DELETE' })}>{t('remove')}</Button> : <span />}
        <Button type="submit" disabled={!ready || busy}>{busy ? <Spinner /> : null}{t('save')}</Button>
      </div>
    </form>
  );
}

export function AppSignIns() {
  const t = useTranslations('app_sign_ins');
  const { apps, loading } = useAppSignIns();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const shown = useMemo(() => (apps ?? []).filter((a) => a.name.toLowerCase().includes(query.trim().toLowerCase())), [apps, query]);
  const app = apps?.find((a) => a.service === open);
  if (loading) return <Skeleton className="h-40" />;
  if (!apps) return <Empty description={t('unavailable')} />;
  if (app) return <SetUp key={app.service} app={app} onDone={() => setOpen(null)} />;
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm text-muted-foreground">{t('intro')}</p>
      <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('search')} aria-label={t('search')} />
      <ul className="m-0 flex list-none flex-col divide-y rounded-lg border p-0">
        {shown.map((a) => (
          <li key={a.service} className="flex items-center gap-3 px-3 py-2">
            <AppLogo app={{ id: `oc:${a.service}`, origin: 'gateway', name: a.name } as never} />
            <span className="min-w-0 flex-1 truncate text-sm">{a.name}</span>
            {a.configured ? <Badge variant="secondary">{t('on')}</Badge> : null}
            <Button size="sm" variant="outline" onClick={() => setOpen(a.service)}>{t(a.configured ? 'change' : 'set_up')}</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}


/** One app's sign-in set-up, opened from the apps list where it's needed. */
export function SignInSetUpDialog({ service, onClose }: { service: string; onClose: () => void }) {
  const t = useTranslations('app_sign_ins');
  const { apps, loading } = useAppSignIns();
  const app = apps?.find((a) => a.service === service);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{t('set_up_title', { app: app?.name ?? service })}</DialogTitle></DialogHeader>
        {loading ? <Skeleton className="h-40" /> : app ? <SetUp app={app} onDone={onClose} inDialog /> : <Empty description={t('unavailable')} />}
      </DialogContent>
    </Dialog>
  );
}
