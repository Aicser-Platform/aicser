'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Image as ImageIcon, LayoutDashboard, Lightbulb, LineChart, Lock, Search } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { useTranslations } from 'next-intl';
import { useDashboards, useCharts } from '@/hooks/useDashboards';
import { useProjects } from '@/hooks/useProjects';
import { useProjectStore } from '@/stores/useProjectStore';
import { useAuthStore as useAuth } from '@/stores/useAuthStore';
import { listCharts, type Chart, type Dashboard } from '@/api/dashboards';
import {
  socialFeedService,
  type AttachmentRef,
  type FeedItem,
  type FeedScope,
} from '@/services/socialFeedService';
import { buildDashboardAttachmentSnapshot, buildChartAttachmentSnapshot } from './buildAttachmentSnapshot';

export interface PickedAttachment extends AttachmentRef {
  title: string;
  /** Captured once, here, at pick time (reusing the exact same fetch +
   * snapshot-build logic the normal "Publish to Feed" flow already uses) so
   * every later viewer gets a cheap static read instead of a fresh live
   * query - see buildAttachmentSnapshot.ts. Null if capture failed or the
   * dashboard/chart has no charts yet; the attachment still works, just
   * renders live instead of from a snapshot. */
  snapshot_payload?: Record<string, unknown> | null;
}

interface AttachmentPickerProps {
  open: boolean;
  /** Already-picked attachments, excluded from the list so the same item can't be added twice. */
  excludeIds: string[];
  /** For cross-referencing each dashboard's project visibility (see the private-project hint below). */
  organizationId?: string;
  onPick: (attachment: PickedAttachment) => void;
  /** Images chosen in the "Image" tab; the composer uploads them (same path as its Add image button). */
  onPickImages?: (files: File[]) => void;
  onClose: () => void;
}

type PickerTab = 'dashboards' | 'charts' | 'published' | 'image';

type CatalogChart = Chart & { dashboardTitle: string };

/**
 * Pick an existing dashboard, a chart within one, or an already-published
 * feed post (insight / chart / dashboard) to attach to a new post.
 *
 * Dashboards: union of the active project's library AND dashboards the
 * author owns across projects. Passing no project_id to the EE list API
 * falls back to created_by == me, which hid project dashboards teammates
 * (or the AI) created; passing only the active project hid other projects
 * the author actually owns.
 *
 * Charts: flattened from those dashboards via GET dashboards/{id}/charts
 * (dashboard_charts placements), the same source the live dashboards app uses.
 *
 * Published: the author's own feed posts, captured with the same snapshot
 * payload Publish to Feed already stored so attach-from-feed matches
 * share-to-feed.
 */
export function AttachmentPicker({ open, excludeIds, organizationId, onPick, onPickImages, onClose }: AttachmentPickerProps) {
  const t = useTranslations('feed_page');
  const { user } = useAuth();
  const currentProjectId = useProjectStore((s) => s.currentProject?.id);
  const projectId = currentProjectId != null ? String(currentProjectId) : undefined;
  const { dashboards: ownedDashboards, isLoading: ownedLoading } = useDashboards();
  const { dashboards: projectDashboards, isLoading: projectLoading } = useDashboards(projectId);
  const { projects } = useProjects(organizationId);
  const [tab, setTab] = useState<PickerTab>('dashboards');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { charts, isLoading: chartsLoading } = useCharts(expandedId);
  const [capturingId, setCapturingId] = useState<string | null>(null);
  const [catalogCharts, setCatalogCharts] = useState<CatalogChart[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [publishedItems, setPublishedItems] = useState<FeedItem[]>([]);
  const [publishedLoading, setPublishedLoading] = useState(false);

  const dashboards = useMemo(() => {
    const byId = new Map<string, Dashboard>();
    for (const d of [...projectDashboards, ...ownedDashboards]) {
      if (d?.id) byId.set(String(d.id), d);
    }
    return Array.from(byId.values());
  }, [ownedDashboards, projectDashboards]);
  const dashboardsLoading = ownedLoading || (Boolean(projectId) && projectLoading);

  const projectById = useMemo(() => new Map(projects.map((p) => [String(p.id), p])), [projects]);
  const excludedSet = useMemo(() => new Set(excludeIds.map(String)), [excludeIds]);

  useEffect(() => {
    if (!open) {
      setSearch('');
      setExpandedId(null);
      setTab('dashboards');
    }
  }, [open]);

  useEffect(() => {
    if (!open || tab !== 'charts' || dashboards.length === 0) {
      if (tab !== 'charts') setCatalogCharts([]);
      return;
    }
    let cancelled = false;
    setCatalogLoading(true);
    void Promise.all(
      dashboards.slice(0, 40).map(async (dashboard) => {
        const list = await listCharts(dashboard.id).catch(() => [] as Chart[]);
        const rows = Array.isArray(list) ? list : [];
        return rows.map((chart) => ({
          ...chart,
          dashboardTitle: dashboard.title,
          dashboard_id: chart.dashboard_id || dashboard.id,
        }));
      }),
    )
      .then((groups) => {
        if (!cancelled) setCatalogCharts(groups.flat());
      })
      .finally(() => {
        if (!cancelled) setCatalogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab, dashboards]);

  useEffect(() => {
    if (!open || tab !== 'published' || !user?.id) {
      return;
    }
    let cancelled = false;
    setPublishedLoading(true);
    const scopes: FeedScope[] = ['private'];
    if (organizationId) scopes.push('organization');
    if (projectId) scopes.push('project');
    void Promise.all(
      scopes.map((scope) =>
        socialFeedService
          .getFeed({
            scope,
            authorId: user.id,
            sort: 'recent',
            limit: 40,
            organizationId,
            projectId,
          })
          .catch(() => ({ items: [] as FeedItem[] })),
      ),
    )
      .then((pages) => {
        if (cancelled) return;
        const byId = new Map<string, FeedItem>();
        for (const page of pages) {
          for (const item of page.items || []) {
            if (!['dashboard', 'chart', 'insight'].includes(item.assetType)) continue;
            byId.set(item.id, item);
          }
        }
        setPublishedItems(
          Array.from(byId.values()).sort(
            (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
          ),
        );
      })
      .finally(() => {
        if (!cancelled) setPublishedLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab, user?.id, organizationId, projectId]);

  const query = search.trim().toLowerCase();

  const filteredDashboards = useMemo(
    () =>
      dashboards
        .filter((d) => !excludedSet.has(d.id))
        .filter((d) => !query || d.title.toLowerCase().includes(query)),
    [dashboards, excludedSet, query],
  );

  const filteredCharts = useMemo(
    () =>
      catalogCharts
        .filter((c) => !excludedSet.has(c.id))
        .filter((c) => {
          if (!query) return true;
          const title = (c.title || '').toLowerCase();
          return title.includes(query) || c.dashboardTitle.toLowerCase().includes(query);
        }),
    [catalogCharts, excludedSet, query],
  );

  const filteredPublished = useMemo(
    () =>
      publishedItems
        .filter((item) => !excludedSet.has(item.id) && !excludedSet.has(item.assetId))
        .filter((item) => {
          if (!query) return true;
          return (
            item.title.toLowerCase().includes(query) ||
            (item.description || '').toLowerCase().includes(query)
          );
        }),
    [publishedItems, excludedSet, query],
  );

  const finishPick = (attachment: PickedAttachment, captured: boolean) => {
    onPick(attachment);
    if (captured) {
      message.success(t('attach_success', { title: attachment.title }));
    } else {
      message.success(t('attach_success_live', { title: attachment.title }));
    }
    onClose();
  };

  const pickDashboard = async (dashboard: Dashboard) => {
    setCapturingId(dashboard.id);
    try {
      const snapshot_payload = await buildDashboardAttachmentSnapshot(dashboard.id, dashboard.title);
      finishPick(
        { asset_type: 'dashboard', asset_id: dashboard.id, title: dashboard.title, snapshot_payload },
        Boolean(snapshot_payload),
      );
    } catch {
      message.error(t('attach_failed'));
    } finally {
      setCapturingId(null);
    }
  };

  const pickChart = async (chart: { id: string; title?: string }, dashboard: { id: string; title: string }) => {
    setCapturingId(chart.id);
    try {
      const snapshot_payload = await buildChartAttachmentSnapshot(
        dashboard.id,
        chart.id,
        chart.title || dashboard.title,
      );
      finishPick(
        {
          asset_type: 'chart',
          asset_id: chart.id,
          title: chart.title || dashboard.title,
          snapshot_payload,
        },
        Boolean(snapshot_payload),
      );
    } catch {
      message.error(t('attach_failed'));
    } finally {
      setCapturingId(null);
    }
  };

  const pickPublished = async (item: FeedItem) => {
    if (item.assetType !== 'dashboard' && item.assetType !== 'chart' && item.assetType !== 'insight') {
      return;
    }
    setCapturingId(item.id);
    try {
      let snapshot_payload: Record<string, unknown> | null = item.asset.snapshotPayload ?? null;
      if (!snapshot_payload && item.assetType === 'dashboard') {
        snapshot_payload = await buildDashboardAttachmentSnapshot(item.assetId, item.title);
      }
      if (!snapshot_payload && item.assetType === 'chart' && item.asset.dashboardId) {
        snapshot_payload = await buildChartAttachmentSnapshot(item.asset.dashboardId, item.assetId, item.title);
      }
      finishPick(
        {
          asset_type: item.assetType,
          asset_id: item.assetId,
          title: item.title,
          snapshot_payload,
          publication_id: item.id,
        },
        Boolean(snapshot_payload),
      );
    } catch {
      message.error(t('attach_failed'));
    } finally {
      setCapturingId(null);
    }
  };

  const searchPlaceholder =
    tab === 'charts'
      ? t('attach_insight_search_charts')
      : tab === 'published'
        ? t('attach_insight_search_published')
        : t('attach_insight_search_dashboards');

  const addButton = (id: string, onClick: () => void) => (
    <Button size="sm" variant="link" disabled={capturingId !== null && capturingId !== id} onClick={onClick}>
      {capturingId === id ? <Spinner /> : null}
      {t('attach_insight_add')}
    </Button>
  );

  const dashboardList = dashboardsLoading ? (
    <div className="flex justify-center p-6"><Spinner /></div>
  ) : filteredDashboards.length === 0 ? (
    <Empty description={t('attach_empty_dashboards')} />
  ) : (
    <div>
      {filteredDashboards.map((dashboard) => {
        const project = dashboard.project_id ? projectById.get(String(dashboard.project_id)) : undefined;
        const isPrivate = Boolean(project?.is_private);
        const isExpanded = expandedId === dashboard.id;
        return (
          <div key={dashboard.id} className="border-b last:border-b-0">
            <div className="flex items-center gap-2 py-2">
              <LayoutDashboard className="size-[18px] shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{dashboard.title}</div>
                {isPrivate ? (
                  <Badge variant="outline" className="mt-1"><Lock />{t('attach_insight_private_hint', { owner: project?.owner_name || t('attach_insight_you') })}</Badge>
                ) : null}
              </div>
              <Button size="sm" variant="ghost" onClick={() => setExpandedId(isExpanded ? null : dashboard.id)}>
                {isExpanded ? <ChevronDown /> : <ChevronRight />}
                {t('attach_insight_show_charts')}
              </Button>
              {addButton(dashboard.id, () => void pickDashboard(dashboard))}
            </div>
            {isExpanded && (
              <div className="flex flex-col gap-1 pb-2 pl-9 pr-3">
                {chartsLoading ? (
                  <Spinner className="size-4" />
                ) : charts.filter((c) => !excludedSet.has(c.id)).length === 0 ? (
                  <span className="text-xs text-muted-foreground">{t('attach_insight_no_charts')}</span>
                ) : (
                  charts
                    .filter((c) => !excludedSet.has(c.id))
                    .map((chart) => (
                      <div key={chart.id} className="flex items-center justify-between gap-2 py-0.5">
                        <span className="flex min-w-0 items-center gap-1.5 truncate text-sm">
                          <LineChart className="size-3.5 shrink-0 text-primary" />
                          <span className="truncate">{chart.title || t('attachment_untitled_chart')}</span>
                        </span>
                        {addButton(chart.id, () => void pickChart(chart, dashboard))}
                      </div>
                    ))
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const chartsList = catalogLoading ? (
    <div className="flex justify-center p-6"><Spinner /></div>
  ) : filteredCharts.length === 0 ? (
    <Empty description={t('attach_empty_charts')} />
  ) : (
    <div>
      {filteredCharts.map((chart) => (
        <div key={chart.id} className="flex items-center gap-2 border-b py-2 last:border-b-0">
          <LineChart className="size-[18px] shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{chart.title || t('attachment_untitled_chart')}</div>
            <div className="truncate text-xs text-muted-foreground">{chart.dashboardTitle}</div>
          </div>
          {addButton(chart.id, () => void pickChart(chart, { id: chart.dashboard_id, title: chart.dashboardTitle }))}
        </div>
      ))}
    </div>
  );

  const publishedList = publishedLoading ? (
    <div className="flex justify-center p-6"><Spinner /></div>
  ) : filteredPublished.length === 0 ? (
    <Empty description={t('attach_empty_published')} />
  ) : (
    <div>
      {filteredPublished.map((item) => {
        const Icon = item.assetType === 'dashboard' ? LayoutDashboard : item.assetType === 'insight' ? Lightbulb : LineChart;
        const typeLabel = item.assetType === 'dashboard'
          ? t('attach_published_dashboard')
          : item.assetType === 'insight'
            ? t('attach_published_insight')
            : t('attach_published_chart');
        return (
          <div key={item.id} className="flex items-center gap-2 border-b py-2 last:border-b-0">
            <Icon className="size-[18px] shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{item.title}</div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <Badge variant="secondary">{typeLabel}</Badge>
                {item.description ? <span className="max-w-[240px] truncate text-xs text-muted-foreground" title={item.description}>{item.description}</span> : null}
              </div>
            </div>
            {addButton(item.id, () => void pickPublished(item))}
          </div>
        );
      })}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{t('attach_insight_title')}</DialogTitle>
        </DialogHeader>
        <div className="max-h-[64vh] overflow-y-auto">
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-7"
              placeholder={searchPlaceholder}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label={searchPlaceholder}
            />
          </div>
          <Tabs value={tab} onValueChange={(key) => setTab(key as PickerTab)}>
            <TabsList>
              <TabsTrigger value="dashboards">{t('attach_tab_dashboards')}</TabsTrigger>
              <TabsTrigger value="charts">{t('attach_tab_charts')}</TabsTrigger>
              <TabsTrigger value="published">{t('attach_tab_published')}</TabsTrigger>
              {onPickImages ? <TabsTrigger value="image">{t('attach_tab_image')}</TabsTrigger> : null}
            </TabsList>
            <TabsContent value="dashboards">{dashboardList}</TabsContent>
            <TabsContent value="charts">{chartsList}</TabsContent>
            <TabsContent value="published">{publishedList}</TabsContent>
            {onPickImages ? (
              <TabsContent value="image">
                <label
                  className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed p-8 text-center"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const files = Array.from(e.dataTransfer.files);
                    if (files.length) onPickImages(files);
                  }}
                >
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    className="sr-only"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      if (files.length) onPickImages(files);
                      e.target.value = '';
                    }}
                  />
                  <ImageIcon className="size-8 text-muted-foreground" />
                  <p className="m-0">{t('image_drop_title')}</p>
                  <p className="m-0 text-sm text-muted-foreground">{t('image_drop_hint')}</p>
                </label>
              </TabsContent>
            ) : null}
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default AttachmentPicker;
