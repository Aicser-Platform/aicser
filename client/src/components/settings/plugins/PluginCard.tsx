'use client';

import React from 'react';
import { Badge, Switch, Tag, Tooltip } from 'antd';
import {
  ApiOutlined,
  BarChartOutlined,
  DatabaseOutlined,
  LockOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useTranslations } from 'next-intl';
import type { PluginContributionItem, PluginStateItem } from '@/services/pluginService';

interface PluginCardProps {
  plugin: PluginStateItem;
  loading?: boolean;
  onToggle: (plugin: PluginStateItem, nextEnabled: boolean) => void;
}

function renderContributionTag(
  contrib: PluginContributionItem,
  idx: number,
  t: ReturnType<typeof useTranslations<'plugins'>>,
) {
  if (contrib.kind === 'visual') {
    return (
      <Tag key={`v-${idx}`} color="blue" icon={<BarChartOutlined />}>
        {t('contrib_visual', { name: contrib.label || contrib.chart_type || '' })}
      </Tag>
    );
  }
  if (contrib.kind === 'connector') {
    return (
      <Tag key={`c-${idx}`} color="purple" icon={<DatabaseOutlined />}>
        {t('contrib_connector', { name: contrib.label || contrib.db_type || '' })}
      </Tag>
    );
  }
  if (contrib.kind === 'ai_skill') {
    return (
      <Tag key={`s-${idx}`} color="green" icon={<ThunderboltOutlined />}>
        {t('contrib_ai_skill', { name: contrib.skill_name || '' })}
      </Tag>
    );
  }
  if (contrib.kind === 'mcp_server') {
    return (
      <Tag key={`m-${idx}`} color="cyan" icon={<ApiOutlined />}>
        {t('contrib_mcp', { name: contrib.server_name || '' })}
      </Tag>
    );
  }
  return null;
}

export const PluginCard: React.FC<PluginCardProps> = ({
  plugin,
  loading = false,
  onToggle,
}) => {
  const t = useTranslations('plugins');
  const toggleAriaLabel = t('toggle_aria_label', { name: plugin.name });

  return (
    <div
      data-testid={`plugin-card-${plugin.id}`}
      className="flex flex-col justify-between gap-4 rounded-lg border border-[var(--ant-color-border)] bg-[var(--ant-color-bg-container)] p-4 transition-shadow hover:shadow-sm sm:flex-row sm:items-center"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-[var(--ant-color-text)]">
            {plugin.name}
          </span>
          <Tag className="m-0 text-[11px]">v{plugin.version}</Tag>
          {plugin.active ? (
            <Badge
              status="success"
              text={<span className="text-xs text-[var(--ant-color-success)]">{t('status_active')}</span>}
            />
          ) : !plugin.entitled ? (
            <Tag color="gold" icon={<LockOutlined />} className="m-0 text-xs">
              {t('status_upgrade_required')}
            </Tag>
          ) : (
            <Badge
              status="default"
              text={<span className="text-xs text-[var(--ant-color-text-tertiary)]">{t('status_disabled')}</span>}
            />
          )}
          {plugin.author && (
            <span className="text-xs text-[var(--ant-color-text-quaternary)]">
              {t('by_author', { author: plugin.author })}
            </span>
          )}
        </div>

        {plugin.description && (
          <p className="mt-1 mb-2.5 text-xs leading-relaxed text-[var(--ant-color-text-secondary)]">
            {plugin.description}
          </p>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {plugin.contributions.map((c, idx) => renderContributionTag(c, idx, t))}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-3 self-end sm:self-center">
        {!plugin.entitled ? (
          <Tooltip
            title={t('requires_feature', { feature: plugin.requires_feature || 'enterprise' })}
          >
            <span>
              <Switch
                aria-label={toggleAriaLabel}
                data-testid={`plugin-toggle-${plugin.id}`}
                checked={false}
                disabled
              />
            </span>
          </Tooltip>
        ) : (
          <Switch
            aria-label={toggleAriaLabel}
            data-testid={`plugin-toggle-${plugin.id}`}
            checked={plugin.enabled}
            loading={loading}
            onChange={(checked) => onToggle(plugin, checked)}
          />
        )}
      </div>
    </div>
  );
};

