'use client';

/**
 * Shared by an organization's local server (LocalModelsPanel) and the installation's model servers (admin):
 * - ModelConnectionFields: how to reach a server on a company network (extra headers for a gateway, the company's
 *   certificate authority, a proxy). Saved secrets are never sent back: a blank value keeps what is saved.
 * - ModelCheckLine: what Aicser's automatic check found for one model (context, speed, tools, images).
 */
import { useId } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';

export interface ModelProfile {
  ok: boolean;
  checked_at?: string;
  context?: number | null;
  tokens_per_s?: number | null;
  speed?: 'fast' | 'ok' | 'slow' | 'unknown';
  tools?: boolean | null;
  vision?: boolean | null;
  error?: string;
}

export interface ConnectionValue {
  /** Header name → value; an empty value keeps the saved one. */
  headers: { name: string; value: string }[];
  ca_cert: string;
  clear_ca_cert: boolean;
  proxy: string;
}

export const emptyConnection = (savedHeaderNames: string[] = [], proxy = ''): ConnectionValue => ({
  headers: savedHeaderNames.map((name) => ({ name, value: '' })),
  ca_cert: '',
  clear_ca_cert: false,
  proxy,
});

/** For the API: header rows as an object (rows without a name are left out). */
export const headersObject = (rows: ConnectionValue['headers']): Record<string, string> =>
  Object.fromEntries(rows.filter((r) => r.name.trim()).map((r) => [r.name.trim(), r.value]));

export function ModelConnectionFields({ value, onChange, savedHeaderNames = [], hasCaCert = false }: {
  value: ConnectionValue;
  onChange: (next: ConnectionValue) => void;
  savedHeaderNames?: string[];
  hasCaCert?: boolean;
}) {
  const t = useTranslations('model_servers');
  const id = useId();
  const setRow = (i: number, patch: Partial<ConnectionValue['headers'][number]>) =>
    onChange({ ...value, headers: value.headers.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <div className="flex flex-col gap-4">
      <Field>
        <FieldLabel>{t('headers')}</FieldLabel>
        {value.headers.map((row, i) => (
          <div key={i} className="flex gap-2">
            <Input aria-label={t('header_name')} placeholder={t('header_name')} value={row.name} className="flex-1"
              onChange={(e) => setRow(i, { name: e.target.value })} />
            <Input aria-label={t('header_value')} type="password" autoComplete="off" className="flex-1"
              placeholder={savedHeaderNames.includes(row.name) ? t('saved') : t('header_value')} value={row.value}
              onChange={(e) => setRow(i, { value: e.target.value })} />
            <Button type="button" variant="ghost" size="icon" aria-label={t('remove_header')}
              onClick={() => onChange({ ...value, headers: value.headers.filter((_, j) => j !== i) })}><X /></Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className="self-start"
          onClick={() => onChange({ ...value, headers: [...value.headers, { name: '', value: '' }] })}><Plus />{t('add_header')}</Button>
        <FieldDescription>{t('headers_hint')}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-ca`}>{t('ca_cert')}</FieldLabel>
        {hasCaCert && !value.clear_ca_cert && !value.ca_cert ? (
          <div className="flex items-center gap-2 text-sm">
            <span className="flex-1 text-muted-foreground">{t('ca_saved')}</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ ...value, clear_ca_cert: true })}>{t('remove')}</Button>
          </div>
        ) : null}
        <Textarea id={`${id}-ca`} rows={3} className="font-mono text-xs" spellCheck={false} placeholder="-----BEGIN CERTIFICATE-----"
          value={value.ca_cert} onChange={(e) => onChange({ ...value, ca_cert: e.target.value, clear_ca_cert: false })} />
        <FieldDescription>{t('ca_cert_hint')}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-proxy`}>{t('proxy')}</FieldLabel>
        <Input id={`${id}-proxy`} placeholder="http://proxy.example.com:3128" value={value.proxy}
          onChange={(e) => onChange({ ...value, proxy: e.target.value })} />
        <FieldDescription>{t('proxy_hint')}</FieldDescription>
      </Field>
    </div>
  );
}

/** One line: "Reads 32K · Speed: ok · Uses tools · Sees images", or that it is being checked, or why it failed. */
export function ModelCheckLine({ profile, checking }: { profile?: ModelProfile | null; checking?: boolean }) {
  const t = useTranslations('model_servers');
  const format = useFormatter();
  if (checking) {
    return <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Spinner className="size-3" />{t('checking')}</span>;
  }
  if (!profile) return <span className="text-xs text-muted-foreground">{t('not_checked')}</span>;
  if (!profile.ok) return <span className="text-xs text-destructive" title={profile.error}>{t('check_failed')}</span>;
  const parts = [
    profile.context ? t('reads', { n: format.number(profile.context, { notation: 'compact' }) }) : null,
    profile.speed && profile.speed !== 'unknown' ? t(`speed_${profile.speed}`) : null,
    profile.tools === true ? t('uses_tools') : profile.tools === false ? t('no_tools') : null,
    profile.vision ? t('sees_images') : null,
  ].filter(Boolean);
  return <span className="text-xs text-muted-foreground">{parts.join(' · ')}</span>;
}
