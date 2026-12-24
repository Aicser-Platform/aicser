'use client';

import React, { useMemo, useState } from 'react';
import { Blocks, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { message } from '@/lib/ui/toast';
import { useAdminPlugins, useTogglePlugin } from '@/plugins/usePlugins';
import type { PluginStateItem } from '@/services/pluginService';
import { PluginCard } from './PluginCard';
import { PluginConfirmModal } from './PluginConfirmModal';

export interface PluginsSettingsTabProps {
  onSetAction?: (node: React.ReactNode) => void;
}

export const PluginsSettingsTab: React.FC<PluginsSettingsTabProps> = () => {
  const t = useTranslations('plugins');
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
      void message.success(
        enabled
          ? t('enabled_toast', { name: plugin.name })
          : t('disabled_toast', { name: plugin.name }),
      );
    } catch (err) {
      void message.error(
        err instanceof Error ? err.message : t('update_failed', { name: plugin.name }),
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
          <Spinner label={t('loading_plugins')} />
          {t('loading_plugins')}
        </div>
      </AicserUi>
    );
  }

  if (error) {
    return (
      <AicserUi>
        <Alert variant="destructive" title={t('load_error_title')}>
          {error instanceof Error ? error.message : t('load_error_unexpected')}
        </Alert>
      </AicserUi>
    );
  }

  return (
    <AicserUi>
    <div className="flex flex-col gap-4" data-testid="plugins-settings-tab">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            className="pl-8"
            placeholder={t('search_placeholder')}
            aria-label={t('search_placeholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-testid="plugins-search-input"
          />
        </div>
        <Segmented
          label="Kind of plug-in"
          value={kindFilter}
          onChange={setKindFilter}
          options={[
            { label: t('filter_all'), value: 'all' },
            { label: t('filter_visuals'), value: 'visual' },
            { label: t('filter_connectors'), value: 'connector' },
            { label: t('filter_ai_mcp'), value: 'mcp_server' },
          ]}
        />
      </div>

      {filteredPlugins.length === 0 ? (
        <Empty icon={<Blocks />} description={t('empty_plugins')} />
      ) : (
        <div className="flex flex-col gap-3">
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

