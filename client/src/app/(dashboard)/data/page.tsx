'use client';
import { dialog } from '@/lib/ui/dialog';

export const dynamic = 'force-dynamic';

import { DocumentLibraries } from '@/components/knowledge/DocumentLibraries';
import React, { useState, useEffect, useMemo } from 'react';
import nextDynamic from 'next/dynamic';
import { notify as message } from '@/lib/ui/notify';
import { AppLoadingIndicator } from '@/components/ui/AppLoadingIndicator';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { DataSourcesEmptyState } from './_components/DataSourcesEmptyState';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import {
    consumePipelineWizardReturn,
    parsePipelineExportPreset,
} from '@/utils/pipelineWizardReturn';
import {
    CircleAlert,
    Database,
    Pencil,
    Plus,
    ScanSearch,
    Search,
    ShieldCheck,
    Trash2,
    Waypoints,
    X,
} from 'lucide-react';

// UniversalDataSourceModal now owns the full connector catalog itself,
// including the 7 types (Databricks/REST/GraphQL/Kafka/Elasticsearch/
// InfluxDB/OpenSearch) that used to need a second, separate "Enterprise
// Data Connectors" modal here -- see that modal's own renderEnterpriseConnectorForm
// for how it embeds EnterpriseConnectorTab directly instead.
const SensorConnections = nextDynamic(() => import('@/ee-lazy/SensorConnections').then((m) => ({ default: m.SensorConnections })), { ssr: false });
const UniversalDataSourceModal = nextDynamic(
    () => import('@/components/data/UniversalDataSourceModal/UniversalDataSourceModal').then((m) => m.default),
    { ssr: false }
);
import { usePlanRestrictions } from '@/hooks/usePlanRestrictions';
import { usePermissions, Permission } from '@/hooks/usePermissions';
import { PermissionGuard } from '@/components/PermissionGuard';
import { useAuthStore as useAuth } from '@/stores/useAuthStore';
import PricingModal from '@/components/PricingModal';
import { type DataSource } from '@/stores/useDataSourceStore';
import { countDuplicateFileSources, workbookIdFromDataSource } from '@/utils/workbookDataSource';
import { isLakehouseComputeDataSource } from '@/utils/lakehouseComputeSource';
import { isModelEligibleDataSource } from '@/components/data/modelEligible';
import { fetchApi } from '@/utils/api';
import { useProjectStore } from '@/stores/useProjectStore';
import { useDataSources, useDeleteDataSource, dataSourceKeys } from '@/hooks/useDataSources';
import { OtherProjectConnections } from './_components/OtherProjectConnections';
import { isEnterpriseEdition } from '@/hooks/dataSourceKeys';
import { getDataSource } from '@/api/dataSources';
import { useFormatUserError } from '@/hooks/useFormatUserError';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { AppsCatalog } from '@/components/connections/AppsCatalog';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthenticatedFetch } from '@/hooks/useAuthenticatedFetch';
import { useSubscriptionStore as useSubscription } from '@/stores/useSubscriptionStore';
import { useCanManageDataAccess } from '@/hooks/access/useCanManageDataAccess';
import { DataSourceIcon } from '@/utils/dataSourceIcons';
import { useSearchParams, useRouter } from 'next/navigation';
import { useImpactConfirm } from '@/components/impact/impact';
import { useFormatter, useTranslations } from 'next-intl';
import { BypassIndicator } from './_components/BypassIndicator';
import { semanticLayerStudioHref } from './sources/[id]/_components/tabParam';

const isEEEdition = ['enterprise', 'ee'].includes((process.env.NEXT_PUBLIC_EDITION || '').toLowerCase());

const ConnectModelVisualizeWizard = nextDynamic(
  () => isEEEdition
    ? import('@/ee-lazy/ConnectModelVisualizeWizard').then((m) => m.ConnectModelVisualizeWizard)
    : Promise.resolve(() => null as React.ReactElement | null),
  { ssr: false },
);

const isSampleDataSource = (ds: { type?: string | null }) =>
    (ds.type || '').toLowerCase() === 'sample_duckdb';

// The list endpoint sends connection_status 'active' | 'inactive'; a tested source can also be
// 'connected' | 'failed'. Anything else hasn't been checked.
type NormalizedConnectionStatus = 'connected' | 'unknown' | 'failed';
const normalizeConnectionStatus = (
    status: DataSource['connection_status'] | string | undefined | null,
): NormalizedConnectionStatus =>
    status === 'connected' || status === 'active' ? 'connected' : status === 'failed' ? 'failed' : 'unknown';

/** A Prepare clean copy is stored as a file, but people know it as the prepared version of a source:
 * the source's name ('' when unknown), or null for anything else. */
function preparedFrom(ds: DataSource): string | null {
  const schema = (ds as { schema?: unknown }).schema;
  const from = schema && typeof schema === 'object' ? (schema as { prepared_from?: { source_name?: string | null } }).prepared_from : undefined;
  return from ? String(from.source_name ?? '') : null;
}

const SOURCE_TYPE_KEYS = ['file', 'database', 'warehouse', 'api', 'cube', 'knowledge_base', 'sample_duckdb', 'google_sheets'];

const DataSourcesPage: React.FC = () => {
    const canManageAccess = useCanManageDataAccess();
    const t = useTranslations('data_page');
    const format = useFormatter();
    const tErr = useTranslations('friendly_error');
    const tLake = useTranslations('lakehouse_compute_source');
    const formatError = useFormatUserError();
    const { usage, refresh } = useSubscription();
    const searchParams = useSearchParams();
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [modalVisible, setModalVisible] = useState(false);
    const [selectedDataSource, setSelectedDataSource] = useState<DataSource | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    // Documents (unstructured files in libraries) is one of the kinds here, not a page of its own.
    // Apps (connected with people's own sign-in) sit beside the data kinds: one Connections page.
    const tabFromUrl = (): 'all' | 'apps' | DataSource['type'] =>
        // Integrations (apps people sign in to); ?tab=apps is the old address and still works.
        searchParams?.get('tab') === 'documents' ? 'knowledge_base' : ['integrations', 'apps'].includes(searchParams?.get('tab') ?? '') ? 'apps' : 'all';
    const [typeFilter, setTypeFilter] = useState<'all' | 'apps' | DataSource['type']>(tabFromUrl);
    const showDocuments = typeFilter === 'knowledge_base';
    const showApps = typeFilter === 'apps';
    useEffect(() => {
        const tab = searchParams?.get('tab');
        if (tab === 'documents') setTypeFilter('knowledge_base');
        if (tab === 'apps' || tab === 'integrations') setTypeFilter('apps');
    }, [searchParams]);
    const [pricingModalVisible, setPricingModalVisible] = useState(false);
    const [profileDataSource, setProfileDataSource] = useState<DataSource | null>(null);
    const [profileResult, setProfileResult] = useState<Record<string, unknown> | null>(null);
    const [profileLoading, setProfileLoading] = useState(false);
    // NOTE: no backend data-profiling/PII-scan endpoint exists yet - this drawer's UI
    // (quality score, per-column PII table below) was built ahead of that endpoint and
    // nothing currently opens it. Wiring a real scan here is a separate feature, not a
    // bug fix, so this reports the honest current state instead of fabricating results.
    const handleProfileDataSource = async (ds: DataSource) => {
        setProfileLoading(true);
        setProfileResult(null);
        message.info(t('profile_not_yet_available', { name: ds.name }));
        setProfileLoading(false);
    };
    const [tablePagination, setTablePagination] = useState({ current: 1, pageSize: 10 });
    const { dataSources, isLoading } = useDataSources();
    const projectSourceIds = useMemo(
        () => new Set((dataSources || []).map((ds) => String(ds.id))),
        [dataSources],
    );
    const currentProjectId = useProjectStore((s) => s.currentProjectId);
    const [dedupeBusy, setDedupeBusy] = useState(false);
    const duplicateFileCount = useMemo(
        () => countDuplicateFileSources(dataSources || []),
        [dataSources],
    );
    const { mutateAsync: deleteDataSource } = useDeleteDataSource();
    const confirmWithImpact = useImpactConfirm();
    const qc = useQueryClient();
    const refreshDataSources = () => qc.invalidateQueries({ queryKey: ['data-sources'] });

    const handleDedupeFileSources = async () => {
        setDedupeBusy(true);
        try {
            const q = currentProjectId ? `?project_id=${encodeURIComponent(String(currentProjectId))}` : '';
            const res = await fetchApi<{ deactivated_count?: number }>(`/api/workbooks/dedupe-file-sources${q}`, {
                method: 'POST',
            });
            const n = Number(res?.deactivated_count) || 0;
            message.success(n > 0 ? t('dedupe_file_sources_ok', { count: n }) : t('dedupe_file_sources_none'));
            refreshDataSources();
        } catch (err) {
            message.error(formatError(err));
        } finally {
            setDedupeBusy(false);
        }
    };
    const authenticatedFetch = useAuthenticatedFetch();
    const { hasPermission, loading: permissionsLoading } = usePermissions();
    const canManageDataSettings =
        !permissionsLoading &&
        (hasPermission(Permission.ORG_DELETE) ||
            hasPermission(Permission.DATA_DELETE) ||
            hasPermission(Permission.DATA_EDIT) ||
            hasPermission(Permission.DATA_CREATE) ||
            hasPermission(Permission.DATA_CONNECT) ||
            hasPermission(Permission.DATA_UPLOAD));

    // Open edit modal when navigating from settings with ?edit=<id>
    const openedEditIdRef = React.useRef<string | null>(null);
    const editId = searchParams?.get('edit');
    useEffect(() => {
        if (!editId || dataSources.length === 0) return;
        if (!canManageDataSettings) return;
        if (openedEditIdRef.current === editId) return;
        const ds = dataSources.find((d) => d.id === editId);
        if (ds) {
            openedEditIdRef.current = editId;
            handleEditDataSource(ds).finally(() => router.replace('/data', { scroll: false }));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only run when editId or data list length changes
    }, [editId, dataSources.length, canManageDataSettings]);

    const modelId = searchParams?.get('model');
    const openedModelIdRef = React.useRef<string | null>(null);
    useEffect(() => {
        if (!modelId || dataSources.length === 0) return;
        if (openedModelIdRef.current === modelId) return;
        const ds = dataSources.find((d) => d.id === modelId);
        if (ds) {
            openedModelIdRef.current = modelId;
            router.replace(semanticLayerStudioHref(ds.id), { scroll: false });
        }
    }, [modelId, dataSources, router]);


    
    const handleAddDataSource = () => {
        if (!canAddDataSource) {
            dialog.warning({
                title: t('limit_reached_title'),
                content: t('limit_reached_content', { used: dataSourcesUsedCount, limit: dataSourcesLimit }),
                okText: t('upgrade_plan'),
                onOk: () => { window.dispatchEvent(new CustomEvent('open-pricing-modal')); },
            });
            return;
        }
        setSelectedDataSource(null);
        setConnectModalPreset(null);
        setModalVisible(true);
    };

    const handleUploadFile = () => {
        if (!canAddDataSource) {
            dialog.warning({
                title: t('limit_reached_title'),
                content: t('limit_reached_content', { used: dataSourcesUsedCount, limit: dataSourcesLimit }),
                okText: t('upgrade_plan'),
                onOk: () => { window.dispatchEvent(new CustomEvent('open-pricing-modal')); },
            });
            return;
        }
        setSelectedDataSource(null);
        setConnectModalPreset({ type: 'file' });
        setModalVisible(true);
    };

    // Open edit modal for existing source
    const handleEditDataSource = async (dataSource: DataSource) => {
        try {
            const full = await qc.fetchQuery({
                queryKey: dataSourceKeys.detail(dataSource.id),
                queryFn: () => getDataSource(dataSource.id),
            });
            setSelectedDataSource({ ...dataSource, ...full });
            setModalVisible(true);
        } catch (e: unknown) {
            message.error(formatError(e, 'load_failed'));
        }
    };

    // Close modal and reset state
    const handleModalClose = () => {
        setModalVisible(false);
        setSelectedDataSource(null);
        refreshDataSources();
    };

    // Handle delete with confirmation modal
    const handleDeleteDataSource = async (dataSource: DataSource) => {
        await confirmWithImpact({
            kind: 'data_source',
            id: String(dataSource.id),
            title: t('delete_data_source'),
            content: t('delete_confirm_content', { name: dataSource.name }),
            okText: t('delete'),
            danger: true,
            cancelText: t('cancel'),
            onOk: async () => {
                try {
                    await deleteDataSource(dataSource.id);
                    message.success(t('deleted_success'));
                } catch (error) {
                    message.error(formatError(error, 'delete_failed'));
                    console.error('Error deleting data source:', error);
                }
            },
        });
    };

    const filteredDataSources = useMemo(() => {
        return dataSources.filter((ds) => {
            const matchesSearch = ds.name.toLowerCase().includes(searchTerm.toLowerCase());
            // Document libraries are listed under Documents, so "All" shows each item once.
            const matchesType = typeFilter === 'all' ? ds.type !== 'knowledge_base' : ds.type === typeFilter;
            return matchesSearch && matchesType;
        });
    }, [dataSources, searchTerm, typeFilter]);

    const planCountableDataSources = useMemo(
        () => dataSources.filter((ds) => !isSampleDataSource(ds)),
        [dataSources],
    );


    // Use real subscription limits from SubscriptionContext
    const dsUsage = usage?.data_sources_count;
    const dataSourcesLimit = dsUsage ? (dsUsage.unlimited ? -1 : (dsUsage.limit ?? -1)) : -1;
    const dataSourcesUsedCount = dsUsage ? (dsUsage.used ?? planCountableDataSources.length) : planCountableDataSources.length;
    const dataSourcesPercent = dsUsage ? (dsUsage.percentage ?? 0) : 0;
    const canAddDataSource = dataSourcesLimit < 0 || dataSourcesUsedCount < dataSourcesLimit;

    // Activity inbox / deep links: /data?openDataSource=1 opens the add-data-source modal (same as Connect)
    const openDataSourceParam = searchParams?.get('openDataSource');
    const connectPreset = searchParams?.get('preset');
    const [connectModalPreset, setConnectModalPreset] = React.useState<{
        type: 'database' | 'warehouse' | 'google_sheets' | 'file';
        databaseType?: string;
        purpose?: 'pipeline_lake' | 'pipeline_export';
    } | null>(null);
    const openedDataSourceFromQueryRef = React.useRef(false);
    useEffect(() => {
        if (openDataSourceParam !== '1') {
            openedDataSourceFromQueryRef.current = false;
            return;
        }
        if (isLoading) return;
        if (openedDataSourceFromQueryRef.current) return;
        openedDataSourceFromQueryRef.current = true;

        if (!canAddDataSource) {
            dialog.warning({
                title: t('limit_reached_title'),
                content: t('limit_reached_content', { used: dataSourcesUsedCount, limit: dataSourcesLimit }),
                okText: t('upgrade_plan'),
                onOk: () => {
                    window.dispatchEvent(new CustomEvent('open-pricing-modal'));
                },
            });
            router.replace('/data', { scroll: false });
            return;
        }
        setSelectedDataSource(null);
        const exportDb = parsePipelineExportPreset(connectPreset);
        if (connectPreset === 'lake_s3' || connectPreset === 'pipeline_lake_s3') {
            setConnectModalPreset({ type: 'warehouse', databaseType: 's3_parquet', purpose: 'pipeline_lake' });
        } else if (exportDb === 'google_sheets') {
            setConnectModalPreset({ type: 'google_sheets', purpose: 'pipeline_export' });
        } else if (exportDb === 'csv' || exportDb === 'parquet' || exportDb === 'excel') {
            setConnectModalPreset({
                type: 'file',
                databaseType: exportDb === 'excel' ? 'xlsx' : exportDb,
                purpose: 'pipeline_export',
            });
        } else if (exportDb) {
            setConnectModalPreset({ type: 'database', databaseType: exportDb, purpose: 'pipeline_export' });
        } else {
            setConnectModalPreset(null);
        }
        setModalVisible(true);
        router.replace('/data', { scroll: false });
    }, [
        openDataSourceParam,
        connectPreset,
        isLoading,
        canAddDataSource,
        dataSourcesUsedCount,
        dataSourcesLimit,
        t,
        router,
    ]);

    const pageSize = tablePagination.pageSize;
    const totalRows = filteredDataSources.length;
    const pageCount = Math.max(1, Math.ceil(totalRows / pageSize) || 1);
    const currentPage = Math.min(tablePagination.current, pageCount);
    const startIdx = (currentPage - 1) * pageSize;
    const pageRows = filteredDataSources.slice(startIdx, startIdx + pageSize);
    const rangeStart = totalRows === 0 ? 0 : startIdx + 1;
    const rangeEnd = Math.min(startIdx + pageSize, totalRows);

    return (
        <PermissionGuard
            permission={Permission.DATA_VIEW}
            loadingFallback={<AppLoadingIndicator variant="inline" slowAfterMs={8000} />}
            fallback={
                hasPermission(Permission.KNOWLEDGE_VIEW) || hasPermission(Permission.KNOWLEDGE_SEARCH) ? (
                    <DocumentLibraries />
                ) : (
                    <DashboardPageShell maxWidth={720}>
                        <AicserUi>
                            <Alert variant="warning" title={t('no_data_permission')}>{t('no_data_permission_desc')}</Alert>
                        </AicserUi>
                    </DashboardPageShell>
                )
            }
        >
        <DashboardPageShell>
            <AicserUi>
            <DashboardPageHeader
                title={t('title')}
                description={t('description')}
                extra={
                    <PermissionGuard
                        permission={[
                            Permission.DATA_CONNECT,
                            Permission.DATA_CREATE,
                            Permission.DATA_UPLOAD,
                            Permission.DATA_EDIT,
                            Permission.ORG_DELETE,
                        ]}
                    >
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <span>
                                    <Button onClick={handleAddDataSource} disabled={!canAddDataSource} variant={showDocuments ? 'outline' : 'default'}>
                                        <Plus />
                                        {t('connect_data_source')}
                                    </Button>
                                </span>
                            </TooltipTrigger>
                            <TooltipContent>
                                {canAddDataSource
                                    ? t('connect_new_tooltip')
                                    : t('reached_plan_limit', { limit: dataSourcesLimit > -1 ? dataSourcesLimit : 1 })}
                            </TooltipContent>
                        </Tooltip>
                    </PermissionGuard>
                }
            />
            <div className="page-body">
            {duplicateFileCount > 0 && canManageDataSettings ? (
                <Alert
                    variant="info"
                    className="mb-4"
                    title={t('dedupe_file_sources_banner', { count: duplicateFileCount })}
                    action={
                        <Button size="sm" variant="outline" disabled={dedupeBusy} onClick={() => void handleDedupeFileSources()}>
                            {dedupeBusy ? <Spinner /> : null}
                            {t('dedupe_file_sources_action')}
                        </Button>
                    }
                />
            ) : null}
            <div className="page-list-surface">
                <div className="page-panel-toolbar">
                    <div className="page-panel-toolbar__row">
                        <Segmented
                            label={t('title')}
                            value={typeFilter}
                            onChange={(value) => {
                                setTypeFilter(value as typeof typeFilter);
                                router.replace(value === 'knowledge_base' ? '/data?tab=documents' : value === 'apps' ? '/data?tab=integrations' : '/data', { scroll: false });
                            }}
                            options={[
                                { label: t('filter_all_types'), value: 'all' },
                                { label: t('filter_databases'), value: 'database' },
                                { label: t('filter_files'), value: 'file' },
                                { label: t('filter_apis'), value: 'api' },
                                { label: t('filter_documents'), value: 'knowledge_base' },
                                ...(isEnterpriseEdition ? [{ label: t('filter_integrations'), value: 'apps' }] : []),
                            ]}
                        />
                        {showDocuments || showApps ? null : (
                            <div className="page-panel-toolbar__search relative">
                                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                                <Input
                                    className="pl-8 pr-8"
                                    placeholder={t('search_sources')}
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                    aria-label={t('search_sources')}
                                />
                                {searchTerm ? (
                                    <button type="button" className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground" aria-label={t('clear_search')} title={t('clear_search')} onClick={() => setSearchTerm('')}>
                                        <X className="size-4" />
                                    </button>
                                ) : null}
                            </div>
                        )}
                    </div>
                </div>
                {showApps ? <AppsCatalog /> : showDocuments ? <DocumentLibraries embedded /> : (<>
                {isEnterpriseEdition && <OtherProjectConnections projectSourceIds={projectSourceIds} />}
                <div>
                    {isLoading ? (
                        <Skeleton className="h-40 w-full" />
                    ) : pageRows.length === 0 ? (
                        <DataSourcesEmptyState
                            isFiltered={Boolean(searchTerm || typeFilter !== 'all')}
                            canManage={canManageDataSettings}
                            canAddDataSource={canAddDataSource}
                            filteredMessage={t('empty_filtered')}
                            emptyDescription={t('empty_none_description')}
                            connectLabel={t('connect_data_source')}
                            uploadLabel={t('upload_file')}
                            onConnect={handleAddDataSource}
                            onUpload={handleUploadFile}
                            onClearFilters={() => { setSearchTerm(''); setTypeFilter('all'); }}
                            clearLabel={tErr('clear_search')}
                        />
                    ) : (
                        <div className="page-data-table overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="min-w-[220px]">{t('col_name')}</TableHead>
                                        <TableHead className="w-[120px]">{t('col_type')}</TableHead>
                                        <TableHead className="w-[130px]">{t('col_status')}</TableHead>
                                        <TableHead className="w-[100px]">{t('col_rows')}</TableHead>
                                        <TableHead className="w-[110px]">{t('col_size')}</TableHead>
                                        <TableHead className="w-[120px]">{t('col_last_used')}</TableHead>
                                        {isEEEdition && canManageAccess ? <TableHead className="w-[140px]">{t('col_row_access')}</TableHead> : null}
                                        {canManageDataSettings ? <TableHead className={canManageAccess ? 'w-[240px]' : 'w-[200px]'} /> : null}
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {pageRows.map((record) => {
                                        const workbookId = workbookIdFromDataSource(record);
                                        const status = normalizeConnectionStatus(record.connection_status);
                                        return (
                                            <TableRow key={record.id}>
                                                <TableCell>
                                                    <div className="flex min-w-0 items-center gap-1.5">
                                                        <span className="shrink-0 opacity-90">
                                                            <DataSourceIcon type={record.type} dbType={record.db_type} size={18} />
                                                        </span>
                                                        <button type="button" className="min-w-0 truncate font-semibold" title={record.name} onClick={() => router.push(`/data/sources/${record.id}`)}>
                                                            {record.name}
                                                        </button>
                                                        {workbookId ? (
                                                            <Badge
                                                                className="page-table-tag cursor-pointer"
                                                                onClick={(e) => { e.stopPropagation(); router.push(`/sheets/${workbookId}`); }}
                                                            >
                                                                {t('linked_sheet')}
                                                            </Badge>
                                                        ) : null}
                                                        {isLakehouseComputeDataSource(record) ? (
                                                            <Badge variant="secondary" className="page-table-tag">{tLake('badge')}</Badge>
                                                        ) : null}
                                                    </div>
                                                </TableCell>
                                                <TableCell>
                                                    <span className="text-muted-foreground">
                                                        {preparedFrom(record) !== null
                                                            ? (preparedFrom(record) ? t('source_type_prepared_from', { name: preparedFrom(record) as string }) : t('source_type_prepared'))
                                                            : SOURCE_TYPE_KEYS.includes(record.type) ? t(`source_type_${record.type}` as 'source_type_file') : record.type}
                                                    </span>
                                                </TableCell>
                                                <TableCell>
                                                    <span className="inline-flex items-center gap-1.5">
                                                        <span className={`size-2 rounded-full ${status === 'connected' ? 'bg-emerald-500' : status === 'failed' ? 'bg-destructive' : 'bg-muted-foreground'}`} />
                                                        {status === 'connected' ? t('filter_connected') : status === 'failed' ? t('status_failed') : t('status_not_checked')}
                                                    </span>
                                                </TableCell>
                                                <TableCell>{record.row_count ? record.row_count.toLocaleString() : '-'}</TableCell>
                                                <TableCell>{record.size ? `${(record.size / 1024).toFixed(2)} KB` : '-'}</TableCell>
                                                <TableCell>{record.last_accessed ? format.dateTime(new Date(record.last_accessed), { dateStyle: 'medium' }) : '-'}</TableCell>
                                                {isEEEdition && canManageAccess ? (
                                                    <TableCell><BypassIndicator dataSourceId={record.id} /></TableCell>
                                                ) : null}
                                                {canManageDataSettings ? (
                                                    <TableCell>
                                                        <div className="flex justify-end">
                                                            {isEEEdition && isModelEligibleDataSource(record.type) ? (
                                                                <Tooltip>
                                                                    <TooltipTrigger asChild>
                                                                        <Button variant="ghost" size="icon-sm" className="icon-only-btn" aria-label={t('open_model')} onClick={() => router.push(semanticLayerStudioHref(record.id))}>
                                                                            <Waypoints />
                                                                        </Button>
                                                                    </TooltipTrigger>
                                                                    <TooltipContent>{t('open_model')}</TooltipContent>
                                                                </Tooltip>
                                                            ) : null}
                                                            {canManageAccess ? (
                                                                <Tooltip>
                                                                    <TooltipTrigger asChild>
                                                                        <Button variant="ghost" size="icon-sm" className="icon-only-btn" aria-label={t('manage_access')} onClick={() => router.push(`/data/sources/${record.id}?tab=access`)}>
                                                                            <ShieldCheck />
                                                                        </Button>
                                                                    </TooltipTrigger>
                                                                    <TooltipContent>{t('manage_access')}</TooltipContent>
                                                                </Tooltip>
                                                            ) : null}
                                                            <Tooltip>
                                                                <TooltipTrigger asChild>
                                                                    <Button variant="ghost" size="icon-sm" className="icon-only-btn" aria-label={t('edit_connection')} onClick={() => handleEditDataSource(record)}>
                                                                        <Pencil />
                                                                    </Button>
                                                                </TooltipTrigger>
                                                                <TooltipContent>{t('edit_connection')}</TooltipContent>
                                                            </Tooltip>
                                                            <Tooltip>
                                                                <TooltipTrigger asChild>
                                                                    <Button variant="ghost" size="icon-sm" className="icon-only-btn text-destructive" aria-label={t('delete')} onClick={() => handleDeleteDataSource(record)}>
                                                                        <Trash2 />
                                                                    </Button>
                                                                </TooltipTrigger>
                                                                <TooltipContent>{t('delete')}</TooltipContent>
                                                            </Tooltip>
                                                        </div>
                                                    </TableCell>
                                                ) : null}
                                            </TableRow>
                                        );
                                    })}
                                </TableBody>
                            </Table>
                            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                                <span className="text-muted-foreground">{t('pagination_total', { start: rangeStart, end: rangeEnd, total: totalRows })}</span>
                                <div className="flex items-center gap-2">
                                    <NativeSelect
                                        size="sm"
                                        aria-label={t('pagination_total', { start: rangeStart, end: rangeEnd, total: totalRows })}
                                        value={String(pageSize)}
                                        onChange={(event) => setTablePagination({ current: 1, pageSize: Number(event.target.value) })}
                                    >
                                        {[10, 20, 50, 100].map((n) => (
                                            <NativeSelectOption key={n} value={String(n)}>{n}</NativeSelectOption>
                                        ))}
                                    </NativeSelect>
                                    <Button size="sm" variant="outline" disabled={currentPage <= 1} onClick={() => setTablePagination((p) => ({ ...p, current: currentPage - 1 }))}>‹</Button>
                                    <Input
                                        className="w-16"
                                        type="number"
                                        min={1}
                                        max={pageCount}
                                        value={currentPage}
                                        onChange={(event) => {
                                            const next = Number(event.target.value);
                                            if (next >= 1 && next <= pageCount) setTablePagination((p) => ({ ...p, current: next }));
                                        }}
                                    />
                                    <Button size="sm" variant="outline" disabled={currentPage >= pageCount} onClick={() => setTablePagination((p) => ({ ...p, current: currentPage + 1 }))}>›</Button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
                </>)}
            </div>

            <SensorConnections />
            <UniversalDataSourceModal
                isOpen={modalVisible}
                onClose={handleModalClose}
                initialDataSourceType={connectModalPreset?.type}
                initialDatabaseType={connectModalPreset?.databaseType}
                connectionPurpose={connectModalPreset?.purpose}
                onDataSourceCreated={async (created) => {
                    handleModalClose();
                    setConnectModalPreset(null);
                    await refreshDataSources();
                    const returnTo = consumePipelineWizardReturn();
                    if (returnTo) {
                        router.push(returnTo);
                        return;
                    }
                    if (created?.id) {
                        const isModelEligible = isModelEligibleDataSource(created.type);
                        message.success(
                            <AicserUi>
                                <span>
                                    {t('connected_success', { name: created.name || t('unknown') })}{' '}
                                    {isModelEligible && (
                                        <Button variant="link" size="sm" className="px-0" onClick={() => router.push(semanticLayerStudioHref(created.id))}>
                                            {t('open_model')}
                                        </Button>
                                    )}
                                    {' · '}
                                    <Button variant="link" size="sm" className="px-0" onClick={() => router.push(`/chat?data_source_id=${encodeURIComponent(created.id)}`)}>
                                        {t('open_ai_engine')}
                                    </Button>
                                </span>
                            </AicserUi>,
                            8,
                        );
                    }
                }}
                existingDataSource={selectedDataSource}
            />

            <Sheet open={!!profileDataSource} onOpenChange={(open) => { if (!open) { setProfileDataSource(null); setProfileResult(null); } }}>
                <SheetContent className="w-[700px] sm:max-w-[700px] data-[side=right]:sm:max-w-[700px]">
                    <SheetHeader>
                        <SheetTitle className="inline-flex items-center gap-2">
                            <ScanSearch className="size-4 text-primary" />
                            {t('profile_drawer_title', { name: profileDataSource?.name ?? '' })}
                        </SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto px-4 pb-4">
                        {profileDataSource ? (
                            <div className="mb-3 flex justify-end">
                                <Button size="sm" variant="outline" disabled={profileLoading} onClick={() => handleProfileDataSource(profileDataSource)}>
                                    {profileLoading ? <Spinner /> : <ScanSearch />}
                                    {t('re_scan')}
                                </Button>
                            </div>
                        ) : null}
                        {profileLoading && (
                            <div className="p-6">
                                <AppLoadingIndicator variant="inline" tip={t('profiling_in_progress')} />
                            </div>
                        )}
                        {!profileLoading && !profileResult && (
                            <div className="p-10 text-center text-muted-foreground">{t('profile_click_scan')}</div>
                        )}
                        {!profileLoading && profileResult && (() => {
                            const cols = (profileResult.columns as Record<string, unknown>[] | null) ?? [];
                            const overallScore = typeof profileResult.quality_score === 'number' ? profileResult.quality_score : null;
                            const piiCols = cols.filter((c) => c.pii_detected || (c.pii_types && (c.pii_types as string[]).length > 0));
                            const highNullCols = cols.filter((c) => ((c.null_pct as number | undefined) ?? 0) > 0.5);
                            const scoreClass = overallScore !== null && overallScore >= 0.8 ? 'text-emerald-600' : overallScore !== null && overallScore >= 0.5 ? 'text-amber-600' : 'text-destructive';
                            return (
                                <div className="flex flex-col gap-4">
                                    <Card>
                                        <CardContent>
                                            <p className="mb-2 font-medium">{t('profile_summary')}</p>
                                            <div className="flex flex-wrap gap-6">
                                                <div>
                                                    <div className="text-[11px] text-muted-foreground">{t('profile_quality_score')}</div>
                                                    <div className={`text-[22px] font-bold ${scoreClass}`}>{overallScore !== null ? `${Math.round(overallScore * 100)}%` : '—'}</div>
                                                </div>
                                                <div>
                                                    <div className="text-[11px] text-muted-foreground">{t('profile_columns')}</div>
                                                    <div className="text-[22px] font-bold">{cols.length}</div>
                                                </div>
                                                {piiCols.length > 0 && (
                                                    <div>
                                                        <div className="text-[11px] text-muted-foreground">{t('profile_pii_cols')}</div>
                                                        <div className="text-[22px] font-bold text-amber-600">{piiCols.length}</div>
                                                    </div>
                                                )}
                                            </div>
                                            {piiCols.length > 0 && (
                                                <Alert className="mt-3" variant="warning" title={t('profile_pii_warning', { n: piiCols.length })}>
                                                    {t('profile_pii_desc')}
                                                </Alert>
                                            )}
                                        </CardContent>
                                    </Card>
                                    <Card>
                                        <CardContent>
                                            <p className="mb-2 font-medium">{t('profile_columns_detail')}</p>
                                            <div className="overflow-x-auto">
                                                <table className="w-full border-collapse text-xs">
                                                    <thead>
                                                        <tr className="border-b">
                                                            {[t('col_name'), t('profile_type'), t('profile_null_pct'), t('profile_unique'), t('profile_quality'), t('profile_pii')].map((h) => (
                                                                <th key={h} className="px-2 py-1.5 text-left font-semibold text-muted-foreground">{h}</th>
                                                            ))}
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {cols.map((col, i) => {
                                                            const nullPct = typeof col.null_pct === 'number' ? `${Math.round((col.null_pct as number) * 100)}%` : '—';
                                                            const colScore = typeof col.quality_score === 'number' ? Math.round((col.quality_score as number) * 100) : null;
                                                            const piiTypes = (col.pii_types as string[] | undefined) || [];
                                                            const hasPii = Boolean(col.pii_detected) || piiTypes.length > 0;
                                                            return (
                                                                <tr key={i} className={`border-b ${hasPii ? 'bg-amber-500/10' : ''}`}>
                                                                    <td className="px-2 py-1 font-medium">{String(col.column || col.name || '')}</td>
                                                                    <td className="px-2 py-1 font-mono text-[11px]">{String(col.type_inferred || '—')}</td>
                                                                    <td className={`px-2 py-1 ${((col.null_pct as number | undefined) ?? 0) > 0.5 ? 'text-destructive' : ''}`}>{nullPct}</td>
                                                                    <td className="px-2 py-1">{col.unique_count == null ? '—' : String(col.unique_count)}</td>
                                                                    <td className="px-2 py-1">
                                                                        {colScore !== null ? (
                                                                            <Badge variant={colScore >= 80 ? 'default' : colScore >= 50 ? 'warning' : 'destructive'} className="text-[10px]">{colScore}%</Badge>
                                                                        ) : '—'}
                                                                    </td>
                                                                    <td className="px-2 py-1">
                                                                        {hasPii ? (
                                                                            <span className="flex flex-wrap gap-1">
                                                                                {piiTypes.slice(0, 3).map((p) => (
                                                                                    <Badge key={p} variant="warning" className="text-[10px]"><CircleAlert className="size-3" />{p}</Badge>
                                                                                ))}
                                                                            </span>
                                                                        ) : <Badge variant="outline" className="text-[10px]">Clean</Badge>}
                                                                    </td>
                                                                </tr>
                                                            );
                                                        })}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </CardContent>
                                    </Card>
                                    {highNullCols.length > 0 && (
                                        <Alert variant="info" title={t('profile_high_null_warning', { n: highNullCols.length })}>
                                            {highNullCols.map((c) => String(c.column || c.name)).join(', ')}
                                        </Alert>
                                    )}
                                </div>
                            );
                        })()}
                    </div>
                </SheetContent>
            </Sheet>
            </div>
            <PricingModal
                visible={pricingModalVisible}
                onClose={() => setPricingModalVisible(false)}
                onUpgrade={() => {
                    setPricingModalVisible(false);
                    void refresh();
                }}
                currentPlan={'free'}
                loading={false}
            />
            </AicserUi>
        </DashboardPageShell>
        </PermissionGuard>
    );
};

export default DataSourcesPage;
