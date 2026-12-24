'use client';

/**
 * Pick what an embed token shows by name — dashboards and saved charts, searchable — instead of
 * pasting an ID. Stores the ID; shows the name. An ID that isn't in the lists (another project,
 * or pasted) is still accepted and shown as is.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Combobox, type ComboboxOption } from '@/components/aicser-ui/combobox';
import { Spinner } from '@/components/aicser-ui/spinner';
import { useProjectStore } from '@/stores/useProjectStore';
import { useUiText } from '@/lib/i18n/uiText';

export type EmbedResource = { id: string; name: string; kind: 'dashboard' | 'chart'; detail?: string };

/** Dashboards and charts of the current project, loaded once; charts also searched on the server. */
export function useEmbedResources(query = '') {
  const projectId = useProjectStore((s) => s.currentProjectId);
  const [dashboards, setDashboards] = useState<EmbedResource[]>([]);
  const [charts, setCharts] = useState<EmbedResource[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void import('@/app/(dashboard)/dashboards/services/chartService')
      .then(({ chartService }) => chartService.listDashboards(projectId, { limit: 200 }))
      .then((list: Array<{ id: string; name?: string; title?: string }>) => {
        if (!cancelled) setDashboards(list.map((d) => ({ id: String(d.id), name: d.name || d.title || String(d.id), kind: 'dashboard' })));
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    const handle = window.setTimeout(() => {
      setLoading(true);
      void import('@/app/(dashboard)/chart-designer/services/chartLibraryService')
        .then(({ chartLibraryService }) => chartLibraryService.list({ projectId, q: query || undefined, limit: 50 }))
        .then((res) => {
          if (!cancelled) setCharts(res.charts.map((c) => ({
            id: String(c.id), name: c.title || String(c.id), kind: 'chart', detail: c.chartType,
          })));
        })
        .catch(() => undefined)
        .finally(() => { if (!cancelled) setLoading(false); });
    }, query ? 250 : 0);
    return () => { cancelled = true; window.clearTimeout(handle); };
  }, [projectId, query]);

  return { dashboards, charts, loading };
}

export function EmbedResourcePicker({ value, onChange, scopes }: {
  value?: string;
  onChange?: (v: string | undefined) => void;
  /** Which kinds to offer (the token's scopes). */
  scopes: string[];
}) {
  const uiText = useUiText();
  const t = useTranslations('settings');
  const { dashboards, charts, loading } = useEmbedResources();

  const options = useMemo(() => {
    const list: ComboboxOption[] = [];
    if (scopes.includes('dashboard')) {
      for (const resource of dashboards) {
        list.push({
          value: resource.id,
          label: resource.name,
          description: resource.detail ?? resource.id.slice(0, 8),
          group: t('embed_resource_dashboards'),
          keywords: resource.id,
        });
      }
    }
    if (scopes.includes('chart')) {
      for (const resource of charts) {
        list.push({
          value: resource.id,
          label: resource.name,
          description: resource.detail ?? resource.id.slice(0, 8),
          group: t('embed_resource_charts'),
          keywords: resource.id,
        });
      }
    }
    const known = new Set([...dashboards, ...charts].map((resource) => resource.id));
    if (value && !known.has(value)) {
      list.push({ value, label: value, group: t('embed_resource_other'), keywords: value });
    }
    return list;
  }, [dashboards, charts, scopes, value, t]);

  return (
    <AicserUi>
      <div className="flex w-full items-center gap-2">
        <Combobox
          className="min-w-0 flex-1"
          value={value ?? null}
          onChange={(next) => onChange?.(next)}
          options={options}
          placeholder={t('embed_resource_search')}
          searchPlaceholder={t('embed_resource_search')}
          emptyText={loading ? '…' : t('embed_resource_none')}
        />
        {value ? (
          <Button type="button" variant="ghost" size="icon" aria-label={uiText("Clear")} onClick={() => onChange?.(undefined)}>
            <X />
          </Button>
        ) : null}
        {loading ? <Spinner /> : null}
      </div>
    </AicserUi>
  );
}
