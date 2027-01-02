'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { notify } from '@/lib/ui/notify';
import PublishToFeedModal from '@/components/Feed/PublishToFeedModal';
import { useTranslations } from 'next-intl';
import { useProjectStore } from '@/stores/useProjectStore';
import { notebookService, type NotebookCell } from '@/services/notebookService';
import { chartModelFor, publishSource } from './notebookPublish';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { plainError } from '@/lib/ui/plainError';

export type PublishTarget = 'library' | 'dashboard';

/**
 * Save a notebook chart or pivot to the chart library, or add it to a dashboard, with its data
 * bound: a SQL result as a saved query (live), a Python result as a dataset (snapshot).
 */
export function PublishDialog({
  open, target, cell, cells, notebookId, frameFor, onClose,
}: {
  open: boolean;
  target: PublishTarget;
  cell: NotebookCell | null;
  cells: NotebookCell[];
  notebookId: string;
  /** Full data of a Python result, for saving it as a dataset. */
  frameFor: (name: string) => Promise<{ columns: string[]; rows: unknown[][] } | null>;
  onClose: () => void;
}) {
  const t = useTranslations('notebooks');
  const message = notify;
  const router = useRouter();
  const projectId = useProjectStore((s) => s.currentProjectId);
  const [title, setTitle] = useState('');
  const [dashboards, setDashboards] = useState<Array<{ value: string; label: string }>>([]);
  const [dashboardId, setDashboardId] = useState<string | undefined>();
  const [alsoShare, setAlsoShare] = useState(false);
  const [shareChartId, setShareChartId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const source = useMemo(() => (cell ? publishSource(cell, cells) : null), [cell, cells]);
  const model = useMemo(() => (cell ? chartModelFor(cell) : null), [cell]);
  const canPublish = Boolean(source && source.kind !== 'missing' && title.trim());

  useEffect(() => {
    if (!open || !cell) return;
    const spec = cell.chart || {};
    setTitle(cell.type === 'pivot'
      ? t('publish_default_pivot', { from: spec.from ?? '' })
      : [spec.y?.join(', ') || t('agg_count'), spec.x ? t('publish_by', { x: spec.x }) : ''].filter(Boolean).join(' '));
    if (target !== 'dashboard') return;
    void import('@/app/(dashboard)/dashboards/services/chartService').then(async ({ chartService }) => {
      try {
        const list = await chartService.listDashboards(projectId, { limit: 100 });
        setDashboards(list.map((d: { id: string; name?: string; title?: string }) => ({ value: String(d.id), label: d.name || d.title || t('untitled') })));
      } catch {
        setDashboards([]);
      }
    });
  }, [open, cell, target, projectId, t]);

  const publish = async () => {
    if (!cell || !source || !model || source.kind === 'missing') return;
    if (target === 'dashboard' && !dashboardId) {
      message.warning(t('publish_pick_dashboard'));
      return;
    }
    setBusy(true);
    try {
      const { createSavedQuery } = await import('@/services/savedQueryBindService');
      let sql: string;
      let dataSourceId: string;
      if (source.kind === 'sql') {
        sql = source.sql;
        dataSourceId = source.dataSourceId;
      } else {
        const frame = await frameFor(source.name);
        if (!frame) throw new Error(t('chart_not_run', { name: source.name }));
        const saved = await notebookService.saveDataset(`${title} (data)`, frame.columns, frame.rows, projectId ? String(projectId) : null);
        dataSourceId = String(saved.data_source?.id ?? '');
        if (!dataSourceId) throw new Error(t('dataset_failed'));
        const { getDataSourceSchema } = await import('@/api/dataSources');
        const schema = (await getDataSourceSchema(dataSourceId)).schema;
        const table = schema?.tables?.[0]?.name ?? `${title} (data)`;
        sql = `SELECT * FROM "${table.replace(/"/g, '""')}"`;
      }
      const savedQueryId = await createSavedQuery({
        name: title, sql, projectId,
        metadata: { source: 'notebook', notebook_id: notebookId, data_source_id: dataSourceId, dataSourceId },
      });
      if (!savedQueryId) throw new Error(t('publish_failed'));
      const chartQuery = { ...model.chartQuery, saved_query_id: savedQueryId };

      if (target === 'library') {
        const { chartBuilderService } = await import('@/app/(dashboard)/chart-designer/services/chartBuilderService');
        const created = await chartBuilderService.createChart(
          { title, chartType: model.chartType, dataSourceId, chartQuery, chartOptions: model.chartOptions },
          projectId,
        );
        message.success(
          <span>
            {t('publish_saved')}{' '}
            <a href="/chart-designer">{t('publish_open_library')}</a>
          </span>,
        );
        const createdId = (created as { id?: string | number } | null)?.id;
        if (alsoShare && createdId != null) {
          setShareChartId(String(createdId));
        } else {
          onClose();
        }
      } else {
        const { stageSavedQueryBind, buildBindNavigateUrl } = await import('@/app/(dashboard)/dashboards/utils/queryBindBridge');
        const payload = {
          savedQueryId, name: title, sql, dataSourceId, chartQuery, chartType: model.chartType,
          target: 'dashboard' as const, dashboardId, dataMode: 'live' as const,
        };
        stageSavedQueryBind(payload);
        onClose();
        router.push(buildBindNavigateUrl(payload));
      }
    } catch (err) {
      message.error(plainError(err, t('publish_failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open={open && !shareChartId} onOpenChange={(next) => { if (!next) onClose(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{target === 'library' ? t('save_to_library') : t('add_to_dashboard')}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <label className="nb-field w-full">
              <span className="nb-field__label">{t('publish_title')}</span>
              <Input value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} />
            </label>
            {target === 'dashboard' ? (
              <label className="nb-field w-full">
                <span className="nb-field__label">{t('publish_dashboard')}</span>
                <Combobox
                  className="w-full"
                  value={dashboardId}
                  options={dashboards}
                  placeholder={t('publish_pick_dashboard')}
                  emptyText={t('publish_no_dashboards')}
                  aria-label={t('publish_dashboard')}
                  onChange={setDashboardId}
                />
              </label>
            ) : null}
            {source?.kind === 'sql' ? (
              <p className="m-0 text-sm text-muted-foreground">{t('publish_live', { name: source.name })}</p>
            ) : source?.kind === 'python' ? (
              <Alert variant="info" title={t('publish_snapshot', { name: source.name })} />
            ) : (
              <Alert variant="warning" title={t('publish_missing')} />
            )}
            {model?.dropped.length ? <Alert variant="warning" title={t('publish_dropped')} /> : null}
            {target === 'library' ? (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={alsoShare} onCheckedChange={(v) => setAlsoShare(v === true)} />
                {t('publish_also_share')}
              </label>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>{t('cancel')}</Button>
            <Button disabled={!canPublish || busy} onClick={() => void publish()}>
              {busy ? <Spinner /> : null}
              {target === 'library' ? t('save') : t('add')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {shareChartId ? (
        <PublishToFeedModal
          open
          assetType="chart"
          assetId={shareChartId}
          defaultTitle={title}
          projectId={projectId ? String(projectId) : undefined}
          onCancel={() => { setShareChartId(null); onClose(); }}
          onSuccess={() => { setShareChartId(null); onClose(); }}
        />
      ) : null}
    </>
  );
}
