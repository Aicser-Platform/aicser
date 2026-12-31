'use client';

/**
 * Connect an app of the gateway with a key of one's own: the fields the app asks for, checked with the app before
 * they are kept (encrypted, on the gateway). What is typed here is only sent, never stored in the browser.
 */

import React, { useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AppLogo } from '@/components/connections/AppLogo';
import type { CatalogApp } from '@/components/connections/AppsCatalog';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { Label } from '@/components/aicser-ui/label';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { fetchApi } from '@/utils/api';
import { plainError } from '@/lib/ui/plainError';

interface KeyField {
  key: string;
  label?: string | null;
  inputType?: string | null;
  required?: boolean | null;
  secret?: boolean | null;
  placeholder?: string | null;
  description?: string | null;
}

interface KeyForm {
  kind: string;
  label?: string;
  description?: string;
  fields: KeyField[];
}

export function AppKeyDialog({ app, onClose, onConnected }: { app: CatalogApp; onClose: () => void; onConnected: () => void }) {
  const t = useTranslations('connections_apps');
  const id = useId();
  const path = `connections/apps/${encodeURIComponent(app.id)}`;
  const [forms, setForms] = useState<KeyForm[] | null>(null);
  const [picked, setPicked] = useState(0);
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetchApi<{ forms: KeyForm[] }>(`${path}/setup`)
      .then((out) => live && setForms(out.forms))
      .catch((e: unknown) => {
        if (!live) return;
        setForms([]);
        setError(plainError(e, t('connect_failed')));
      });
    return () => {
      live = false;
    };
  }, [path, t]);

  const form = forms?.[picked];
  const ready = !!form && form.fields.every((f) => !f.required || (values[f.key] ?? '').trim());

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form || !ready) return;
    setBusy(true);
    setError(null);
    try {
      const mine = Object.fromEntries(form.fields.map((f) => [f.key, values[f.key] ?? '']));
      await fetchApi(`${path}/connect`, { method: 'POST', body: JSON.stringify({ kind: form.kind, values: mine }) });
      onConnected();
    } catch (e) {
      setError(plainError(e, t('connect_failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AppLogo app={app} />
            {t('key_title', { app: app.name })}
          </DialogTitle>
          <DialogDescription>{t('key_hint')}</DialogDescription>
        </DialogHeader>
        {forms === null ? (
          <div className="flex justify-center p-4"><Spinner /></div>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
            {forms.length > 1 ? (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('key_ways')}>
                {forms.map((f, i) => (
                  <Button key={f.kind} type="button" size="sm" variant={i === picked ? 'default' : 'outline'} onClick={() => setPicked(i)}>
                    {f.label || (f.kind === 'api_key' ? t('key_api_key') : t('key_other'))}
                  </Button>
                ))}
              </div>
            ) : null}
            {form?.fields.map((f) => (
              <div key={f.key} className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-${f.key}`}>{f.label || f.key}</Label>
                {f.inputType === 'textarea' ? (
                  <Textarea
                    id={`${id}-${f.key}`}
                    rows={4}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={f.placeholder ?? undefined}
                    value={values[f.key] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                  />
                ) : (
                  <Input
                    id={`${id}-${f.key}`}
                    type={f.secret ? 'password' : 'text'}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={f.placeholder ?? undefined}
                    value={values[f.key] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                  />
                )}
                {f.description ? <p className="m-0 text-xs text-muted-foreground">{f.description}</p> : null}
              </div>
            ))}
            {error ? <Alert variant="destructive" title={error} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>{t('cancel')}</Button>
              <Button type="submit" disabled={!ready || busy}>
                {busy ? <Spinner /> : null}
                {t('connect')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
