'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';

/**
 * Dashboard library navigator — mirrors Chart Designer sidebar:
 * facets, collections, server search, infinite load. Single source of truth.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Copy,
  Folder,
  Import,
  LayoutDashboard,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/aicser-ui/accordion';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify as message } from '@/lib/ui/notify';
import { ImportReportModal } from './ImportReportModal';
import { useLocale, useTranslations } from 'next-intl';
import { getChatHref } from '@/utils/appPaths';
import { useProjectStore } from '@/stores/useProjectStore';
import { chartService, type DashboardTemplate } from '../../../services/chartService';
import { useDashboardStore } from '../../../stores/useDashboardStore';
import {
  dashboardLibraryService,
  type DashboardCollection,
  type DashboardLibraryFacet,
  type DashboardLibraryItem,
} from '../../../services/dashboardLibraryService';
import { formatApiValidationError } from '@/utils/validationErrorMessage';
import { LibraryCollectionControls } from '@/components/library/LibraryCollectionControls';
import { useImpactConfirm } from '@/components/impact/impact';
import { friendlyError } from '@/utils/friendlyError';

const isEnterpriseEdition = ['enterprise', 'ee'].includes(
  (process.env.NEXT_PUBLIC_EDITION || '').toLowerCase(),
);

export function DashboardsSection() {
  const t = useTranslations('dashboard_tabs');
  const confirmWithImpact = useImpactConfirm();
  const activeDashboardId = useDashboardStore((s) => s.activeDashboardId);
  // The open dashboard's count follows the board as charts are added or removed; the others
  // keep the count the list was loaded with.
  const activeChartCount = useDashboardStore((s) => s.widgets.filter((w) => w.chartId != null).length);
  const setActiveDashboardId = useDashboardStore((s) => s.setActiveDashboardId);
  const loadDashboardById = useDashboardStore((s) => s.loadDashboardById);
  const addDashboard = useDashboardStore((s) => s.addDashboard);
  const duplicateDashboard = useDashboardStore((s) => s.duplicateDashboard);
  const removeDashboard = useDashboardStore((s) => s.removeDashboard);
  const updateDashboardName = useDashboardStore((s) => s.updateDashboardName);
  const fetchDashboards = useDashboardStore((s) => s.fetchDashboards);
  const toggleStarDashboard = useDashboardStore((s) => s.toggleStarDashboard);
  const starredDashboardIds = useDashboardStore((s) => s.starredDashboardIds);
  const { currentProjectId } = useProjectStore();

  const [facet, setFacet] = useState<DashboardLibraryFacet>('all');
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [collections, setCollections] = useState<DashboardCollection[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [items, setItems] = useState<DashboardLibraryItem[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const locale = useLocale();
  // Names used by more than one dashboard (older repeated AI builds): those rows also show when
  // each was made, so they can be told apart.
  const sharedNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of items) {
      const key = String(d.title || d.name || '').trim().toLowerCase();
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    return new Set([...counts].filter(([, n]) => n > 1).map(([k]) => k));
  }, [items]);
  const createdLabel = useMemo(
    () => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
    [locale],
  );
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const offsetRef = useRef(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [templates, setTemplates] = useState<DashboardTemplate[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [creatingTemplateId, setCreatingTemplateId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadCollections = useCallback(async () => {
    try {
      const rows = await dashboardLibraryService.listCollections(currentProjectId);
      setCollections(rows);
    } catch {
      setCollections([]);
    }
  }, [currentProjectId]);

  const loadPage = useCallback(
    async (reset: boolean) => {
      if (reset) setLoading(true);
      else setLoadingMore(true);
      try {
        const nextOffset = reset ? 0 : offsetRef.current;
        const page = await dashboardLibraryService.list({
          projectId: currentProjectId,
          q: debouncedSearch || undefined,
          facet,
          collectionId,
          limit: 40,
          offset: nextOffset,
          detail: 'summary',
        });
        setItems((prev) => (reset ? page.dashboards : [...prev, ...page.dashboards]));
        setTotal(page.total);
        const advanced = page.offset + page.dashboards.length;
        offsetRef.current = advanced;
        setHasMore(page.hasMore);
        // Keep store stars in sync for toolbar
        const favIds = page.dashboards.filter((d) => d.isFavorite).map((d) => String(d.id));
        if (reset && favIds.length) {
          useDashboardStore.setState((state) => {
            const next = new Set(state.starredDashboardIds);
            favIds.forEach((id) => next.add(id));
            return { starredDashboardIds: next };
          });
        }
      } catch (err) {
        console.error('[DashboardsSection] load failed', err);
        if (reset) {
          setItems([]);
          setTotal(0);
          offsetRef.current = 0;
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [currentProjectId, debouncedSearch, facet, collectionId],
  );

  useEffect(() => {
    void loadCollections();
  }, [loadCollections]);

  useEffect(() => {
    void loadPage(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId, debouncedSearch, facet, collectionId]);

  useEffect(() => {
    if (facet === 'trash' && collectionId) setCollectionId(null);
  }, [facet, collectionId]);

  useEffect(() => {
    let cancelled = false;
    const loadTemplates = async () => {
      setIsLoadingTemplates(true);
      try {
        const nextTemplates = await chartService.getDashboardTemplates();
        if (!cancelled) setTemplates(nextTemplates);
      } catch {
        if (!cancelled) setTemplates([]);
      } finally {
        if (!cancelled) setIsLoadingTemplates(false);
      }
    };
    void loadTemplates();
    return () => {
      cancelled = true;
    };
  }, []);

  const facetOptions = useMemo(
    () => [
      { value: 'all', label: t('facet_all') },
      { value: 'recent', label: t('facet_recent') },
      { value: 'favorites', label: t('facet_favorites_label') },
      { value: 'unfiled', label: t('facet_unfiled') },
      { value: 'trash', label: t('facet_trash') },
    ],
    [t],
  );

  const handleSelect = async (id: string) => {
    setActiveDashboardId(id);
    await loadDashboardById(id);
    try {
      await dashboardLibraryService.touch(id);
    } catch {
      /* optional */
    }
  };

  const handleCreate = async () => {
    try {
      await addDashboard();
      await loadPage(true);
      await fetchDashboards();
      message.success(t('new_dashboard'));
    } catch (error) {
      message.error(formatApiValidationError(error));
    }
  };

  const handleCreateFromTemplate = async (template: DashboardTemplate) => {
    if (isEnterpriseEdition && !currentProjectId) {
      message.warning(t('select_project_first'));
      return;
    }
    setCreatingTemplateId(template.id);
    try {
      const result = await chartService.createDashboardFromTemplate({
        templateId: template.id,
        projectId: isEnterpriseEdition ? String(currentProjectId) : undefined,
        dashboardName: template.default_dashboard_name,
      });
      await fetchDashboards();
      await loadPage(true);
      const createdId = result?.dashboard?.id;
      if (createdId) {
        setActiveDashboardId(String(createdId));
        await loadDashboardById(String(createdId));
      }
      message.success(
        t('template_created', {
          title: result?.dashboard?.title || template.default_dashboard_name || template.name,
        }),
      );
    } catch (error) {
      message.error(friendlyError(error, t('template_create_failed')));
    } finally {
      setCreatingTemplateId(null);
    }
  };

  const beginRename = (id: string, name: string) => {
    setEditingId(id);
    setEditingName(name);
  };

  const commitRename = async () => {
    if (!editingId) return;
    const nextName = editingName.trim();
    if (!nextName) {
      setEditingId(null);
      return;
    }
    try {
      await updateDashboardName(editingId, nextName);
      setItems((prev) =>
        prev.map((d) => (String(d.id) === editingId ? { ...d, title: nextName, name: nextName } : d)),
      );
      message.success(t('dashboard_renamed'));
    } catch {
      message.error(t('failed_rename_dashboard'));
    } finally {
      setEditingId(null);
    }
  };

  const confirmRemove = (id: string, name: string) => {
    void confirmWithImpact({
      kind: 'dashboard',
      id,
      title: t('trash_dashboard_title'),
      content: t('trash_dashboard_confirm', { name }),
      okText: t('move_to_trash'),
      danger: true,
      onOk: async () => {
        try {
          await removeDashboard(id);
          setItems((prev) => prev.filter((d) => String(d.id) !== String(id)));
          setTotal((n) => Math.max(0, n - 1));
          message.success(t('moved_to_trash'));
        } catch {
          message.error(t('failed_remove_dashboard'));
        }
      },
    });
  };

  const handleRestore = async (id: string) => {
    try {
      await dashboardLibraryService.restore(id);
      setItems((prev) => prev.filter((d) => String(d.id) !== String(id)));
      setTotal((n) => Math.max(0, n - 1));
      message.success(t('restored'));
      await fetchDashboards();
    } catch {
      message.error(t('restore_failed'));
    }
  };

  const handlePurge = (id: string, name: string) => {
    void confirmWithImpact({
      kind: 'dashboard',
      id,
      title: t('purge_dashboard_title'),
      content: t('purge_dashboard_confirm', { name }),
      okText: t('delete_permanently'),
      danger: true,
      onOk: async () => {
        try {
          await dashboardLibraryService.purge(id);
          setItems((prev) => prev.filter((d) => String(d.id) !== String(id)));
          setTotal((n) => Math.max(0, n - 1));
          message.success(t('purged'));
          await fetchDashboards();
        } catch {
          message.error(t('failed_remove_dashboard'));
        }
      },
    });
  };

  const moveToCollection = async (dashboardId: string, nextCollectionId: string | null) => {
    try {
      await dashboardLibraryService.assignCollection(dashboardId, nextCollectionId);
      if (collectionId && nextCollectionId !== collectionId) {
        setItems((prev) => prev.filter((d) => String(d.id) !== String(dashboardId)));
      } else {
        setItems((prev) =>
          prev.map((d) =>
            String(d.id) === String(dashboardId) ? { ...d, collectionId: nextCollectionId } : d,
          ),
        );
      }
    } catch (err) {
      message.error(formatApiValidationError(err));
    }
  };

  const renderDashboardRow = (listed: DashboardLibraryItem) => {
    const dashboard =
      String(listed.id) === String(activeDashboardId) ? { ...listed, chartCount: activeChartCount } : listed;
    const id = String(dashboard.id);
    const name = dashboard.title || dashboard.name || id;
    const isActive = id === activeDashboardId;
    const isStarred = starredDashboardIds.has(id) || Boolean(dashboard.isFavorite);
    return (
      <div
        key={id}
        className={`dashboard-drawer-row${isActive ? ' active' : ''}`}
        onClick={() => void handleSelect(id)}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            void handleSelect(id);
          }
        }}
      >
        <LayoutDashboard className="dashboard-drawer-row-icon size-4" />
        {editingId === id ? (
          <Input
            className="h-7"
            value={editingName}
            autoFocus
            onChange={(event) => setEditingName(event.target.value)}
            onBlur={() => void commitRename()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void commitRename();
            }}
            onClick={(event) => event.stopPropagation()}
          />
        ) : (
          <div className="dashboard-drawer-row-main" title={name}>
            <span className="dashboard-drawer-row-title">{name}</span>
            {typeof dashboard.chartCount === 'number' || (sharedNames.has(name.trim().toLowerCase()) && dashboard.created_at) ? (
              <span className="dashboard-drawer-row-meta">
                {[
                  typeof dashboard.chartCount === 'number' ? t('charts_count', { count: dashboard.chartCount }) : null,
                  sharedNames.has(name.trim().toLowerCase()) && dashboard.created_at
                    ? createdLabel.format(new Date(dashboard.created_at))
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            ) : null}
          </div>
        )}
        <div className="dashboard-drawer-row-actions" onClick={(event) => event.stopPropagation()}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t('star_toggle')}
                onClick={() => {
                  toggleStarDashboard(id);
                  setItems((prev) =>
                    prev.map((d) =>
                      String(d.id) === id ? { ...d, isFavorite: !isStarred } : d,
                    ),
                  );
                }}
              >
                <Star className={isStarred ? 'fill-current' : undefined} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('star_toggle')}</TooltipContent>
          </Tooltip>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t('more_dashboard_actions')}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {facet === 'trash' ? (
                <>
                  <DropdownMenuItem onSelect={() => void handleRestore(id)}>
                    <Undo2 />
                    {t('restore')}
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onSelect={() => handlePurge(id, name)}>
                    <Trash2 />
                    {t('delete_permanently')}
                  </DropdownMenuItem>
                </>
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => beginRename(id, name)}>
                    <Pencil />
                    {t('rename')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      void (async () => {
                        try {
                          await duplicateDashboard(id);
                          await loadPage(true);
                          message.success(t('dashboard_duplicated'));
                        } catch {
                          message.error(t('dashboard_duplicate_failed'));
                        }
                      })();
                    }}
                  >
                    <Copy />
                    {t('duplicate')}
                  </DropdownMenuItem>
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <Folder />
                      {t('move_to_folder')}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <DropdownMenuItem onSelect={() => void moveToCollection(id, null)}>
                        {t('unassigned')}
                      </DropdownMenuItem>
                      {collections.map((c) => (
                        <DropdownMenuItem key={c.id} onSelect={() => void moveToCollection(id, c.id)}>
                          {c.name}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuItem variant="destructive" onSelect={() => confirmRemove(id, name)}>
                    <Trash2 />
                    {t('move_to_trash')}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    );
  };

  return (
    <AicserUi>
    <div className="dashboard-drawer">
      <div className="dashboard-drawer-actions">
        <Button className="w-full" onClick={() => void handleCreate()}>
          <Plus />
          {t('new_dashboard')}
        </Button>
        {isEnterpriseEdition ? (
          <Link href={getChatHref({ mode: 'dashboard' })}>
            <Button variant="outline" className="dashboard-drawer-create-ai w-full">
              <AicserAvatar size={16} />
              {t('new_dashboard_with_ai')}
            </Button>
          </Link>
        ) : null}
        {isEnterpriseEdition ? (
          <Button variant="ghost" className="w-full" onClick={() => setImportOpen(true)}>
            <Import />
            {t('import_report')}
          </Button>
        ) : null}
        <ImportReportModal open={importOpen} projectId={currentProjectId != null ? String(currentProjectId) : null} onClose={() => setImportOpen(false)} />
      </div>

      <div className="dashboard-drawer-toolbar">
        <div className="dashboard-drawer-search relative">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            className="pr-7 pl-7"
            placeholder={t('search_dashboards')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t('search_dashboards')}
          />
          {search ? (
            <button type="button" className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground" aria-label="Clear" onClick={() => setSearch('')}>
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>

        <NativeSelect
          size="sm"
          className="dashboard-drawer-facets w-full"
          value={facet}
          onChange={(event) => setFacet(event.target.value as DashboardLibraryFacet)}
          aria-label={t('filter_dashboards')}
        >
          {facetOptions.map((option) => (
            <NativeSelectOption key={option.value} value={option.value}>
              {option.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>

        {facet !== 'trash' ? (
          <LibraryCollectionControls
            className="dashboard-drawer-collection-row"
            collections={collections.map((c) => ({ id: c.id, name: c.name }))}
            value={collectionId}
            onChange={setCollectionId}
            onCollectionsChange={(next) =>
              setCollections(next.map((c) => ({ id: c.id, name: c.name } as DashboardCollection)))
            }
            createCollection={async (name) => {
              const created = await dashboardLibraryService.createCollection(name, currentProjectId);
              return { id: created.id, name: created.name };
            }}
            renameCollection={async (id, name) => {
              const updated = await dashboardLibraryService.renameCollection(id, name, currentProjectId);
              return { id: updated.id, name: updated.name };
            }}
            deleteCollection={async (id) => {
              await dashboardLibraryService.deleteCollection(id, currentProjectId);
              await loadPage(true);
            }}
            labels={{
              allCollections: t('all_collections'),
              newCollection: t('new_folder'),
              renameCollection: t('rename_folder'),
              deleteCollection: t('delete_folder'),
              deleteConfirmTitle: t.raw('delete_folder_title'),
              deleteConfirmBody: t('delete_folder_body'),
              create: t('create_collection'),
              save: t('save'),
              namePlaceholder: t('collection_name_placeholder'),
              created: t('collection_created'),
              renamed: t('collection_renamed'),
              deleted: t('collection_deleted'),
              manageCollection: t('manage_collection'),
              manageCollections: t('manage_collections'),
              noCollections: t('no_collections_yet'),
              filterByCollection: t('filter_by_collection'),
            }}
          />
        ) : null}

        <div className="dashboard-drawer-count">{t('library_count', { count: total })}</div>
      </div>

      <div className="dashboard-drawer-list">
        {loading ? (
          <div className="dashboard-drawer-loading">
            <Spinner className="size-4" />
            <span>{t('loading_dashboards')}</span>
          </div>
        ) : items.length === 0 ? (
          <Empty
            title={debouncedSearch ? t('no_dashboards_found') : t('no_dashboards_yet')}
            className="dashboard-drawer-empty"
            action={
              debouncedSearch ? (
                <Button variant="outline" size="sm" onClick={() => setSearch('')}>{t('clear_search')}</Button>
              ) : (
                <Button size="sm" onClick={() => void handleCreate()}>{t('new_dashboard')}</Button>
              )
            }
          />
        ) : (
          <>
            {items.map(renderDashboardRow)}
            {hasMore ? (
              <Button
                variant="link"
                size="sm"
                className="dashboard-drawer-load-more"
                disabled={loadingMore}
                onClick={() => void loadPage(false)}
              >
                {loadingMore ? <Spinner /> : null}
                {t('load_more')}
              </Button>
            ) : null}
          </>
        )}
      </div>

      <Accordion type="single" collapsible className="dashboard-drawer-templates">
        <AccordionItem value="templates" className="border-0">
          <AccordionTrigger className="py-2 text-sm">{t('sample_dashboards')}</AccordionTrigger>
          <AccordionContent>
            {isLoadingTemplates ? (
              <div className="dashboard-drawer-loading compact">
                <Spinner className="size-4" />
                <span>{t('loading_templates')}</span>
              </div>
            ) : templates.length === 0 ? (
              <div className="dashboard-drawer-muted">{t('templates_load_failed')}</div>
            ) : (
              <div className="dashboard-template-list">
                {templates.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    className="dashboard-template-row"
                    disabled={!!creatingTemplateId}
                    onClick={() => void handleCreateFromTemplate(template)}
                  >
                    <span>{template.name}</span>
                    <small>{template.category}</small>
                  </button>
                ))}
              </div>
            )}
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
    </AicserUi>
  );
}
