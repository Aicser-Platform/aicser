'use client';

import React, { useMemo, useState } from 'react';
import { PackagePlus, Search } from 'lucide-react';
import { Alert } from '@/components/aicser-ui/alert';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { useAdminPlugins, useTogglePlugin } from '@/plugins/usePlugins';
import type { PluginStateItem } from '@/services/pluginService';
import { PluginCard } from './PluginCard';
import { PluginConfirmModal } from './PluginConfirmModal';
import { UiText, useUiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';

export interface PluginsSettingsTabProps {
  onSetAction?: (node: React.ReactNode) => void;
}

export const PluginsSettingsTab: React.FC<PluginsSettingsTabProps> = () => {
  const uiText = useUiText();
  const { data: plugins = [], isLoading, error } = useAdminPlugins(true);
  const toggleMutation = useTogglePlugin();

  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [pendingDisable, setPendingDisable] = useState<PluginStateItem | null>(null);
  const [mutatingId, setMutatingId] = useState<string | null>(null);

  const filteredPlugins = useMemo(() => {
    return plugins.filter((p) => {
      if (kindFilter !== 'all') {
        const hasKind = p.contributions.some((c) => c.kind === kindFilter);
        if (!hasKind) return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const inName = p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
        const inDesc = (p.description || '').toLowerCase().includes(q);
        if (!inName && !inDesc) return false;
      }
      return true;
    });
  }, [plugins, kindFilter, search]);

  const executeToggle = async (plugin: PluginStateItem, enabled: boolean) => {
    setMutatingId(plugin.id);
    try {
      await toggleMutation.mutateAsync({ id: plugin.id, enabled });
      notify.success(
        enabled
          ? `${plugin.name} plug-in enabled.`
          : `${plugin.name} plug-in disabled (saved charts and data sources remain intact).`,
      );
    } catch (err) {
      notify.error(
        err instanceof Error ? err.message : `Failed to update ${plugin.name} plug-in`,
      );
    } finally {
      setMutatingId(null);
      setPendingDisable(null);
    }
  };

  const handleToggleRequest = (plugin: PluginStateItem, nextEnabled: boolean) => {
    if (!nextEnabled) {
      setPendingDisable(plugin);
      return;
    }
    void executeToggle(plugin, true);
  };

  if (isLoading) {
    return (
      <AicserUi>
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground" data-testid="plugins-loading">
          <Spinner label={uiText("Loading installed plug-ins...")} />
          <span><UiText s="Loading installed plug-ins..." /></span>
        </div>
      </AicserUi>
    );
  }

  if (error) {
    return (
      <AicserUi>
        <Alert variant="destructive" title={uiText("Could not load plug-ins")}>
          {plainError(error, 'Unexpected error')}
        </Alert>
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <div className="space-y-4" data-testid="plugins-settings-tab">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="relative max-w-xs flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder={uiText("Search installed plug-ins...")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8"
              data-testid="plugins-search-input"
            />
          </div>
          <Segmented
            label={uiText("Filter plug-ins by contribution kind")}
            value={kindFilter}
            onChange={(val) => setKindFilter(String(val))}
            options={[
              { label: 'All', value: 'all' },
              { label: 'Visuals', value: 'visual' },
              { label: 'Connectors', value: 'connector' },
              { label: 'AI & MCP', value: 'mcp_server' },
            ]}
          />
        </div>

        {filteredPlugins.length === 0 ? (
          <Empty
            icon={<PackagePlus />}
            description={uiText("No matching plug-ins found")}
          />
        ) : (
          <div className="space-y-3">
            {filteredPlugins.map((plugin) => (
              <PluginCard
                key={plugin.id}
                plugin={plugin}
                loading={mutatingId === plugin.id}
                onToggle={handleToggleRequest}
              />
            ))}
          </div>
        )}

        <PluginConfirmModal
          plugin={pendingDisable}
          open={Boolean(pendingDisable)}
          loading={Boolean(pendingDisable && mutatingId === pendingDisable.id)}
          onConfirm={() => {
            if (pendingDisable) {
              void executeToggle(pendingDisable, false);
            }
          }}
          onCancel={() => setPendingDisable(null)}
        />
      </div>
    </AicserUi>
  );
};

export default PluginsSettingsTab;
