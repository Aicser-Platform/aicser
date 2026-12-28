'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';

import React, { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { SurfaceAgentPanel } from '@/components/agent-panel/SurfaceAgentPanel';
import { getChatHref, isEnterpriseEdition } from '@/utils/appPaths';
import { useDashboardStore } from '../../../stores/useDashboardStore';
import { buildDashboardStudioSurfaceContext } from '@/agent/dashboardSurfaceContext';
import { SurfaceCopilotPanel } from '@/ee';
import type { PendingSurfaceQuestion } from '@/agent/inlineAsk';
import { useUiText } from '@/lib/i18n/uiText';

interface AiChatSectionProps {
  activeDashboardId?: string | null;
  activeDashboardName?: string;
  /** A question asked with ⌘J on a widget, sent as soon as the panel is ready. */
  pendingQuestion?: PendingSurfaceQuestion | null;
}

export function AiChatSection({ activeDashboardId, activeDashboardName, pendingQuestion }: AiChatSectionProps) {
  const uiText = useUiText();
  const t = useTranslations('dashboards');
  const [mode, setMode] = useState<'agent' | 'quick'>('agent');
  const layout = useDashboardStore((s) => s.layout);
  const widgets = useDashboardStore((s) => s.widgets);
  const runtimeFilters = useDashboardStore((s) => s.runtimeFilters);
  const loadDashboardById = useDashboardStore((s) => s.loadDashboardById);
  const primaryDataSourceId = widgets.find((w) => w.dataSourceId)?.dataSourceId as string | undefined;

  const chatStudioUrl = activeDashboardId
    ? getChatHref({ mode: 'dashboard', dashboard_id: activeDashboardId })
    : getChatHref({ mode: 'dashboard' });

  const surfaceContext = activeDashboardId
    ? buildDashboardStudioSurfaceContext({
        dashboardId: activeDashboardId,
        title: activeDashboardName,
        intent: 'ask',
        filters: runtimeFilters as unknown[],
        dataSourceId: primaryDataSourceId,
        widgets,
        layout,
      })
    : null;

  const eeEnabled = isEnterpriseEdition() && Boolean(activeDashboardId && surfaceContext);

  if (eeEnabled && activeDashboardId && surfaceContext) {
    return (
      <div
        className="dashboard-ai-sidebar flex h-full flex-col"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <AicserUi>
          <div className="flex items-center justify-between border-b px-2.5 py-1.5">
            <Segmented
              size="sm"
              label={uiText("Dashboard AI mode")}
              value={mode}
              onChange={(v) => setMode(v)}
              options={[
                { label: 'Agent', value: 'agent' },
                { label: 'Quick Ask', value: 'quick' },
              ]}
            />
          </div>
        </AicserUi>
        <div className="min-h-0 flex-1">
          {mode === 'agent' ? (
            <SurfaceAgentPanel
              surface={{ kind: 'dashboard', id: activeDashboardId, title: activeDashboardName }}
              getContext={() => {
                // What the person is looking at: the selected chart (its type and fields) and the filters applied.
                const state = useDashboardStore.getState();
                const selectedWidget = widgets.find((w) => w.id === state.selectedWidgetId);
                const q = selectedWidget?.chartQuery;
                const fields = [q?.x, ...(q?.yMetrics ?? []).map((m) => `${m.aggregation}(${m.field})`), q?.groupField]
                  .filter(Boolean)
                  .join(', ');
                const filters = (runtimeFilters as Array<{ field?: string; operator?: string; value?: unknown }>)
                  .filter((f) => f?.field)
                  .map((f) => `${f.field} ${f.operator ?? '='} ${JSON.stringify(f.value)}`)
                  .join('; ');
                return {
                  ...(selectedWidget
                    ? { where: `the ${selectedWidget.chartType} "${selectedWidget.title || selectedWidget.id}" (id ${selectedWidget.id})` }
                    : {}),
                  ...(fields || filters
                    ? { selection: [fields && `Chart fields: ${fields}`, filters && `Filters applied: ${filters}`].filter(Boolean).join('\n') }
                    : {}),
                };
              }}
              pendingQuestion={pendingQuestion}
              placeholder={t('ai_assistant_prompt_placeholder_short')}
              onChanged={async () => {
                await loadDashboardById(String(activeDashboardId));
              }}
            />
          ) : (
            <SurfaceCopilotPanel
              surfaceContext={surfaceContext}
              dataSourceId={primaryDataSourceId}
              fillHeight
              placeholder={t('ai_assistant_prompt_placeholder_short')}
              pendingQuestion={pendingQuestion}
              onRunComplete={(result) => {
                // The assistant edited (or undid) this board on the server: show its version here.
                const changed = result.dashboard_created as { dashboard_id?: string } | undefined;
                if (changed?.dashboard_id && String(changed.dashboard_id) === String(activeDashboardId)) {
                  void loadDashboardById(String(activeDashboardId));
                }
              }}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <AicserUi>
      <div className="dashboard-ai-sidebar dashboard-ai-sidebar--ce p-3">
        <p className="text-xs text-text-secondary m-0 mb-2">{t('ai_assistant_desc')}</p>
        <Link href={chatStudioUrl} className="block">
          <Button className="w-full">
            <AicserAvatar size={16} />
            {t('ai_assistant_open_chat')}
          </Button>
        </Link>
      </div>
    </AicserUi>
  );
}

export default AiChatSection;
