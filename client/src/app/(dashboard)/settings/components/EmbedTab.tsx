import Link from 'next/link';
import { StatusTag, humanizeStatus } from '@/components/ui/StatusTag';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Palette, Plus, Trash2 } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import { FeatureGate } from '@/ee';
import { EmbedDeveloperGuide } from './embed/EmbedDeveloperGuide';
import { fetchApi, handleUpgradeRequiredError } from '@/utils/api';
import { EmbedResourcePicker, useEmbedResources } from './embed/EmbedResourcePicker';
import { PermissionGuard } from '@/components/PermissionGuard';
import { Permission } from '@/hooks/usePermissions';
import { EmbedCodePanel } from '@/components/embed/EmbedCodePanel';
import { onThisApp, pickPrimaryEmbedUrl } from '@/utils/embedSnippet';
import type { TabComponentProps } from '../page';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/aicser-ui/accordion';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { ConfirmButton } from '@/components/aicser-ui/confirm';
import { Badge } from '@/components/aicser-ui/badge';
import { Empty } from '@/components/aicser-ui/empty';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { friendlyError } from '@/utils/friendlyError';

type EmbedScope = 'dashboard' | 'chart' | 'chat';

export interface EmbedTheme {
  primary_color?: string | null;
  logo_url?: string | null;
  font_family?: string | null;
  mode?: 'light' | 'dark' | 'auto' | null;
  hide_aicser_branding?: boolean;
}

export interface EmbedTokenRecord {
  id: string;
  name: string;
  scopes: EmbedScope[];
  resource_id?: string | null;
  allowed_domains?: string[];
  created_at: string;
  expires_at: string;
  status: string;
  token_preview?: string;
  theme?: EmbedTheme | null;
  download?: EmbedDownload;
  kind?: string | null;
}

type EmbedDownload = 'none' | 'image' | 'data';

interface EmbedTokenCreated extends EmbedTokenRecord {
  token: string;
  embed_urls?: Record<string, string>;
}

type ThemeMode = '' | 'light' | 'dark' | 'auto';

type ThemeFormState = {
  theme_primary_color: string;
  theme_logo_url: string;
  theme_font_family: string;
  theme_mode: ThemeMode;
  theme_hide_branding: boolean;
};

type CreateFormState = ThemeFormState & {
  name: string;
  scopes: EmbedScope[];
  resource_id: string;
  allowed_domains: string;
  expires_in_hours: number;
  download: EmbedDownload;
};

const EMBED_PAGE_SIZE = 8;

// Chart scope now works end-to-end: GET /charts/embed/{id} previously
// queried a `widgets` table with `config`/`settings` columns that don't
// exist (real charts live in the `charts` table, `chart_query`/
// `chart_options`) and checked a `widget.settings.embed_token` that nothing
// ever wrote — it 500'd on every single request. Rewritten to query the
// real table and verify through this same JWT embed-token system (the one
// this form mints), so re-enabled here.
//
// Chat scope on *this* generic token is genuinely dead: the chat-embed page
// requires a full authenticated session (a different JWT secret than embed
// tokens use), so a token minted with this scope silently does nothing when
// used. It used to be listed here as "Chat (coming soon)", which read as
// "chat embedding doesn't exist yet" — misleading, since it does: the
// AI Agents page is the real, working chat-embed path (its own
// embed_jwt/anonymous token system, unrelated to this one). Rather than
// keep a perpetually-disabled option pointing at a mechanism that was never
// going to be finished, "chat" is dropped from this checklist entirely so
// there's one obvious way to embed chat, not two — one broken, one not.
const SCOPE_OPTIONS: { label: string; value: EmbedScope; disabled?: boolean }[] = [
  { label: 'Dashboard', value: 'dashboard' },
  { label: 'Chart', value: 'chart' },
];

function emptyTheme(): ThemeFormState {
  return {
    theme_primary_color: '',
    theme_logo_url: '',
    theme_font_family: '',
    theme_mode: '',
    theme_hide_branding: false,
  };
}

function emptyCreate(): CreateFormState {
  return {
    ...emptyTheme(),
    name: '',
    scopes: ['dashboard'],
    resource_id: '',
    allowed_domains: '',
    expires_in_hours: 720,
    download: 'none',
  };
}

function colorToHex(value: { toHexString: () => string } | string | undefined | null): string | undefined {
  if (!value) return undefined;
  if (typeof value === 'object') return value.toHexString() || undefined;
  return value || undefined;
}

function pickerHex(value: string): string {
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [r, g, b] = [trimmed[1], trimmed[2], trimmed[3]];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return '#000000';
}

function HexColorField({ id, value, onChange, label }: { id: string; value: string; onChange: (value: string) => void; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-label={label}
        value={pickerHex(value)}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-10 shrink-0 cursor-pointer rounded-lg border border-input bg-transparent p-0.5"
      />
      <Input id={id} value={value} placeholder="#RRGGBB" spellCheck={false} className="font-mono" onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function EmbedThemeFields({
  value,
  onChange,
  idPrefix,
}: {
  value: ThemeFormState;
  onChange: (patch: Partial<ThemeFormState>) => void;
  idPrefix: string;
}) {
  const t = useTranslations('settings');
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-color`}>{t('embed_theme_primary_color')}</FieldLabel>
        <HexColorField
          id={`${idPrefix}-color`}
          label={t('embed_theme_primary_color')}
          value={value.theme_primary_color}
          onChange={(theme_primary_color) => onChange({ theme_primary_color })}
        />
        <FieldDescription>{t('embed_theme_primary_color_help')}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-logo`}>{t('embed_theme_logo_url')}</FieldLabel>
        <Input
          id={`${idPrefix}-logo`}
          placeholder="https://yourcompany.com/logo.png"
          value={value.theme_logo_url}
          onChange={(event) => onChange({ theme_logo_url: event.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-font`}>{t('embed_theme_font_family')}</FieldLabel>
        <Input
          id={`${idPrefix}-font`}
          placeholder="'Inter', sans-serif"
          value={value.theme_font_family}
          onChange={(event) => onChange({ theme_font_family: event.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-mode`}>{t('embed_theme_mode')}</FieldLabel>
        <NativeSelect
          id={`${idPrefix}-mode`}
          className="w-full"
          value={value.theme_mode}
          onChange={(event) => {
            const next = event.target.value;
            onChange({ theme_mode: next === 'light' || next === 'dark' || next === 'auto' ? next : '' });
          }}
        >
          <NativeSelectOption value="">{t('embed_theme_mode_auto_placeholder')}</NativeSelectOption>
          <NativeSelectOption value="light">{t('embed_theme_mode_light')}</NativeSelectOption>
          <NativeSelectOption value="dark">{t('embed_theme_mode_dark')}</NativeSelectOption>
          <NativeSelectOption value="auto">{t('embed_theme_mode_auto')}</NativeSelectOption>
        </NativeSelect>
      </Field>
      <FeatureGate feature="embed_isv" inline>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={value.theme_hide_branding} onCheckedChange={(checked) => onChange({ theme_hide_branding: checked === true })} />
          {t('embed_theme_hide_branding')}
        </label>
      </FeatureGate>
    </>
  );
}

function RowPager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  if (total <= 0) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const safe = Math.min(page, pages - 1);
  const start = safe * pageSize + 1;
  const end = Math.min(total, (safe + 1) * pageSize);
  return (
    <div className="flex items-center justify-end gap-2">
      <span className="text-sm text-muted-foreground">{start}–{end} / {total}</span>
      <Button type="button" variant="outline" size="icon" aria-label="Previous" disabled={safe <= 0} onClick={() => onPage(safe - 1)}>
        <ChevronLeft />
      </Button>
      <Button type="button" variant="outline" size="icon" aria-label="Next" disabled={safe >= pages - 1} onClick={() => onPage(safe + 1)}>
        <ChevronRight />
      </Button>
    </div>
  );
}

export const EmbedTab: React.FC<TabComponentProps> = () => {
  const t = useTranslations('settings');
  const tEmbed = useTranslations('embed_modal');
  const [createForm, setCreateForm] = useState<CreateFormState>(emptyCreate);
  const [createErrors, setCreateErrors] = useState<{ name?: string; scopes?: string; resource_id?: string }>({});
  const [themeForm, setThemeForm] = useState<ThemeFormState>(emptyTheme);
  const [tokens, setTokens] = useState<EmbedTokenRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createdToken, setCreatedToken] = useState<EmbedTokenCreated | null>(null);
  const [editingThemeToken, setEditingThemeToken] = useState<EmbedTokenRecord | null>(null);
  const [savingTheme, setSavingTheme] = useState(false);
  const [selectedEmbedScope, setSelectedEmbedScope] = useState<string>('dashboard');
  const [embedPage, setEmbedPage] = useState(0);
  const embedResources = useEmbedResources();
  const resourceName = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of [...embedResources.dashboards, ...embedResources.charts]) m.set(r.id, r.name);
    return m;
  }, [embedResources.dashboards, embedResources.charts]);

  const loadTokens = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchApi('/api/embed/tokens');
      setTokens(res.tokens || []);
    } catch {
      message.error(tEmbed('failed_load_embeds'));
    } finally {
      setLoading(false);
    }
  }, [tEmbed]);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  const closeCreateModal = () => {
    setShowCreateModal(false);
    setCreateForm(emptyCreate());
    setCreateErrors({});
  };

  const closeThemeModal = () => {
    setEditingThemeToken(null);
    setThemeForm(emptyTheme());
  };

  const handleCreate = async (values: {
    name: string;
    scopes: EmbedScope[];
    resource_id?: string;
    allowed_domains?: string;
    expires_in_hours?: number;
    download?: EmbedDownload;
    theme_primary_color?: { toHexString: () => string } | string;
    theme_logo_url?: string;
    theme_font_family?: string;
    theme_mode?: 'light' | 'dark' | 'auto';
    theme_hide_branding?: boolean;
  }) => {
    setCreating(true);
    try {
      const domains = (values.allowed_domains || '')
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);
      const primaryColor = colorToHex(values.theme_primary_color);
      const theme: EmbedTheme | undefined =
        primaryColor || values.theme_logo_url || values.theme_font_family || values.theme_mode || values.theme_hide_branding
          ? {
              primary_color: primaryColor || undefined,
              logo_url: values.theme_logo_url || undefined,
              font_family: values.theme_font_family || undefined,
              mode: values.theme_mode || undefined,
              hide_aicser_branding: values.theme_hide_branding || false,
            }
          : undefined;
      const created = await fetchApi('/api/embed/tokens', {
        method: 'POST',
        body: JSON.stringify({
          name: values.name,
          scopes: values.scopes,
          resource_id: values.resource_id || undefined,
          allowed_domains: domains,
          expires_in_hours: values.expires_in_hours || 720,
          download: values.download || 'none',
          theme,
        }),
      });
      closeCreateModal();
      setCreatedToken(created);
      void loadTokens();
    } catch (err) {
      if (!handleUpgradeRequiredError(err)) {
        message.error(friendlyError(err, t('embed_create_failed')));
      }
    } finally {
      setCreating(false);
    }
  };

  const submitCreate = () => {
    const errors: { name?: string; scopes?: string; resource_id?: string } = {};
    if (!createForm.name) errors.name = t('embed_name_required');
    if (!createForm.scopes.length) errors.scopes = t('embed_scopes_required');
    const needsResource = createForm.scopes.some((scope) => ['dashboard', 'chart', 'report'].includes(scope));
    if (needsResource && !createForm.resource_id) errors.resource_id = t('embed_resource_required');
    setCreateErrors(errors);
    if (errors.name || errors.scopes || errors.resource_id) return;
    void handleCreate({
      name: createForm.name,
      scopes: createForm.scopes,
      resource_id: createForm.resource_id || undefined,
      allowed_domains: createForm.allowed_domains,
      expires_in_hours: createForm.expires_in_hours,
      download: createForm.download,
      theme_primary_color: createForm.theme_primary_color || undefined,
      theme_logo_url: createForm.theme_logo_url,
      theme_font_family: createForm.theme_font_family,
      theme_mode: createForm.theme_mode || undefined,
      theme_hide_branding: createForm.theme_hide_branding,
    });
  };

  const handleRevoke = async (tokenId: string) => {
    try {
      await fetchApi(`/api/embed/tokens/${tokenId}`, { method: 'DELETE' });
      message.success(tEmbed('embed_revoked'));
      void loadTokens();
    } catch {
      message.error(tEmbed('failed_revoke_embed'));
    }
  };

  const handleUpdateTheme = async (values: ThemeFormState) => {
    if (!editingThemeToken) return;
    setSavingTheme(true);
    try {
      const primaryColor = colorToHex(values.theme_primary_color);
      const theme: EmbedTheme = {
        primary_color: primaryColor || undefined,
        logo_url: values.theme_logo_url || undefined,
        font_family: values.theme_font_family || undefined,
        mode: values.theme_mode || undefined,
        hide_aicser_branding: values.theme_hide_branding || false,
      };
      await fetchApi(`/api/embed/tokens/${editingThemeToken.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ theme }),
      });
      message.success(t('embed_theme_updated'));
      closeThemeModal();
      void loadTokens();
    } catch (err) {
      if (!handleUpgradeRequiredError(err)) {
        message.error(friendlyError(err, t('embed_theme_update_failed')));
      }
    } finally {
      setSavingTheme(false);
    }
  };

  const createdEmbedUrl = useMemo(() => {
    if (!createdToken?.embed_urls) return '';
    return onThisApp(
      createdToken.embed_urls[selectedEmbedScope] || pickPrimaryEmbedUrl(createdToken.embed_urls) || '',
    );
  }, [createdToken, selectedEmbedScope]);

  const embedScopeOptions = useMemo(() => {
    if (!createdToken?.embed_urls) return [];
    return Object.keys(createdToken.embed_urls).map((scope) => ({
      label: scope.charAt(0).toUpperCase() + scope.slice(1),
      value: scope,
    }));
  }, [createdToken]);

  useEffect(() => {
    if (embedScopeOptions.length > 0) {
      setSelectedEmbedScope(embedScopeOptions[0].value);
    }
  }, [embedScopeOptions]);

  const visibleTokens = useMemo(
    () => tokens.filter((tok) => !tok.kind || tok.kind === 'manual'),
    [tokens],
  );
  const embedPageSafe = Math.min(embedPage, Math.max(0, Math.ceil(visibleTokens.length / EMBED_PAGE_SIZE) - 1));
  const embedRows = visibleTokens.slice(embedPageSafe * EMBED_PAGE_SIZE, (embedPageSafe + 1) * EMBED_PAGE_SIZE);

  const domainsWarning = !(createForm.allowed_domains || '').trim();

  return (
    <PermissionGuard
      permission={[Permission.EMBED_CREATE, Permission.EMBED_VIEW]}
      fallback={
        <AicserUi>
          <Alert variant="warning" title={t('embed_no_permission')}>
            {t('embed_no_permission_desc')}
          </Alert>
        </AicserUi>
      }
    >
      <AicserUi>
        <div className="flex flex-col gap-5">
          <EmbedDeveloperGuide />

          <Card>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="m-0 text-sm font-medium">{t('embed_tokens_title')}</h3>
                <PermissionGuard permission={Permission.EMBED_CREATE}>
                  <Button type="button" onClick={() => setShowCreateModal(true)}>
                    <Plus />
                    {t('embed_create_token')}
                  </Button>
                </PermissionGuard>
              </div>
              {loading ? (
                <div className="flex justify-center py-2">
                  <Spinner />
                </div>
              ) : null}
              {!loading && visibleTokens.length === 0 ? <Empty /> : null}
              {visibleTokens.length > 0 ? (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('name')}</TableHead>
                        <TableHead>{t('embed_scopes')}</TableHead>
                        <TableHead>{t('embed_resource')}</TableHead>
                        <TableHead>{t('embed_download')}</TableHead>
                        <TableHead>{t('created_at')}</TableHead>
                        <TableHead>{t('status')}</TableHead>
                        <TableHead className="text-right">
                          <span className="sr-only">{t('col_actions')}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {embedRows.map((record) => (
                        <TableRow key={record.id}>
                          <TableCell>{record.name}</TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              {(record.scopes || []).map((scope) => (
                                <Badge key={scope} variant="outline">{scope}</Badge>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell>
                            {record.resource_id ? (
                              <span title={record.resource_id}>{resourceName.get(record.resource_id) ?? record.resource_id}</span>
                            ) : '—'}
                          </TableCell>
                          <TableCell>
                            {t(record.download === 'data' ? 'embed_download_data' : record.download === 'image' ? 'embed_download_image' : 'embed_download_none')}
                          </TableCell>
                          <TableCell>{record.created_at ? new Date(record.created_at).toLocaleString() : '—'}</TableCell>
                          <TableCell>
                            <StatusTag tone={record.status === 'active' ? 'ok' : 'error'}>{humanizeStatus(record.status)}</StatusTag>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                title={t('embed_edit_theme')}
                                aria-label={t('embed_edit_theme')}
                                disabled={record.status !== 'active'}
                                onClick={() => {
                                  setEditingThemeToken(record);
                                  setThemeForm({
                                    theme_primary_color: record.theme?.primary_color || '',
                                    theme_logo_url: record.theme?.logo_url || '',
                                    theme_font_family: record.theme?.font_family || '',
                                    theme_mode: record.theme?.mode || '',
                                    theme_hide_branding: record.theme?.hide_aicser_branding || false,
                                  });
                                }}
                              >
                                <Palette />
                              </Button>
                              <ConfirmButton
                                variant="destructive"
                                size="icon"
                                title={t('embed_revoke')}
                                aria-label={t('embed_revoke')}
                                disabled={record.status !== 'active'}
                                confirmation={{
                                  title: t('embed_revoke_confirm'),
                                  okText: t('yes'),
                                  cancelText: t('no'),
                                }}
                                onConfirm={() => void handleRevoke(record.id)}
                              >
                                <Trash2 />
                              </ConfirmButton>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <RowPager page={embedPageSafe} pageSize={EMBED_PAGE_SIZE} total={visibleTokens.length} onPage={setEmbedPage} />
                </>
              ) : null}
            </CardContent>
          </Card>

          <Link href="/agents?view=mine" className="text-sm text-primary underline-offset-4 hover:underline">
            {t('embed_agents_moved')}
          </Link>
        </div>

        <Dialog open={showCreateModal} onOpenChange={(open) => { if (!open) closeCreateModal(); }}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{t('embed_create_token')}</DialogTitle>
            </DialogHeader>
            <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); submitCreate(); }}>
              <Field data-invalid={createErrors.name ? true : undefined}>
                <FieldLabel htmlFor="embed-name">{t('name')}</FieldLabel>
                <Input
                  id="embed-name"
                  placeholder={t('embed_name_placeholder')}
                  value={createForm.name}
                  aria-invalid={createErrors.name ? true : undefined}
                  onChange={(event) => {
                    setCreateForm((form) => ({ ...form, name: event.target.value }));
                    setCreateErrors((errors) => ({ ...errors, name: undefined }));
                  }}
                />
                <FieldError>{createErrors.name}</FieldError>
              </Field>
              <Field data-invalid={createErrors.scopes ? true : undefined}>
                <FieldLabel>{t('embed_scopes')}</FieldLabel>
                <div className="flex flex-wrap gap-4">
                  {SCOPE_OPTIONS.map((option) => (
                    <label key={option.value} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={createForm.scopes.includes(option.value)}
                        disabled={option.disabled}
                        onCheckedChange={(checked) => {
                          setCreateForm((form) => {
                            const next = new Set(form.scopes);
                            if (checked === true) next.add(option.value);
                            else next.delete(option.value);
                            const scopes = SCOPE_OPTIONS.map((item) => item.value).filter((item) => next.has(item));
                            return { ...form, scopes };
                          });
                          setCreateErrors((errors) => ({ ...errors, scopes: undefined, resource_id: undefined }));
                        }}
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
                <FieldError>{createErrors.scopes}</FieldError>
              </Field>
              <Field data-invalid={createErrors.resource_id ? true : undefined}>
                <FieldLabel>{t('embed_resource')}</FieldLabel>
                <EmbedResourcePicker
                  scopes={createForm.scopes}
                  value={createForm.resource_id || undefined}
                  onChange={(next) => {
                    setCreateForm((form) => ({ ...form, resource_id: next ?? '' }));
                    setCreateErrors((errors) => ({ ...errors, resource_id: undefined }));
                  }}
                />
                <FieldDescription>{t('embed_resource_help')}</FieldDescription>
                <FieldError>{createErrors.resource_id}</FieldError>
              </Field>
              <Field>
                <FieldLabel htmlFor="embed-domains">{t('embed_allowed_domains')}</FieldLabel>
                <Input
                  id="embed-domains"
                  placeholder="example.com, teams.microsoft.com"
                  value={createForm.allowed_domains}
                  onChange={(event) => setCreateForm((form) => ({ ...form, allowed_domains: event.target.value }))}
                />
                <FieldDescription className={domainsWarning ? 'text-amber-700 dark:text-amber-400' : undefined}>
                  {domainsWarning ? t('embed_allowed_domains_empty_warning') : t('embed_allowed_domains_help')}
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="embed-download">{t('embed_download')}</FieldLabel>
                <NativeSelect
                  id="embed-download"
                  className="w-full"
                  value={createForm.download}
                  onChange={(event) => setCreateForm((form) => ({ ...form, download: event.target.value as EmbedDownload }))}
                >
                  <NativeSelectOption value="none">{t('embed_download_none')}</NativeSelectOption>
                  <NativeSelectOption value="image">{t('embed_download_image')}</NativeSelectOption>
                  <NativeSelectOption value="data">{t('embed_download_data')}</NativeSelectOption>
                </NativeSelect>
                <FieldDescription>{t('embed_download_help')}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="embed-expires">{t('embed_expires_hours')}</FieldLabel>
                <NativeSelect
                  id="embed-expires"
                  className="w-full"
                  value={String(createForm.expires_in_hours)}
                  onChange={(event) => setCreateForm((form) => ({ ...form, expires_in_hours: Number(event.target.value) }))}
                >
                  <NativeSelectOption value="24">24 hours</NativeSelectOption>
                  <NativeSelectOption value="168">7 days</NativeSelectOption>
                  <NativeSelectOption value="720">30 days</NativeSelectOption>
                  <NativeSelectOption value="8760">1 year</NativeSelectOption>
                </NativeSelect>
                <FieldDescription>{t('embed_expires_help')}</FieldDescription>
              </Field>
              <Accordion type="single" collapsible>
                <AccordionItem value="branding" className="border-0">
                  <AccordionTrigger>{t('embed_branding_section')}</AccordionTrigger>
                  <AccordionContent className="flex flex-col gap-4">
                    <EmbedThemeFields
                      idPrefix="embed-create"
                      value={createForm}
                      onChange={(patch) => setCreateForm((form) => ({ ...form, ...patch }))}
                    />
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={closeCreateModal}>{t('cancel')}</Button>
                <Button type="submit" disabled={creating}>
                  {creating ? <Spinner /> : null}
                  {t('create_key')}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        <Dialog open={!!editingThemeToken} onOpenChange={(open) => { if (!open) closeThemeModal(); }}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{`${t('embed_edit_theme')}: ${editingThemeToken?.name || ''}`}</DialogTitle>
            </DialogHeader>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void handleUpdateTheme(themeForm);
              }}
            >
              <EmbedThemeFields idPrefix="embed-edit" value={themeForm} onChange={(patch) => setThemeForm((form) => ({ ...form, ...patch }))} />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={closeThemeModal}>{t('cancel')}</Button>
                <Button type="submit" disabled={savingTheme}>
                  {savingTheme ? <Spinner /> : null}
                  {t('save')}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        <Dialog open={!!createdToken} onOpenChange={(open) => { if (!open) setCreatedToken(null); }}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{t('embed_token_created_title')}</DialogTitle>
            </DialogHeader>
            {createdToken ? (
              <div className="flex flex-col gap-3">
                <Alert variant="info" title={t('embed_token_public_notice')} />
                {createdToken.allowed_domains?.length ? null : (
                  <Alert variant="warning" title={t('embed_token_no_domains_warning')} />
                )}
                {embedScopeOptions.length > 1 ? (
                  <NativeSelect
                    className="w-full"
                    aria-label={t('embed_scopes')}
                    value={selectedEmbedScope}
                    onChange={(event) => setSelectedEmbedScope(event.target.value)}
                  >
                    {embedScopeOptions.map((option) => (
                      <NativeSelectOption key={option.value} value={option.value}>{option.label}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                ) : null}
                <EmbedCodePanel
                  embedUrl={createdEmbedUrl}
                  token={createdToken.token}
                  title={createdToken.name}
                  iframeHeight={420}
                />
              </div>
            ) : null}
            <DialogFooter>
              <Button type="button" onClick={() => setCreatedToken(null)}>{t('done')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </AicserUi>
    </PermissionGuard>
  );
};
