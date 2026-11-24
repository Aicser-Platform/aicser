'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Download, RefreshCw, ShieldCheck } from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { DescriptionList } from '@/components/aicser-ui/description-list';
import { Empty } from '@/components/aicser-ui/empty';
import { Field, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify as message } from '@/lib/ui/notify';
import { ComplianceSettingsModal } from './ComplianceSettingsModal';
import { useTranslations } from 'next-intl';
import { Switch } from '@/components/aicser-ui/switch';
import { useProjectStore } from '@/stores/useProjectStore';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { PermissionGuard } from '@/components/PermissionGuard';
import { FeatureGate } from '@/ee';
import { Permission } from '@/hooks/usePermissions';
import { fetchApi, fetchApiBlob, handleUpgradeRequiredError } from '@/utils/api';
import type { TabComponentProps } from '../page';

/** True when an entry has anything worth expanding a row for — resource
 * reference or metadata beyond an empty object. Avoids showing an expand
 * chevron on rows with nothing behind it. */
function hasExpandableDetail(entry: AuditLogEntry): boolean {
  return Boolean(
    entry.resourceType ||
      entry.resourceId ||
      entry.orgId ||
      (entry.metadata && Object.keys(entry.metadata).length > 0)
  );
}

export interface AuditLogEntry {
  id: string;
  eventType?: string;
  category?: string;
  actorKind?: string;
  userName?: string | null;
  userId?: string | null;
  orgId?: string | null;
  action?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  statusCode?: number | null;
  durationMs?: number | null;
  createdAt?: string | null;
  metadata?: Record<string, unknown>;
}

// Server page size — also doubles as the "there might be more" signal: a full
// page back means there could be another one, matching the backend's own
// `limit`/`offset` pagination (server/ee/modules/platform/router.py's /audit).
/** What was done, readable: a route id ("data.get_data_source") becomes "Get data source"; older entries named
 * by method and a path full of ids ("get_0bbf…") stay as they are. */
export function eventLabel(eventType?: string): string {
  const value = (eventType || '').trim();
  const fn = /^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(value) ? value.split('.').pop() || '' : '';
  if (!fn) return value;
  const words = fn.replace(/_+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const PAGE_SIZE = 100;
const TABLE_PAGE = 20;

// Same categories AuditLogTab already colors via categoryColor() below —
// kept as the filter's option list too, so filtering never offers a category
// the table itself wouldn't render distinctly.
const FILTERABLE_CATEGORIES = ['auth', 'ai', 'data', 'admin', 'billing'];

function mapAuditRow(row: Record<string, unknown>): AuditLogEntry {
  return {
    id: String(row.id),
    eventType: (row.event_type ?? row.eventType) as string | undefined,
    category: row.category as string | undefined,
    userId: (row.user_id ?? row.userId ?? row.actorUserId) as string | null | undefined,
    orgId: (row.org_id ?? row.orgId) as string | null | undefined,
    action: row.action as string | null | undefined,
    resourceType: (row.resource_type ?? row.resourceType) as string | null | undefined,
    resourceId: (row.resource_id ?? row.resourceId) as string | null | undefined,
    statusCode: (row.status_code ?? row.statusCode) as number | null | undefined,
    durationMs: (row.duration_ms ?? row.durationMs) as number | null | undefined,
    createdAt: (row.created_at ?? row.createdAt) as string | null | undefined,
    metadata: (row.metadata as Record<string, unknown>) || {},
    actorKind: (row.actor_kind ?? 'person') as string,
    userName: (row.user_name ?? null) as string | null,
  };
}

const ACTOR_KINDS = ['person', 'agent', 'automation', 'ai', 'form', 'approval', 'email', 'sample'] as const;

function formatYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return formatYmd(d);
}

/** Local start or end of a YYYY-MM-DD, matching the old range picker's startOf/endOf('day').toISOString(). */
function dayBoundaryIso(ymd: string, end: boolean): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = end ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0);
  return dt.toISOString();
}

function categoryBadge(category?: string): { variant: 'secondary' | 'outline' | 'warning'; className?: string } {
  switch ((category || '').toLowerCase()) {
    case 'auth':
      return { variant: 'secondary', className: 'bg-violet-500/10 text-violet-600 dark:text-violet-400' };
    case 'ai':
      return { variant: 'secondary', className: 'bg-sky-500/10 text-sky-700 dark:text-sky-400' };
    case 'data':
      return { variant: 'secondary', className: 'bg-green-600/15 text-green-700 dark:text-green-400' };
    case 'admin':
      return { variant: 'warning', className: 'bg-orange-500/15 text-orange-700 dark:text-orange-300' };
    case 'billing':
      return { variant: 'warning' };
    default:
      return { variant: 'outline' };
  }
}

function actorBadge(kind?: string): { variant: 'secondary' | 'outline'; className?: string } {
  if (kind === 'agent') return { variant: 'secondary', className: 'bg-sky-500/10 text-sky-700 dark:text-sky-400' };
  if (kind === 'person') return { variant: 'outline' };
  return { variant: 'secondary', className: 'bg-violet-500/10 text-violet-600 dark:text-violet-400' };
}

export const AuditLogTab: React.FC<TabComponentProps> = ({ onSetAction }) => {
  const t = useTranslations('settings.audit');
  const { currentProject } = useProjectStore();
  const { currentOrganization } = useOrganizationStore();
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string | undefined>(undefined);
  const [actorFilter, setActorFilter] = useState<string | undefined>(undefined);
  const [since, setSince] = useState('');
  const [until, setUntil] = useState('');
  // Reads (every page and list opened) are logged but hidden by default: they bury who changed what.
  const [includeReads, setIncludeReads] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [complianceOpen, setComplianceOpen] = useState(false);
  const [tablePage, setTablePage] = useState(1);
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});

  const buildParams = useCallback(
    (offset: number) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (currentProject?.id) params.set('project_id', String(currentProject.id));
      if (currentOrganization?.id) params.set('organization_id', String(currentOrganization.id));
      if (categoryFilter) params.set('category', categoryFilter);
      if (actorFilter) params.set('actor_kind', actorFilter);
      if (since) params.set('since', dayBoundaryIso(since, false));
      if (until) params.set('until', dayBoundaryIso(until, true));
      if (includeReads) params.set('include_reads', 'true');
      return params;
    },
    [currentProject?.id, currentOrganization?.id, categoryFilter, actorFilter, since, until, includeReads]
  );

  // Resets to the first page — used on mount, on Refresh, and whenever the
  // category filter changes (a new filter means the old offset no longer
  // means the same thing).
  const fetchAuditLogs = useCallback(async () => {
    if (!currentOrganization?.id && !currentProject?.id) return;
    setLoading(true);
    setError(null);
    setTablePage(1);
    try {
      // fetchApi centralizes CE/EE auth-token resolution and org-header
      // injection — hand-rolling `Authorization: Bearer session.access_token`
      // here duplicated (and fell behind) that logic.
      const data = await fetchApi(`platform/audit?${buildParams(0).toString()}`);
      const rows: AuditLogEntry[] = (data.entries || data.events || []).map(mapAuditRow);
      setEntries(rows);
      setHasMore(rows.length === PAGE_SIZE);
    } catch (err) {
      console.error('[AuditLogTab]', err);
      if (!handleUpgradeRequiredError(err)) {
        setError(t('load_error'));
      }
      setEntries([]);
      setHasMore(false);
    } finally {
      setLoading(false);
    }
  }, [currentProject?.id, currentOrganization?.id, buildParams, t]);

  // Appends the next server page onto what's already loaded — the table's own
  // pagination continues to page through the growing local array 20 at a time.
  const loadMore = useCallback(async () => {
    if (!currentOrganization?.id && !currentProject?.id) return;
    setLoadingMore(true);
    try {
      const data = await fetchApi(`platform/audit?${buildParams(entries.length).toString()}`);
      const rows: AuditLogEntry[] = (data.entries || data.events || []).map(mapAuditRow);
      setEntries((prev) => [...prev, ...rows]);
      setHasMore(rows.length === PAGE_SIZE);
    } catch (err) {
      console.error('[AuditLogTab]', err);
      if (!handleUpgradeRequiredError(err)) {
        setError(t('load_error'));
      }
    } finally {
      setLoadingMore(false);
    }
  }, [currentProject?.id, currentOrganization?.id, buildParams, entries.length, t]);

  useEffect(() => {
    void fetchAuditLogs();
  }, [fetchAuditLogs]);

  // Compliance/audit teams need a file they can hand to an auditor or feed
  // into a SIEM, not just a scrollable table — the read endpoint caps at
  // 200 rows/page with no bulk path at all. Same auth + Content-Disposition
  // filename handling every other file export in this app already uses
  // (fetchApiBlob), pointed at the new streaming CSV endpoint.
  const handleExport = useCallback(async () => {
    if (!currentOrganization?.id && !currentProject?.id) return;
    setExporting(true);
    try {
      const { blob, filename } = await fetchApiBlob(
        `platform/audit/export?${buildParams(0).toString()}`
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename || 'audit-log.csv';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      console.error('[AuditLogTab] export failed', err);
      message.error(t('export_error'));
    } finally {
      setExporting(false);
    }
  }, [currentOrganization?.id, currentProject?.id, buildParams, t]);

  useEffect(() => {
    onSetAction?.(
      <AicserUi>
        <div className="flex items-center gap-2">
          <FeatureGate
            feature="compliance"
            fallback={
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex">
                    <Button variant="outline" disabled>
                      <Download />
                      {t('export_csv')}
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{t('enterprise_only_audit')}</TooltipContent>
              </Tooltip>
            }
          >
            <PermissionGuard permission={Permission.ORG_EDIT} fallback={null}>
              <Button variant="outline" onClick={() => setComplianceOpen(true)}>
                <ShieldCheck />
                {t('compliance_button')}
              </Button>
            </PermissionGuard>
            <Button variant="outline" disabled={exporting} onClick={() => void handleExport()}>
              {exporting ? <Spinner /> : <Download />}
              {t('export_csv')}
            </Button>
          </FeatureGate>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <Button variant="outline" size="icon" aria-label={t('refresh')} disabled={loading} onClick={() => void fetchAuditLogs()}>
                  {loading ? <Spinner /> : <RefreshCw />}
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{t('refresh')}</TooltipContent>
          </Tooltip>
        </div>
      </AicserUi>
    );
  }, [loading, exporting, onSetAction, fetchAuditLogs, handleExport]); // eslint-disable-line react-hooks/exhaustive-deps

  const renderExpandedDetail = (entry: AuditLogEntry) => {
    const metadataEntries = Object.entries(entry.metadata || {});
    const metadataText = JSON.stringify(entry.metadata, null, 2);
    const facts = [
      entry.resourceType
        ? { key: 'resource', label: t('details_resource'), value: `${entry.resourceType}${entry.resourceId ? ` · ${entry.resourceId}` : ''}` }
        : null,
      entry.orgId ? { key: 'org', label: t('details_org'), value: entry.orgId } : null,
    ].filter((item): item is { key: string; label: string; value: string } => item != null);
    return (
      <div className="flex flex-col gap-3 py-1">
        {facts.length > 0 ? <DescriptionList items={facts} /> : null}
        {metadataEntries.length > 0 ? (
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium">{t('details_metadata')}</span>
              <Button variant="ghost" size="icon" aria-label={t('details_metadata')} onClick={() => void navigator.clipboard.writeText(metadataText)}>
                <Copy />
              </Button>
            </div>
            <pre className="m-0 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-xs">{metadataText}</pre>
          </div>
        ) : null}
        {!entry.resourceType && !entry.resourceId && !entry.orgId && metadataEntries.length === 0 ? (
          <p className="m-0 text-sm text-muted-foreground">{t('details_none')}</p>
        ) : null}
      </div>
    );
  };

  const pageCount = Math.max(1, Math.ceil(entries.length / TABLE_PAGE));
  const safePage = Math.min(tablePage, pageCount);
  const visible = entries.slice((safePage - 1) * TABLE_PAGE, safePage * TABLE_PAGE);
  const applyRange = (startOffset: number) => {
    const end = shiftDays(0);
    setSince(startOffset === 0 ? end : shiftDays(startOffset));
    setUntil(end);
  };

  return (
    <AicserUi>
      <PermissionGuard permission={Permission.AUDIT_VIEW} fallback={<Alert variant="warning" title={t('no_permission')} />}>
        <ComplianceSettingsModal open={complianceOpen} organizationId={currentOrganization?.id ? String(currentOrganization.id) : undefined} onClose={() => setComplianceOpen(false)} />
        <Card>
          <CardContent className="flex flex-col gap-4">
            <p className="m-0 text-sm text-muted-foreground">{t('subtitle')}</p>

            <div className="flex flex-wrap items-end gap-2">
              <Field className="w-52">
                <FieldLabel htmlFor="audit-category">{t('filter_category_label')}</FieldLabel>
                <NativeSelect
                  id="audit-category"
                  aria-label={t('filter_category_label')}
                  value={categoryFilter ?? ''}
                  onChange={(e) => setCategoryFilter(e.target.value || undefined)}
                >
                  <NativeSelectOption value="">{t('filter_category_all')}</NativeSelectOption>
                  {FILTERABLE_CATEGORIES.map((c) => (
                    <NativeSelectOption key={c} value={c}>{c}</NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field className="w-52">
                <FieldLabel htmlFor="audit-actor">{t('filter_actor_label')}</FieldLabel>
                <NativeSelect
                  id="audit-actor"
                  aria-label={t('filter_actor_label')}
                  value={actorFilter ?? ''}
                  onChange={(e) => setActorFilter(e.target.value || undefined)}
                >
                  <NativeSelectOption value="">{t('filter_actor_all')}</NativeSelectOption>
                  {ACTOR_KINDS.map((k) => (
                    <NativeSelectOption key={k} value={k}>{t(`actor_${k}`)}</NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field className="w-40">
                <FieldLabel htmlFor="audit-since">{t('filter_dates')}</FieldLabel>
                <Input id="audit-since" type="date" aria-label={t('filter_dates')} value={since} onChange={(e) => setSince(e.target.value)} />
              </Field>
              <Field className="w-40">
                <FieldLabel htmlFor="audit-until">{t('filter_dates')}</FieldLabel>
                <Input id="audit-until" type="date" aria-label={t('filter_dates')} value={until} onChange={(e) => setUntil(e.target.value)} />
              </Field>
              <Button variant="outline" size="sm" onClick={() => applyRange(0)}>{t('range_today')}</Button>
              <Button variant="outline" size="sm" onClick={() => applyRange(-7)}>{t('range_7d')}</Button>
              <Button variant="outline" size="sm" onClick={() => applyRange(-30)}>{t('range_30d')}</Button>
              <label htmlFor="audit-reads" className="flex items-center gap-2 text-sm">
                <Switch id="audit-reads" checked={includeReads} onCheckedChange={setIncludeReads} />
                {t('include_reads')}
              </label>
            </div>

            {error ? <Alert variant="destructive" title={error} /> : null}

            {loading ? (
              <div className="flex flex-col gap-2">{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <Skeleton key={i} className="h-8" />)}</div>
            ) : entries.length === 0 ? (
              <Empty description={t('empty')} />
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8" />
                      <TableHead>{t('col_time')}</TableHead>
                      <TableHead>{t('col_category')}</TableHead>
                      <TableHead>{t('col_event')}</TableHead>
                      <TableHead>{t('col_action')}</TableHead>
                      <TableHead>{t('col_by')}</TableHead>
                      <TableHead>{t('col_user')}</TableHead>
                      <TableHead>{t('col_status')}</TableHead>
                      <TableHead>{t('col_duration')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visible.map((entry) => {
                      const category = categoryBadge(entry.category);
                      const actor = actorBadge(entry.actorKind);
                      const expanded = Boolean(openRows[entry.id]);
                      const status = entry.statusCode;
                      return (
                        <React.Fragment key={entry.id}>
                          <TableRow>
                            <TableCell>
                              {hasExpandableDetail(entry) ? (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-expanded={expanded}
                                  aria-label={t('details_metadata')}
                                  onClick={() => setOpenRows((rows) => ({ ...rows, [entry.id]: !rows[entry.id] }))}
                                >
                                  {expanded ? <ChevronDown /> : <ChevronRight />}
                                </Button>
                              ) : null}
                            </TableCell>
                            <TableCell>{entry.createdAt ? new Date(entry.createdAt).toLocaleString() : '—'}</TableCell>
                            <TableCell>
                              <Badge variant={category.variant} className={category.className}>{entry.category || 'api'}</Badge>
                            </TableCell>
                            <TableCell className="max-w-xs truncate" title={entry.eventType || undefined}>{eventLabel(entry.eventType)}</TableCell>
                            <TableCell className="max-w-xs truncate" title={entry.action || undefined}>{entry.action}</TableCell>
                            <TableCell>
                              <Badge variant={actor.variant} className={actor.className}>{t(`actor_${entry.actorKind || 'person'}`)}</Badge>
                            </TableCell>
                            <TableCell className="max-w-xs truncate" title={entry.userName || entry.userId || undefined}>
                              {entry.userName || entry.userId || '—'}
                            </TableCell>
                            <TableCell>
                              {status != null ? (
                                <Badge
                                  variant={status >= 400 ? 'destructive' : status >= 300 ? 'warning' : 'secondary'}
                                  className={status < 300 ? 'bg-green-600/15 text-green-700 dark:text-green-400' : undefined}
                                >
                                  {status}
                                </Badge>
                              ) : '—'}
                            </TableCell>
                            <TableCell>{entry.durationMs != null ? `${entry.durationMs}ms` : '—'}</TableCell>
                          </TableRow>
                          {expanded ? (
                            <TableRow>
                              <TableCell colSpan={9} className="whitespace-normal bg-muted/50">
                                {renderExpandedDetail(entry)}
                              </TableCell>
                            </TableRow>
                          ) : null}
                        </React.Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
                {entries.length > TABLE_PAGE ? (
                  <div className="flex items-center justify-end gap-2">
                    <span className="text-sm text-muted-foreground">
                      {(safePage - 1) * TABLE_PAGE + 1}–{Math.min(safePage * TABLE_PAGE, entries.length)} of {entries.length}
                    </span>
                    <Button variant="outline" size="sm" disabled={safePage <= 1} onClick={() => setTablePage(safePage - 1)}>Previous</Button>
                    <Button variant="outline" size="sm" disabled={safePage >= pageCount} onClick={() => setTablePage(safePage + 1)}>Next</Button>
                  </div>
                ) : null}
              </>
            )}

            {!loading && hasMore && entries.length > 0 ? (
              <div className="flex justify-center">
                <Button variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
                  {loadingMore ? <Spinner /> : null}
                  {t('load_more')}
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </PermissionGuard>
    </AicserUi>
  );
};

export default AuditLogTab;
