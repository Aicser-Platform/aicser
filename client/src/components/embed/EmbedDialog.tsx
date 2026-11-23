'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Copy, Link as LinkIcon, Shield, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Field, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { Textarea } from '@/components/aicser-ui/textarea';
import { notify as message } from '@/lib/ui/notify';
import { fetchApi, ApiError } from '@/utils/api';
import { useEmbedCode, type EmbedDownload } from '@/hooks/useEmbedCode';
import {
  buildSignedEmbedSnippets,
  copyEmbedText,
  getEmbedOrigin,
  normalizeEmbedDomain,
} from '@/utils/embedSnippet';
import { EmbedCodePanel } from './EmbedCodePanel';
import './EmbedCodePanel.css';

/** Link lifetimes offered here; Settings → Embed takes any value up to a year. */
const EXPIRY_HOURS = [24, 168, 720, 2160, 8760] as const;

type ExistingEmbed = { resource_id?: string | null; status?: string; expires_at?: string; kind?: string | null };

function DomainTags({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  ariaLabel: string;
}) {
  const [draft, setDraft] = useState('');
  const commit = (raw: string) => {
    const parts = raw.split(/[,\s]+/).map((part) => normalizeEmbedDomain(part)).filter(Boolean);
    if (!parts.length) return;
    onChange(Array.from(new Set([...value, ...parts])).slice(0, 20));
    setDraft('');
  };
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-1 rounded-lg border px-2 py-1">
      {value.map((item) => (
        <Badge key={item} variant="secondary">
          {item}
          <button type="button" aria-label={item} onClick={() => onChange(value.filter((entry) => entry !== item))}>
            <X className="size-3" />
          </button>
        </Badge>
      ))}
      <input
        className="h-7 min-w-0 flex-1 border-0 bg-transparent text-sm outline-none"
        value={draft}
        placeholder={value.length ? '' : placeholder}
        aria-label={ariaLabel}
        onChange={(e) => {
          if (/[,\s]$/.test(e.target.value)) commit(e.target.value);
          else setDraft(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit(draft);
          } else if (e.key === 'Backspace' && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => commit(draft)}
      />
    </div>
  );
}

export type EmbedDialogProps = {
  open: boolean;
  onClose: () => void;
  scope: 'chart' | 'dashboard';
  resourceId: string | null;
  /** The chart or dashboard name: names the embed and titles the iframe. */
  name?: string;
  /** Dashboards: the page and filters on screen, offered as the embed's starting view. */
  pageId?: string | null;
  filters?: unknown[];
  iframeHeight?: number;
  /** Dialog title when the host names the action (e.g. "Publish …"). */
  title?: string;
};

/**
 * One embed dialog for charts and dashboards, with the same choices as Settings → Embed:
 * a public link (which sites may show it, how long it lasts, what visitors may download) or a
 * signed link minted by the customer's own server for each visitor.
 */
export function EmbedDialog({
  open,
  onClose,
  scope,
  resourceId,
  name,
  pageId,
  filters,
  iframeHeight = 420,
  title,
}: EmbedDialogProps) {
  const t = useTranslations('embed_modal');
  const { createEmbedCode, loading } = useEmbedCode();
  const [domains, setDomains] = useState<string[]>([]);
  const [expiresInHours, setExpiresInHours] = useState<number>(720);
  const [download, setDownload] = useState<EmbedDownload>('none');
  const [keepView, setKeepView] = useState(true);
  const [created, setCreated] = useState<{ embedUrl: string; token?: string } | null>(null);
  const [error, setError] = useState<{ text: string; upgrade: boolean } | null>(null);
  const [existing, setExisting] = useState<number | null>(null);
  const [lang, setLang] = useState<'node' | 'python' | 'curl'>('node');
  const [tab, setTab] = useState('public');

  const hasView = scope === 'dashboard' && Boolean(pageId || filters?.length);

  // Each opening starts over: nothing is created until the owner asks for it
  useEffect(() => {
    if (!open) return;
    setCreated(null);
    setError(null);
    setExisting(null);
    setTab('public');
    if (!resourceId) return;
    let alive = true;
    fetchApi<{ tokens: ExistingEmbed[] }>('/api/embed/tokens')
      .then((res) => {
        if (!alive) return;
        const now = Date.now();
        setExisting(
          (res.tokens || []).filter(
            (e) =>
              e.resource_id === resourceId &&
              e.status === 'active' &&
              e.kind !== 'signed' &&
              (!e.expires_at || Date.parse(e.expires_at) > now),
          ).length,
        );
      })
      .catch(() => alive && setExisting(null));
    return () => {
      alive = false;
    };
  }, [open, resourceId]);

  const snippets = useMemo(
    () => (resourceId ? buildSignedEmbedSnippets({ baseUrl: getEmbedOrigin(), scope, resourceId }) : null),
    [resourceId, scope],
  );

  const create = async () => {
    if (!resourceId) return;
    setError(null);
    try {
      const result = await createEmbedCode({
        scope,
        resourceId,
        name: `Embed: ${name?.trim() || resourceId}`,
        allowedDomains: domains,
        expiresInHours,
        download,
        pageId: hasView && keepView ? pageId : undefined,
        filters: hasView && keepView ? filters : undefined,
      });
      if (!result.embedUrl) throw new Error(t('embed_no_url'));
      setCreated(result);
      setExisting((n) => (n == null ? n : n + 1));
    } catch (e) {
      const upgrade = e instanceof ApiError && e.status === 402;
      setError({ text: upgrade ? t('embed_upgrade_required') : e instanceof Error && e.message ? e.message : t('embed_create_failed'), upgrade });
    }
  };

  const copy = async (text: string) => {
    try {
      await copyEmbedText(text);
      message.success(t('embed_snippet_copied'));
    } catch {
      message.error(t('copy_failed'));
    }
  };

  const expiryLabel = (h: number) =>
    h % 8760 === 0 ? t('embed_expiry_years', { count: h / 8760 }) : h % 24 === 0 ? t('embed_expiry_days', { count: h / 24 }) : t('embed_expiry_hours', { count: h });

  const publicTab = created ? (
    <>
      <EmbedCodePanel
        embedUrl={created.embedUrl}
        token={created.token}
        title={name}
        iframeHeight={iframeHeight}
        openable={domains.length === 0}
        hint={domains.length ? t('embed_ready_domains', { domains: domains.join(', ') }) : t('embed_ready_public')}
      />
      <Button className="mt-3" variant="outline" onClick={() => setCreated(null)}>
        {t('embed_create_another')}
      </Button>
    </>
  ) : (
    <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <p className="m-0 text-sm text-muted-foreground">{t('embed_public_intro')}</p>
      <Field>
        <FieldLabel>{t('embed_allowed_sites')}</FieldLabel>
        <DomainTags value={domains} onChange={setDomains} placeholder="example.com" ariaLabel={t('embed_allowed_sites')} />
        <FieldDescription>{t('embed_allowed_sites_help')}</FieldDescription>
      </Field>
      <div className="flex flex-wrap items-start gap-4">
        <Field className="min-w-40">
          <FieldLabel htmlFor="embed-expires">{t('embed_expires_in')}</FieldLabel>
          <NativeSelect id="embed-expires" value={String(expiresInHours)} onChange={(e) => setExpiresInHours(Number(e.target.value))}>
            {EXPIRY_HOURS.map((h) => (
              <NativeSelectOption key={h} value={String(h)}>{expiryLabel(h)}</NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field className="min-w-48">
          <FieldLabel htmlFor="embed-download">{t('embed_visitors_download')}</FieldLabel>
          <NativeSelect id="embed-download" value={download} onChange={(e) => setDownload(e.target.value as EmbedDownload)}>
            <NativeSelectOption value="none">{t('embed_download_none')}</NativeSelectOption>
            <NativeSelectOption value="image">{t('embed_download_image')}</NativeSelectOption>
            <NativeSelectOption value="data">{t('embed_download_data')}</NativeSelectOption>
          </NativeSelect>
        </Field>
      </div>
      {hasView ? (
        <Field>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={keepView} onCheckedChange={(checked) => setKeepView(checked === true)} />
            {t('embed_keep_view')}
          </label>
          <FieldDescription>{t('embed_keep_view_help')}</FieldDescription>
        </Field>
      ) : null}
      {error ? (
        <Alert
          variant={error.upgrade ? 'warning' : 'destructive'}
          title={error.text}
          action={error.upgrade ? (
            <Button size="sm" onClick={() => window.dispatchEvent(new CustomEvent('open-pricing-modal'))}>
              {t('embed_upgrade')}
            </Button>
          ) : undefined}
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="submit" disabled={loading || !resourceId}>
          {loading ? <Spinner /> : null}
          {t('embed_create_code')}
        </Button>
        {existing ? (
          <Link href="/settings?tab=embed" className="inline-flex items-center gap-1 text-sm">
            <LinkIcon className="size-4" /> {t('embed_existing_count', { count: existing })}
          </Link>
        ) : null}
      </div>
    </form>
  );

  const signedTab = snippets ? (
    <div className="embed-code-panel flex flex-col gap-3">
      <p className="m-0 text-sm text-muted-foreground">{t('embed_signed_intro')}</p>
      <ol className="embed-dialog__steps">
        <li>
          {t.rich('embed_signed_step_key', {
            link: (chunks) => <Link href="/settings?tab=api-keys">{chunks}</Link>,
          })}
        </li>
        <li>{t('embed_signed_step_sign')}</li>
        <li>{t('embed_signed_step_iframe')}</li>
      </ol>
      <Segmented
        label={t('embed_signed_code')}
        value={lang}
        onChange={setLang}
        options={[
          { label: 'Node.js', value: 'node' },
          { label: 'Python', value: 'python' },
          { label: 'cURL', value: 'curl' },
        ]}
      />
      <Textarea
        className="embed-code-panel__code"
        value={snippets[lang]}
        readOnly
        rows={8}
        aria-label={t('embed_signed_code')}
      />
      <div className="embed-code-panel__actions flex flex-wrap items-center gap-2">
        <Button onClick={() => void copy(snippets[lang])}>
          <Copy />
          {t('embed_copy_code')}
        </Button>
        <span className="text-sm text-muted-foreground">
          {scope === 'chart' ? t('embed_signed_id_chart', { id: resourceId ?? '' }) : t('embed_signed_id_dashboard', { id: resourceId ?? '' })}
        </span>
      </div>
    </div>
  ) : null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title ?? (name ? t('embed_dialog_title', { name }) : t('embed_get_code'))}</DialogTitle>
        </DialogHeader>
        {open ? (
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="public">{t('embed_tab_public')}</TabsTrigger>
              <TabsTrigger value="signed">
                <Shield /> {t('embed_tab_signed')}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="public">{publicTab}</TabsContent>
            <TabsContent value="signed">{signedTab}</TabsContent>
          </Tabs>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export default EmbedDialog;
