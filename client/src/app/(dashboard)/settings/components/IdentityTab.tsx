'use client';

/**
 * Identity (SCIM): connect the organization's identity provider (Okta, Microsoft Entra ID,
 * OneLogin, JumpCloud, Google Workspace) so people and groups are provisioned and removed
 * automatically, and map directory groups to organization roles.
 */

import { InfoHint } from '@/components/ui/InfoHint';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { notify } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';
import { getBackendUrl } from '@/utils/backendUrl';
import type { TabComponentProps } from '../page';
import { dialog } from '@/lib/ui/dialog';
import { UiText, useUiText } from '@/lib/i18n/uiText';

interface ScimTokenRow {
  id: string;
  name: string;
  hint: string;
  created_at: string | null;
  last_used_at: string | null;
  status: 'active' | 'revoked';
}

interface DirectoryGroup {
  id: string;
  name: string;
  role: string | null;
  members: number;
  source?: string;
}

interface SsoStatus {
  provider: string;
  keycloak: { configured: boolean; host: string | null; realm: string | null; client_id: string | null };
  groups_by_source: Record<string, number>;
}

const ROLES = ['org_admin', 'org_security_admin', 'org_people_admin', 'org_billing_admin', 'org_member', 'org_auditor', 'org_viewer'];
const GROUP_PAGE = 20;

function Copyable({ value }: { value: string }) {
  const uiText = useUiText();
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <code className="break-all rounded bg-muted px-1 py-0.5 font-mono text-xs">{value}</code>
      <Button variant="ghost" size="icon" aria-label={uiText("Copy")} onClick={() => void navigator.clipboard.writeText(value)}>
        <Copy />
      </Button>
    </span>
  );
}

function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (n: number) => void }) {
  if (total <= pageSize) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const last = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-end gap-2 pt-2">
      <span className="text-sm text-muted-foreground">{from}–{to} of {total}</span>
      <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}><UiText s="Previous" /></Button>
      <Button variant="outline" size="sm" disabled={page >= last} onClick={() => onPage(page + 1)}><UiText s="Next" /></Button>
    </div>
  );
}

export default function IdentityTab(_: TabComponentProps) {
  const t = useTranslations('settings.identity');
  const message = notify;
  const [tokens, setTokens] = useState<ScimTokenRow[]>([]);
  const [groups, setGroups] = useState<DirectoryGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [sso, setSso] = useState<SsoStatus | null>(null);
  const [groupPage, setGroupPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [tk, gr] = await Promise.all([
        fetchApi<{ tokens: ScimTokenRow[] }>('api/scim/tokens'),
        fetchApi<{ groups: DirectoryGroup[] }>('api/scim/groups'),
      ]);
      setTokens(tk.tokens || []);
      setGroups(gr.groups || []);
      fetchApi<SsoStatus>('api/scim/sso-status').then(setSso).catch(() => setSso(null));
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    load();
  }, [load]);

  const createToken = async () => {
    try {
      const res = await fetchApi<{ token: string }>('api/scim/tokens', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim() || t('default_token_name') }),
        headers: { 'Content-Type': 'application/json' },
      });
      setCreatedToken(res.token);
      setName('');
      load();
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const revoke = (row: ScimTokenRow) =>
    dialog.confirm({
      title: t('revoke_confirm', { name: row.name }),
      content: t('revoke_confirm_desc'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await fetchApi(`api/scim/tokens/${row.id}`, { method: 'DELETE' });
          message.success(t('revoked'));
          load();
        } catch (e) {
          message.error((e as Error).message);
        }
      },
    });

  const setRole = async (group: DirectoryGroup, role: string | null) => {
    try {
      await fetchApi(`api/scim/groups/${group.id}/role`, {
        method: 'PUT',
        body: JSON.stringify({ role }),
        headers: { 'Content-Type': 'application/json' },
      });
      setGroups((gs) => gs.map((g) => (g.id === group.id ? { ...g, role } : g)));
      message.success(t('role_saved'));
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const isKeycloak = sso?.provider === 'keycloak';
  const keycloakGroups = sso?.groups_by_source?.keycloak ?? 0;
  const signInLabel = isKeycloak
    ? t('sso_provider_managed')
    : sso?.provider
      ? t('sso_provider_sso')
      : t('sso_unknown');
  const baseUrl = `${typeof window !== 'undefined' ? window.location.origin : getBackendUrl()}/api/scim/v2`;
  const groupPages = Math.max(1, Math.ceil(groups.length / GROUP_PAGE));
  const safeGroupPage = Math.min(groupPage, groupPages);
  const groupRows = groups.slice((safeGroupPage - 1) * GROUP_PAGE, safeGroupPage * GROUP_PAGE);

  return (
    <AicserUi>
      <div className="flex flex-col gap-4">
        <Card>
          <CardContent className="flex flex-col gap-2">
            <h3 className="m-0 text-sm font-medium">{t('sso_title')}</h3>
            {sso ? (
              <div className="flex flex-col gap-1.5">
                <p className="m-0 text-sm">
                  {t('sso_provider')}: <span className="font-medium">{signInLabel}</span>
                </p>
                {isKeycloak ? (
                  <p className="m-0 text-sm text-muted-foreground">
                    {keycloakGroups > 0
                      ? t('sso_keycloak_groups_on', { count: keycloakGroups })
                      : t('sso_keycloak_groups_waiting')}
                  </p>
                ) : (
                  <p className="m-0 text-sm text-muted-foreground">{t('sso_non_keycloak')}</p>
                )}
              </div>
            ) : (
              <p className="m-0 text-sm text-muted-foreground">{t('sso_unknown')}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex flex-col gap-3">
            <h3 className="m-0 text-sm font-medium">
              {t('connect_title')}
              <InfoHint text={t('connect_desc')} />
            </h3>
            <p className="m-0 text-sm">
              {t('base_url')}{' '}
              {/* The app's own public address: it forwards /api/* to the server. The build-time
                  backend URL is often an internal host an identity provider can't reach. */}
              <Copyable value={baseUrl} />
            </p>
            <div className="flex w-full max-w-lg gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('token_name_ph')} maxLength={128} />
              <Button onClick={() => void createToken()}>
                <Plus />
                {t('create_token')}
              </Button>
            </div>
            {loading && tokens.length === 0 ? (
              <div className="flex flex-col gap-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('col_name')}</TableHead>
                    <TableHead>{t('col_token')}</TableHead>
                    <TableHead>{t('col_last_used')}</TableHead>
                    <TableHead>{t('col_status')}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tokens.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="whitespace-normal">
                        <Empty description={t('no_tokens')} />
                      </TableCell>
                    </TableRow>
                  ) : tokens.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-normal">{r.name}</TableCell>
                      <TableCell><code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{r.hint}</code></TableCell>
                      <TableCell>{r.last_used_at ? new Date(r.last_used_at).toLocaleString() : t('never')}</TableCell>
                      <TableCell>
                        <Badge
                          variant={r.status === 'active' ? 'secondary' : 'outline'}
                          className={r.status === 'active' ? 'bg-green-600/15 text-green-700 dark:text-green-400' : undefined}
                        >
                          {t(`status_${r.status}`)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {r.status === 'active' ? (
                          <Button variant="destructive" size="sm" onClick={() => revoke(r)}>
                            <Trash2 />
                            {t('revoke')}
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex flex-col gap-3">
            <h3 className="m-0 text-sm font-medium">
              {t('groups_title')}
              <InfoHint text={t('groups_desc')} />
            </h3>
            {isEnterpriseEdition() ? (
              // Title, department and manager from the directory place people on the org chart (Company › People).
              <p className="m-0 text-sm text-muted-foreground">
                {t.rich('placement_note', { chart: (c) => <a href="/company?tab=chart" className="underline-offset-2 hover:underline">{c}</a> })}
              </p>
            ) : null}
            {loading && groups.length === 0 ? (
              <div className="flex flex-col gap-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('col_group')}</TableHead>
                      <TableHead className="text-right">{t('col_members')}</TableHead>
                      <TableHead>{t('col_role')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {groups.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={3} className="whitespace-normal">
                          <Empty description={t('no_groups')} />
                        </TableCell>
                      </TableRow>
                    ) : groupRows.map((g) => {
                      const source = ['keycloak', 'scim', 'manual'].includes(g.source || '') ? g.source : 'scim';
                      return (
                        <TableRow key={g.id}>
                          <TableCell className="whitespace-normal">
                            <span className="inline-flex items-center gap-1.5">
                              <span>{g.name}</span>
                              <Badge variant="outline">{t(`source_${source}` as never)}</Badge>
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{g.members}</TableCell>
                          <TableCell>
                            <NativeSelect
                              size="sm"
                              className="w-52"
                              aria-label={t('col_role')}
                              value={g.role ?? '__none__'}
                              onChange={(e) => void setRole(g, e.target.value === '__none__' ? null : e.target.value)}
                            >
                              <NativeSelectOption value="__none__">{t('role_none')}</NativeSelectOption>
                              {ROLES.map((role) => (
                                <NativeSelectOption key={role} value={role}>{t(`role_${role}`)}</NativeSelectOption>
                              ))}
                            </NativeSelect>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                <Pager page={safeGroupPage} pageSize={GROUP_PAGE} total={groups.length} onPage={setGroupPage} />
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!createdToken} onOpenChange={(open) => { if (!open) setCreatedToken(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('token_created_title')}</DialogTitle>
            <DialogDescription className="sr-only">{t('token_once')}</DialogDescription>
          </DialogHeader>
          <Alert variant="warning" title={t('token_once')} />
          {createdToken ? <Copyable value={createdToken} /> : null}
          <DialogFooter>
            <Button onClick={() => setCreatedToken(null)}>{t('done')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AicserUi>
  );
}
