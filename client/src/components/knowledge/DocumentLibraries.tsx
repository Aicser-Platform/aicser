'use client';

/** Document libraries (unstructured data: PDFs, Word, slides, synced SharePoint/Confluence): upload,
 * search, citations and table extraction. Shown as Connections › Documents on /data. */

import { ExtractTableModal } from '@/components/knowledge/ExtractTableModal';
import { isEnterpriseEdition } from '@/hooks/dataSourceKeys';
import React, { useMemo, useState, useEffect } from 'react';
import { BookOpen, CircleCheck, CircleX, Loader2, MessageSquare, MoreHorizontal, Pencil, Plus, RefreshCw, RotateCw, Shield, Table2, Trash2, Upload } from 'lucide-react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/aicser-ui/accordion';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Empty } from '@/components/aicser-ui/empty';
import { Field, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Textarea } from '@/components/aicser-ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify as message } from '@/lib/ui/notify';
import { InfoHint } from '@/components/ui/InfoHint';
import { useAuthenticatedFetch } from '@/hooks/useAuthenticatedFetch';
import { useTranslations } from 'next-intl';
import './knowledge.css';
import { useRouter, useSearchParams } from 'next/navigation';
import { getChatHref } from '@/utils/appPaths';
import { AccessDenied } from '@/components/layout/AccessDenied';
import { DashboardPageHeader, DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { KnowledgeCitationDrawer } from '@/components/knowledge/KnowledgeCitationDrawer';
import { KnowledgeSearchPanel } from '@/components/knowledge/KnowledgeSearchPanel';
import { TableRowsSkeleton } from '@/components/ui/TableRowsSkeleton';
import {
  useKnowledgeDocuments,
  useDeleteKnowledgeDocument,
  useUpdateKnowledgeDocument,
  useUploadKnowledgeDocument,
  useReindexKnowledgeBase,
  useRetryKnowledgeDocument,
} from '@/hooks/useKnowledge';
import {
  useKnowledgeLibraries,
  useCreateKnowledgeLibrary,
  useDeleteKnowledgeLibrary,
  useUpdateKnowledgeLibrary,
  useBackfillKnowledgeLibraries,
} from '@/hooks/useKnowledgeLibraries';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { formatApiValidationError } from '@/utils/validationErrorMessage';
import { Permission, usePermissions } from '@/hooks/usePermissions';
import type { KnowledgeDocument, KnowledgeLibrary } from '@/api/knowledge';
import { dialog } from '@/lib/ui/dialog';
import { UiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';

// External connector sync (SharePoint/Confluence) — lives here, not in the chat
// data-source panel, since it's a per-library management action like upload/
// reindex, not something you'd reach for mid-conversation.
const ConnectorSyncPanel: React.FC<{ dataSourceId: string | null; canManage: boolean }> = ({
  dataSourceId,
  canManage,
}) => {
  const t = useTranslations('knowledge');
  const authenticatedFetch = useAuthenticatedFetch();
  const [syncLoading, setSyncLoading] = useState(false);
  const [statusLoading, setStatusLoading] = useState(true);
  const [connectorType, setConnectorType] = useState<'sharepoint' | 'confluence'>('sharepoint');
  const [siteId, setSiteId] = useState('');
  const [spaceKey, setSpaceKey] = useState('');
  const [configured, setConfigured] = useState<{ sharepoint: boolean; confluence: boolean }>({
    sharepoint: false,
    confluence: false,
  });

  useEffect(() => {
    let cancelled = false;
    setStatusLoading(true);
    void authenticatedFetch('/knowledge/connectors/status')
      .then((data: { sharepoint?: { configured?: boolean }; confluence?: { configured?: boolean } }) => {
        if (cancelled) return;
        setConfigured({
          sharepoint: Boolean(data?.sharepoint?.configured),
          confluence: Boolean(data?.confluence?.configured),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setConfigured({ sharepoint: false, confluence: false });
        }
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authenticatedFetch]);

  if (!dataSourceId) {
    return <Empty description={t('documents_need_library')} />;
  }

  const ready = connectorType === 'sharepoint' ? configured.sharepoint : configured.confluence;
  const canSync =
    canManage &&
    ready &&
    (connectorType === 'sharepoint' ? Boolean(siteId.trim()) : Boolean(spaceKey.trim()));

  const syncExternal = async () => {
    if (!canSync) return;
    setSyncLoading(true);
    try {
      const data = await authenticatedFetch('/knowledge/connectors/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connector_type: connectorType,
          data_source_id: dataSourceId,
          site_id: connectorType === 'sharepoint' ? siteId.trim() : undefined,
          space_key: connectorType === 'confluence' ? spaceKey.trim() : undefined,
          limit: 10,
        }),
      });
      const count = typeof data?.ingested_count === 'number' ? data.ingested_count : undefined;
      message.success(
        count != null ? t('connector_sync_done', { count }) : t('connector_sync_started')
      );
    } catch (e) {
      message.error(plainError(e, t('connector_sync_failed')));
    } finally {
      setSyncLoading(false);
    }
  };

  return (
    <AicserUi>
    <div style={{ maxWidth: 480 }}>
      {/* The person's own Microsoft, Google or Dropbox sign-in: a folder kept in sync, no separate admin connector. */}
      <div className="mb-4 flex flex-col items-start gap-2">
        <p className="m-0 text-sm text-muted-foreground">{t('sync_folder_desc')}</p>
        <Button size="sm" variant="outline" asChild><a href="/drives?tab=inbox">{t('sync_folder')}</a></Button>
      </div>
      {!canManage || (!statusLoading && !configured.sharepoint && !configured.confluence) ? null : <p className="mb-3 font-medium">{t('connector_sync_title')}</p>}
      {!canManage ? (
        null
      ) : !statusLoading && !configured.sharepoint && !configured.confluence ? (
        null
      ) : (
        <div className="flex flex-col gap-2">
          <NativeSelect className="w-full" value={connectorType} disabled={statusLoading} onChange={(e) => setConnectorType(e.target.value as 'sharepoint' | 'confluence')}>
            <NativeSelectOption value="sharepoint">{configured.sharepoint ? t('connector_sharepoint_ready') : t('connector_sharepoint_not_ready')}</NativeSelectOption>
            <NativeSelectOption value="confluence">{configured.confluence ? t('connector_confluence_ready') : t('connector_confluence_not_ready')}</NativeSelectOption>
          </NativeSelect>
          {!statusLoading && !ready ? (
            <Alert variant="warning" title={t('connector_not_configured')} />
          ) : null}
          {connectorType === 'sharepoint' ? (
            <Input
              placeholder={t('sharepoint_site_placeholder')}
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              disabled={!ready}
            />
          ) : (
            <Input
              placeholder={t('confluence_space_placeholder')}
              value={spaceKey}
              onChange={(e) => setSpaceKey(e.target.value)}
              disabled={!ready}
            />
          )}
          <Button disabled={syncLoading || !canSync} onClick={() => void syncExternal()}>
            {syncLoading ? <Spinner /> : null}
            {t('sync_now')}
          </Button>
        </div>
      )}
    </div>
    </AicserUi>
  );
};

const KnowledgePageContent: React.FC<{ canManage: boolean; embedded?: boolean }> = ({ canManage, embedded = false }) => {
  const t = useTranslations('knowledge');
  const router = useRouter();
  const searchParams = useSearchParams();
  const orgId = useOrganizationStore((s) => s.currentOrganization?.id);
  const projectId = useProjectStore((s) => s.currentProject?.id);
  const orgIdStr = orgId != null ? String(orgId) : undefined;
  const projectIdStr = projectId != null ? String(projectId) : undefined;

  const { libraries, isLoading: libsLoading, refetch: refetchLibs } = useKnowledgeLibraries(
    orgIdStr,
    projectIdStr,
  );
  const createLibrary = useCreateKnowledgeLibrary();
  const deleteLibrary = useDeleteKnowledgeLibrary();
  const backfillLibraries = useBackfillKnowledgeLibraries();

  // One-time migration: knowledge_base data sources created before the Library
  // concept existed (e.g. via direct upload elsewhere) have no KnowledgeLibrary
  // row, so they never appear here even though their documents are real and
  // queryable — this page would look empty/broken despite working data existing.
  // Runs once per org per page load; idempotent server-side (skips sources that
  // already have a library), so a stale-closure re-run just no-ops.
  const backfillAttempted = React.useRef<string | null>(null);
  useEffect(() => {
    if (!orgIdStr || libsLoading || libraries.length > 0) return;
    if (backfillAttempted.current === orgIdStr) return;
    backfillAttempted.current = orgIdStr;
    backfillLibraries.mutate(orgIdStr, {
      onSuccess: (result) => {
        if (result.created > 0) void refetchLibs();
      },
    });
  }, [orgIdStr, libsLoading, libraries.length, backfillLibraries, refetchLibs]);

  const [selectedLibraryId, setSelectedLibraryId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  // Folded sections under the documents (occasional tasks), opened by deep links too.
  const [openPanels, setOpenPanels] = useState<string[]>([]);
  const [citationDrawerOpen, setCitationDrawerOpen] = useState(false);
  const [highlightDocumentId, setHighlightDocumentId] = useState<string | null>(null);
  const [libraryName, setLibraryName] = useState('');
  const [libraryDescription, setLibraryDescription] = useState('');
  const [libraryScope, setLibraryScope] = useState<'organization' | 'project'>('organization');
  const [nameError, setNameError] = useState('');
  const [docPage, setDocPage] = useState(1);

  const citationDocumentId = searchParams?.get('document_id');
  const citationChunkId = searchParams?.get('chunk_id');
  const citationExcerpt = searchParams?.get('excerpt');
  const citationSource = searchParams?.get('source');
  const citationPages = searchParams?.get('pages');
  const urlTab = searchParams?.get('section') ?? searchParams?.get('tab');
  const fromCitation = searchParams?.get('from') === 'citation';

  const activeLibrary = useMemo(() => {
    const fromUrl = searchParams?.get('library_id');
    if (fromUrl && libraries.some((l) => l.id === fromUrl)) return fromUrl;
    const fromDs = searchParams?.get('data_source_id');
    if (fromDs) {
      const match = libraries.find((l) => l.data_source_id === fromDs);
      if (match) return match.id;
    }
    return selectedLibraryId ?? libraries[0]?.id ?? null;
  }, [searchParams, libraries, selectedLibraryId]);

  useEffect(() => {
    if (activeLibrary) setSelectedLibraryId(activeLibrary);
  }, [activeLibrary]);

  useEffect(() => {
    if (!urlTab) return;
    // Old links (?tab=search / retrieval / advanced / connectors / documents) keep working.
    if (['search', 'retrieval', 'test-search'].includes(urlTab)) setOpenPanels(['test-search']);
    else if (['connectors', 'advanced', 'sync'].includes(urlTab)) setOpenPanels(['sync']);
  }, [urlTab]);

  useEffect(() => {
    if (!fromCitation || !citationDocumentId) return;
    setHighlightDocumentId(citationDocumentId);
    setCitationDrawerOpen(true);
  }, [fromCitation, citationDocumentId, urlTab]);

  const library = libraries.find((l) => l.id === activeLibrary) ?? null;
  const activeDataSourceId = library?.data_source_id ?? null;

  const { documents, isLoading: docsLoading, refetch } = useKnowledgeDocuments(
    activeDataSourceId ?? undefined,
  );
  // A document that finished reading changes the library's "ready to search" count.
  const readyNow = documents.filter((d) => d.status === 'ready').length;
  const readySeen = React.useRef<{ source: string | null; ready: number } | null>(null);
  useEffect(() => {
    const seen = readySeen.current;
    readySeen.current = { source: activeDataSourceId, ready: readyNow };
    if (seen && seen.source === activeDataSourceId && seen.ready !== readyNow) void refetchLibs();
  }, [readyNow, activeDataSourceId, refetchLibs]);
  const { mutateAsync: deleteDocument, isPending: deleting } = useDeleteKnowledgeDocument();
  const { mutateAsync: updateDocument, isPending: renamingDoc } = useUpdateKnowledgeDocument();
  const updateLibrary = useUpdateKnowledgeLibrary();
  const [extractOpen, setExtractOpen] = useState(false);
  const uploadDoc = useUploadKnowledgeDocument();
  const reindexKb = useReindexKnowledgeBase();
  const retryDoc = useRetryKnowledgeDocument();
  const [retryingDocId, setRetryingDocId] = useState<string | null>(null);

  const handleRetryDoc = async (doc: KnowledgeDocument) => {
    try {
      setRetryingDocId(doc.id);
      await retryDoc.mutateAsync(doc.id);
      message.success(t('retry_queued'));
      void refetch();
    } catch (err) {
      message.error(formatApiValidationError(err));
    } finally {
      setRetryingDocId(null);
    }
  };

  useEffect(() => {
    if (!highlightDocumentId || docsLoading) return;
    const timer = window.setTimeout(() => {
      document.getElementById(`knowledge-doc-${highlightDocumentId}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [highlightDocumentId, docsLoading, documents.length]);

  const openAiSearch = (libraryId?: string | null) => {
    router.push(
      libraryId
        ? getChatHref({ mode: 'ai_search', library_id: libraryId })
        : getChatHref({ mode: 'ai_search' }),
    );
  };

  const triggerUpload = () => {
    if (!activeDataSourceId || !canManage) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,.txt,.md,.docx,.csv,.vtt,.srt';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file || !activeDataSourceId) return;
      try {
        await uploadDoc.mutateAsync({
          file,
          dataSourceId: activeDataSourceId,
        });
        message.success(t('upload_success'));
        void refetch();
        void refetchLibs();
      } catch (err) {
        message.error(formatApiValidationError(err));
      }
    };
    input.click();
  };

  const scopeTag = (lib: KnowledgeLibrary) => (
    <Badge variant="outline" className="page-table-tag">
      {lib.scope === 'project' ? t('scope_project') : t('scope_company')}
    </Badge>
  );

  const handleDeleteLibrary = (lib: KnowledgeLibrary) => {
    dialog.confirm({
      title: t('delete_library_confirm'),
      content: lib.name,
      okType: 'danger',
      onOk: async () => {
        await deleteLibrary.mutateAsync(lib.id);
        message.success(t('library_deleted'));
        if (selectedLibraryId === lib.id) setSelectedLibraryId(null);
        void refetchLibs();
      },
    });
  };

  const handleDeleteDoc = (doc: KnowledgeDocument) => {
    dialog.confirm({
      title: t('delete_confirm_title'),
      content: t('delete_confirm_content', { name: doc.filename }),
      okType: 'danger',
      onOk: async () => {
        await deleteDocument(doc.id);
        message.success(t('deleted_success'));
        void refetch();
        void refetchLibs();
      },
    });
  };

  const handleRenameDoc = (doc: KnowledgeDocument) => {
    let nextName = doc.filename;
    dialog.confirm({
      title: t('rename_document'),
      content: (
        <AicserUi>
        <Input
          defaultValue={doc.filename}
          onChange={(e) => {
            nextName = e.target.value;
          }}
          maxLength={512}
        />
        </AicserUi>
      ),
      okText: t('save'),
      onOk: async () => {
        const name = nextName.trim();
        if (!name || name === doc.filename) return;
        try {
          await updateDocument({ docId: doc.id, filename: name });
          message.success(t('renamed_success'));
          void refetch();
        } catch (err) {
          message.error(formatApiValidationError(err) || t('rename_failed'));
          throw err;
        }
      },
    });
  };

  const handleRenameLibrary = (lib: KnowledgeLibrary) => {
    let nextName = lib.name;
    dialog.confirm({
      title: t('rename_library'),
      content: (
        <AicserUi>
        <Input
          defaultValue={lib.name}
          onChange={(e) => {
            nextName = e.target.value;
          }}
          maxLength={120}
        />
        </AicserUi>
      ),
      okText: t('save'),
      onOk: async () => {
        const name = nextName.trim();
        if (!name || name === lib.name) return;
        try {
          await updateLibrary.mutateAsync({ libraryId: lib.id, name });
          message.success(t('library_renamed'));
          void refetchLibs();
        } catch (err) {
          message.error(formatApiValidationError(err) || t('rename_failed'));
          throw err;
        }
      },
    });
  };

  // Personal data is removed before indexing unless the library turned it off.
  const redactsPersonalData = (lib: KnowledgeLibrary) => lib.settings?.redact_personal_data !== false;

  const statusIcon = (status: string) => {
    switch (status) {
      case 'ready':
        return <CircleCheck style={{ color: 'var(--ant-color-success)' }} />;
      case 'failed':
        return <CircleX style={{ color: 'var(--ant-color-error)' }} />;
      case 'processing':
        return <Loader2 className="animate-spin" />;
      default:
        return null;
    }
  };

  const statusLabel = (status: string) =>
    t(`doc_status_${['ready', 'failed', 'processing', 'pending', 'queued'].includes(status) ? status : 'processing'}` as never);

  const librarySelectOptions = libraries.map((l) => ({ value: l.id, label: l.name }));
  const retrievalDataSourceOptions = libraries
    .filter((l) => l.data_source_id)
    .map((l) => ({ value: l.data_source_id, label: l.name }));

  const documentsView = (
    !library ? (
        <Empty
          title={t('documents_need_library')}
          description={t('empty_libraries_desc')}
          action={canManage ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus />
              {t('create_library')}
            </Button>
          ) : undefined}
        />
      ) : docsLoading && documents.length === 0 ? (
        <div style={{ padding: '8px 0' }}>
          <TableRowsSkeleton columns={4} rows={6} />
        </div>
      ) : documents.length === 0 ? (
        <Empty
          title={t('empty_documents_title')}
          description={t('empty_documents_desc')}
          action={canManage ? (
            <Button disabled={uploadDoc.isPending} onClick={triggerUpload}>
              {uploadDoc.isPending ? <Spinner /> : <Upload />}
              {t('upload_document')}
            </Button>
          ) : undefined}
        />
      ) : (
        (() => {
          const pageSize = 20;
          const pages = Math.max(1, Math.ceil(documents.length / pageSize));
          const page = Math.min(docPage, pages);
          const rows = documents.slice((page - 1) * pageSize, page * pageSize);
          return (
            <>
              {docsLoading ? <Spinner /> : null}
              <Table className="page-data-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('col_filename')}</TableHead>
                    <TableHead>{t('col_status')}</TableHead>
                    <TableHead>{t('col_chunks')}</TableHead>
                    {canManage ? <TableHead /> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((record) => (
                    <TableRow
                      key={record.id}
                      id={`knowledge-doc-${record.id}`}
                      style={record.id === highlightDocumentId ? { background: 'color-mix(in srgb, var(--ant-color-primary) 10%, transparent)' } : undefined}
                    >
                      <TableCell>
                        <span className="inline-flex items-center gap-2">
                          <BookOpen />
                          <span className="truncate" style={{ maxWidth: 280 }}>{record.filename}</span>
                        </span>
                      </TableCell>
                      <TableCell>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="inline-flex items-center gap-2">
                              {statusIcon(record.status)}
                              <Badge variant={record.status === 'failed' ? 'destructive' : 'outline'} className="page-table-tag">{statusLabel(record.status)}</Badge>
                            </span>
                          </TooltipTrigger>
                          {record.error_message ? <TooltipContent>{record.error_message}</TooltipContent> : null}
                        </Tooltip>
                      </TableCell>
                      <TableCell>{record.chunk_count}</TableCell>
                      {canManage ? (
                        <TableCell>
                          <div className="flex justify-end gap-1">
                            {record.status !== 'ready' ? (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button variant="ghost" size="icon-sm" disabled={retryingDocId === record.id} aria-label={t('retry')} onClick={() => handleRetryDoc(record)}>
                                    {retryingDocId === record.id ? <Spinner /> : <RotateCw />}
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>{t('retry')}</TooltipContent>
                              </Tooltip>
                            ) : null}
                            <Button variant="ghost" size="icon-sm" disabled={renamingDoc} aria-label={t('rename')} onClick={() => handleRenameDoc(record)}>
                              {renamingDoc ? <Spinner /> : <Pencil />}
                            </Button>
                            <Button variant="ghost" size="icon-sm" disabled={deleting} aria-label={t('delete_confirm_title')} onClick={() => handleDeleteDoc(record)}>
                              {deleting ? <Spinner /> : <Trash2 />}
                            </Button>
                          </div>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {documents.length > pageSize ? (
                <div className="mt-2 flex items-center justify-end gap-2">
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setDocPage(page - 1)}>‹</Button>
                  <span className="text-xs text-muted-foreground">{page} / {pages}</span>
                  <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setDocPage(page + 1)}>›</Button>
                </div>
              ) : null}
            </>
          );
        })()
      )
  );

  const toggleRedaction = async () => {
    if (!library) return;
    const next = !redactsPersonalData(library);
    try {
      await updateLibrary.mutateAsync({
        libraryId: library.id,
        settings: { ...(library.settings ?? {}), redact_personal_data: next },
      });
      message.success(next ? t('redaction_enabled') : t('redaction_disabled'));
      void refetchLibs();
    } catch (err) {
      message.error(formatApiValidationError(err));
    }
  };

  const reindexLibrary = async () => {
    if (!activeDataSourceId) return;
    try {
      const result = await reindexKb.mutateAsync(activeDataSourceId);
      message.success(result.message || t('reindex_started'));
    } catch (err) {
      message.error(formatApiValidationError(err));
    }
  };

  const submitLibrary = async () => {
    const name = libraryName.trim();
    if (!name) {
      setNameError(t('library_name'));
      return;
    }
    if (!orgIdStr) return;
    setNameError('');
    try {
      const created = await createLibrary.mutateAsync({
        name,
        description: libraryDescription,
        organization_id: orgIdStr,
        scope: libraryScope,
        project_id: libraryScope === 'project' ? projectIdStr : undefined,
      });
      message.success(t('library_created'));
      setCreateOpen(false);
      setLibraryName('');
      setLibraryDescription('');
      setLibraryScope('organization');
      setSelectedLibraryId(created.id);
      void refetchLibs();
    } catch (err) {
      message.error(formatApiValidationError(err));
    }
  };

  // One screen, master–detail: pick a library on the left; its documents are the main
  // content; checking search and syncing from apps are occasional, so they stay folded
  // until asked for (they replaced four tabs that split one job into four places).
  const libraryList = (
    <div className="kb-library-list" role="listbox" aria-label={t('libraries_heading')}>
      <div className="kb-library-list__head">
        <span className="text-sm font-medium text-muted-foreground">{t('libraries_heading')}</span>
        {canManage ? (
          <Button variant="ghost" size="icon-sm" onClick={() => setCreateOpen(true)} aria-label={t('create_library')} title={t('create_library')}>
            <Plus />
          </Button>
        ) : null}
      </div>
      {libsLoading && libraries.length === 0 ? (
        <TableRowsSkeleton columns={1} rows={4} />
      ) : (
        libraries.map((lib) => {
          const active = lib.id === library?.id;
          return (
            <button
              type="button"
              key={lib.id}
              role="option"
              aria-selected={active}
              className={`kb-library-item${active ? ' kb-library-item--active' : ''}`}
              onClick={() => {
                setSelectedLibraryId(lib.id);
                setHighlightDocumentId(null);
              }}
            >
              <BookOpen />
              <span className="kb-library-item__name">{lib.name}</span>
              <span className="kb-library-item__count">{lib.document_count ?? 0}</span>
            </button>
          );
        })
      )}
    </div>
  );

  const hasDocuments = documents.length > 0;

  const libraryMenu = library ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" aria-label={t('more_actions')} title={t('more_actions')}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => setCreateOpen(true)}><Plus />{t('create_library')}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => handleRenameLibrary(library)}><Pencil />{t('rename')}</DropdownMenuItem>
        {isEnterpriseEdition ? (
          <DropdownMenuItem onClick={() => setExtractOpen(true)}><Table2 />{t('extract_menu')}</DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => void toggleRedaction()}>
          <Shield />{redactsPersonalData(library) ? t('redaction_on') : t('redaction_off')}
        </DropdownMenuItem>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuItem onClick={() => void reindexLibrary()}><RotateCw />{t('reindex')}</DropdownMenuItem>
          </TooltipTrigger>
          <TooltipContent>{t('reindex_hint')}</TooltipContent>
        </Tooltip>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => handleDeleteLibrary(library)}><Trash2 />{t('delete_library')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;

  const libraryDetail = !library ? (
    <Empty
      title={t('empty_libraries_title')}
      description={t('empty_libraries_desc')}
      action={canManage ? (
        <Button onClick={() => setCreateOpen(true)}><Plus />{t('create_library')}</Button>
      ) : undefined}
    />
  ) : (
    <div className="kb-detail">
      <div className="kb-detail__head">
        <div className="kb-detail__title">
          <h4 className="m-0 text-lg font-medium">{library.name}</h4>
          {scopeTag(library)}
          <InfoHint text={t('upload_trust')} />
          {hasDocuments ? (
            <span className="text-sm text-muted-foreground">
              {t('library_ready_count', {
                ready: library.ready_document_count ?? 0,
                total: library.document_count ?? 0,
              })}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManage && hasDocuments ? (
            <Button disabled={uploadDoc.isPending} onClick={triggerUpload}>
              {uploadDoc.isPending ? <Spinner /> : <Upload />}
              {t('upload_document')}
            </Button>
          ) : null}
          {(library.ready_document_count ?? 0) > 0 ? (
            <Button variant="outline" onClick={() => openAiSearch(library.id)}>
              <MessageSquare />
              {t('ask_about_library')}
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="icon"
            aria-label={t('refresh')}
            title={t('refresh')}
            onClick={() => {
              void refetch();
              void refetchLibs();
            }}
          >
            <RefreshCw />
          </Button>
          {canManage ? libraryMenu : null}
        </div>
      </div>
      {documentsView}

      <Accordion type="multiple" value={openPanels} onValueChange={setOpenPanels} className="kb-more">
        {hasDocuments ? (
          <AccordionItem value="test-search">
            <AccordionTrigger>
              <span className="font-medium">{t('tab_test_search')}</span> <InfoHint text={t('tab_desc_test_search')} />
            </AccordionTrigger>
            <AccordionContent>
              <KnowledgeSearchPanel
                dataSourceId={activeDataSourceId}
                dataSourceOptions={retrievalDataSourceOptions}
                showDataSourceSelector={false}
                showRetrievalHint={false}
                defaultTopK={8}
              />
            </AccordionContent>
          </AccordionItem>
        ) : null}
        <AccordionItem value="sync">
          <AccordionTrigger>
            <span className="font-medium">{t('tab_sync')}</span> <InfoHint text={t('tab_desc_sync')} />
          </AccordionTrigger>
          <AccordionContent>
            <ConnectorSyncPanel dataSourceId={activeDataSourceId} canManage={canManage} />
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );

  const createButton = canManage ? (
    <Button variant="outline" onClick={() => setCreateOpen(true)}>
      <Plus />
      {t('create_library')}
    </Button>
  ) : null;
  const Shell = embedded ? React.Fragment : DashboardPageShell;
  const layout = (
    <div className={`kb-layout${libraries.length > 1 ? '' : ' kb-layout--single'}`}>
      {libraries.length > 1 ? (
        <>
          {libraryList}
          <Combobox
            className="kb-library-select w-full"
            value={library?.id ?? ''}
            onChange={(id) => setSelectedLibraryId(id)}
            options={librarySelectOptions}
            aria-label={t('select_library')}
          />
        </>
      ) : null}
      {libraryDetail}
    </div>
  );

  return (
    <AicserUi>
    <Shell>
      {embedded ? (
        layout
      ) : (
        <>
          <DashboardPageHeader icon={<BookOpen />} title={t('title_libraries')} description={t('subtitle')} extra={createButton} />
          <div className="page-body">
            <Card className="page-section-card content-card"><CardContent>{layout}</CardContent></Card>
          </div>
        </>
      )}

      <KnowledgeCitationDrawer
        open={citationDrawerOpen}
        onClose={() => {
          setCitationDrawerOpen(false);
          setHighlightDocumentId(null);
          if (fromCitation) {
            router.replace('/data?tab=documents', { scroll: false });
          }
        }}
        documentId={citationDocumentId}
        chunkId={citationChunkId}
        source={citationSource || undefined}
        excerpt={citationExcerpt || undefined}
        pages={citationPages || undefined}
      />

      {library ? (
        <ExtractTableModal
          open={extractOpen}
          libraryId={library.id}
          libraryName={library.name}
          onClose={() => setExtractOpen(false)}
        />
      ) : null}
      <Dialog open={createOpen} onOpenChange={(next) => { if (!next) setCreateOpen(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('create_library')}</DialogTitle>
          </DialogHeader>
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submitLibrary(); }}>
            <Field>
              <FieldLabel>{t('library_name')}</FieldLabel>
              <Input value={libraryName} onChange={(e) => setLibraryName(e.target.value)} aria-invalid={Boolean(nameError)} />
              {nameError ? <FieldError>{nameError}</FieldError> : null}
            </Field>
            <Field>
              <FieldLabel>{t('library_description')}</FieldLabel>
              <Textarea rows={2} value={libraryDescription} onChange={(e) => setLibraryDescription(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel>{t('library_scope')}</FieldLabel>
              <NativeSelect className="w-full" value={libraryScope} onChange={(e) => setLibraryScope(e.target.value as 'organization' | 'project')}>
                <NativeSelectOption value="organization">{t('scope_company')}</NativeSelectOption>
                <NativeSelectOption value="project">{t('scope_project')}</NativeSelectOption>
              </NativeSelect>
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}><UiText s="Cancel" /></Button>
              <Button type="submit" disabled={createLibrary.isPending}>
                {createLibrary.isPending ? <Spinner /> : null}
                {t('create_library')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Shell>
    </AicserUi>
  );
};

/** The document libraries, with the same access rules wherever they appear. */
export const DocumentLibraries: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const t = useTranslations('knowledge');
  const { hasPermission, loading } = usePermissions();
  const canAccess =
    hasPermission(Permission.KNOWLEDGE_VIEW) ||
    hasPermission(Permission.KNOWLEDGE_SEARCH) ||
    hasPermission(Permission.KNOWLEDGE_MANAGE_LIBRARIES) ||
    hasPermission(Permission.KNOWLEDGE_EDIT);
  const canManage =
    hasPermission(Permission.KNOWLEDGE_MANAGE_LIBRARIES) ||
    hasPermission(Permission.KNOWLEDGE_EDIT);

  if (!loading && !canAccess) {
    return (
      <AccessDenied
        title={t('access_denied_title')}
        description={t('access_denied_desc')}
        secondaryAction={{ label: t('open_ai_search_mode'), href: getChatHref({ mode: 'ai_search' }) }}
      />
    );
  }

  return <KnowledgePageContent canManage={canManage} embedded={embedded} />;
};

export default DocumentLibraries;
