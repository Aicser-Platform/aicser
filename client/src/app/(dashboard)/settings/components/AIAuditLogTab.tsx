'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Empty } from '@/components/aicser-ui/empty';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { PermissionGuard } from '@/components/PermissionGuard';
import { Permission } from '@/hooks/usePermissions';
import { fetchApi, fetchApiBlob } from '@/utils/api';
import { UiText } from '@/lib/i18n/uiText';

// Read side of llm_audit_log (server/ee/modules/ai/services/audit_log_service.py) —
// every LLM call the platform makes is already recorded there (model, node,
// tokens, latency, outcome, conversation_id); this is the first UI over it.
// Same org-admin gate as the AI Quality tab it sits next to (audit:view).

interface AuditLogRow {
  id: string;
  created_at: string | null;
  user_id: string | null;
  user_name?: string | null;
  request_id?: string | null;
  cost_usd?: number | null;
  conversation_id: string | null;
  provider: string | null;
  model: string | null;
  analysis_mode: string | null;
  node_name: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  latency_ms: number | null;
  success: boolean | null;
  outcome: string | null;
  error_code: string | null;
}

const PAGE_SIZE = 50;

/** Every AI call. Shown under AI quality, which owns the date range. */
export const AIAuditLogTab: React.FC<{ days: number }> = ({ days }) => {
  const t = useTranslations('settings.ai_audit_log');
  const router = useRouter();
  const { currentOrganization } = useOrganizationStore();
  const [outcome, setOutcome] = useState<string | undefined>(undefined);
  const [nodeName, setNodeName] = useState<string | undefined>(undefined);
  const [nodeOptions, setNodeOptions] = useState<string[]>([]);
  const [rows, setRows] = useState<AuditLogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [sums, setSums] = useState<{ calls: number; failed: number; prompt_tokens: number; completion_tokens: number; cost_usd: number } | null>(null);
  const locale = useLocale();
  const num = new Intl.NumberFormat(locale);
  const money = (v: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', ...(v < 1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 }) }).format(v);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!currentOrganization?.id) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        organization_id: String(currentOrganization.id),
        days: String(days),
        limit: String(PAGE_SIZE),
        offset: String((page - 1) * PAGE_SIZE),
      });
      if (outcome) params.set('outcome', outcome);
      if (nodeName) params.set('node_name', nodeName);
      const res = await fetchApi(`ai/audit-log/llm-calls?${params.toString()}`);
      setRows(res?.items || []);
      setTotal(res?.total || 0);
      setSums(res?.totals ?? null);
    } catch (err) {
      console.error('[AIAuditLogTab]', err);
      setError(t('load_error'));
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [currentOrganization?.id, days, outcome, nodeName, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Node filter options come from the server (distinct values actually seen)
  // rather than a hardcoded list, since node names change as the AI pipeline evolves.
  useEffect(() => {
    if (!currentOrganization?.id) return;
    const params = new URLSearchParams({ organization_id: String(currentOrganization.id), days: '30' });
    fetchApi(`ai/audit-log/llm-calls/nodes?${params.toString()}`)
      .then((res) => setNodeOptions(res?.nodes || []))
      .catch(() => setNodeOptions([]));
  }, [currentOrganization?.id]);

  // Filter changes reset to page 1 — otherwise a narrower result set can strand the view past its own last page.
  useEffect(() => {
    setPage(1);
  }, [days, outcome, nodeName]);


  // Every AI call in the chosen period, for auditors (prompt and answer as hashes only).
  async function exportCsv() {
    if (!currentOrganization?.id) return;
    const { blob, filename } = await fetchApiBlob(
      `ai/audit-log/llm-calls/export?organization_id=${encodeURIComponent(String(currentOrganization.id))}&days=${days}`,
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || 'ai-calls.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, total);
  const last = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AicserUi>
      <PermissionGuard permission={Permission.AUDIT_VIEW} fallback={<Alert variant="warning" title={t('no_permission')} />}>
        <Card>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="m-0 text-sm font-medium">{t('subtitle')}</h3>
              <div className="flex flex-wrap items-center gap-2">
                <NativeSelect
                  aria-label={t('filter_outcome')}
                  className="w-40"
                  value={outcome ?? ''}
                  onChange={(e) => setOutcome(e.target.value || undefined)}
                >
                  <NativeSelectOption value="">{t('filter_outcome')}</NativeSelectOption>
                  <NativeSelectOption value="success">{t('outcome_success')}</NativeSelectOption>
                  <NativeSelectOption value="error">{t('outcome_error')}</NativeSelectOption>
                </NativeSelect>
                <Combobox
                  aria-label={t('filter_node')}
                  className="w-52"
                  placeholder={t('filter_node')}
                  value={nodeName ?? ''}
                  onChange={(v) => setNodeName(v || undefined)}
                  options={[
                    { value: '', label: t('filter_node') },
                    ...nodeOptions.map((n) => ({ value: n, label: n })),
                  ]}
                />
                <Button variant="outline" disabled={!currentOrganization?.id} onClick={() => void exportCsv()}>
                  <Download />
                  {t('export_csv')}
                </Button>
              </div>
            </div>

            {error ? <Alert variant="destructive" title={error} /> : null}

            {loading && rows.length === 0 ? (
              <div className="flex justify-center py-10"><Spinner className="size-6" /></div>
            ) : rows.length === 0 && !error ? (
              <Empty description={t('empty')} />
            ) : rows.length === 0 ? null : (
              <>
                {loading ? <Spinner /> : null}
                {sums ? (
                  // The period at a glance, for what is filtered.
                  <p className="m-0 mb-2 text-sm text-muted-foreground">
                    {t('totals', { calls: num.format(sums.calls), failed: num.format(sums.failed), input: num.format(sums.prompt_tokens),
                      output: num.format(sums.completion_tokens), cost: money(sums.cost_usd) })}
                  </p>
                ) : null}
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('col_time')}</TableHead>
                      <TableHead>{t('col_user')}</TableHead>
                      <TableHead>{t('col_node')}</TableHead>
                      <TableHead>{t('col_mode')}</TableHead>
                      <TableHead>{t('col_model')}</TableHead>
                      <TableHead className="text-right">{t('col_tokens_in')}</TableHead>
                      <TableHead className="text-right">{t('col_tokens_out')}</TableHead>
                      <TableHead className="text-right">{t('col_cost')}</TableHead>
                      <TableHead>{t('col_latency')}</TableHead>
                      <TableHead>{t('col_outcome')}</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r) => {
                      const failed = r.success === false || r.outcome === 'error';
                      const outcomeBadge = (
                        <Badge
                          variant={failed ? 'destructive' : 'secondary'}
                          className={failed ? undefined : 'bg-green-600/15 text-green-700 dark:text-green-400'}
                        >
                          {failed ? (r.error_code || t('outcome_error')) : t('outcome_success')}
                        </Badge>
                      );
                      return (
                        <TableRow key={r.id}>
                          <TableCell>{r.created_at ? new Date(r.created_at).toLocaleString() : '—'}</TableCell>
                          <TableCell>
                            {r.user_name ? <span title={r.user_id ?? undefined}>{r.user_name}</span>
                              : r.user_id ? <code className="font-mono text-xs">{r.user_id.slice(0, 8)}</code> : '—'}
                          </TableCell>
                          <TableCell className="whitespace-normal">{r.node_name || '—'}</TableCell>
                          <TableCell>{r.analysis_mode || '—'}</TableCell>
                          <TableCell className="whitespace-normal">
                            <span className="inline-flex items-center gap-1">
                              {r.provider ? <Badge variant="outline">{r.provider}</Badge> : null}
                              <span className="text-xs">{r.model || '—'}</span>
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{num.format(r.prompt_tokens)}</TableCell>
                          <TableCell className="text-right tabular-nums">{num.format(r.completion_tokens)}</TableCell>
                          <TableCell className="text-right tabular-nums">{r.cost_usd != null ? money(r.cost_usd) : '—'}</TableCell>
                          <TableCell>{r.latency_ms != null ? `${(r.latency_ms / 1000).toFixed(1)}s` : '—'}</TableCell>
                          <TableCell>
                            {failed && r.error_code ? (
                              <Tooltip>
                                <TooltipTrigger asChild><span className="inline-flex">{outcomeBadge}</span></TooltipTrigger>
                                <TooltipContent>{r.error_code}</TooltipContent>
                              </Tooltip>
                            ) : outcomeBadge}
                          </TableCell>
                          <TableCell>
                            {r.request_id?.startsWith('agent:') ? (
                              <Button variant="ghost" size="sm" onClick={() => router.push(`/my-work?tab=tasks&task=${encodeURIComponent(r.request_id!.slice(6))}`)}>
                                {t('open_task')}
                              </Button>
                            ) : r.conversation_id ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => router.push(`/chat?conversation=${encodeURIComponent(r.conversation_id!)}`)}
                              >
                                {t('open_conversation')}
                              </Button>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <span className="text-sm text-muted-foreground">{from}–{to} of {total}</span>
                  <span className="text-sm text-muted-foreground">{t('pagination_total', { count: total })}</span>
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}><UiText s="Previous" /></Button>
                  <Button variant="outline" size="sm" disabled={page >= last} onClick={() => setPage(page + 1)}><UiText s="Next" /></Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </PermissionGuard>
    </AicserUi>
  );
};

export default AIAuditLogTab;
