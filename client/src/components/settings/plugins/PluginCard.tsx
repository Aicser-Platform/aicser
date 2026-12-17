'use client';

import React from 'react';
import { ChartColumn, Database, Lock, Plug, Zap } from 'lucide-react';
import { Badge } from '@/components/aicser-ui/badge';
import { StatusBadge } from '@/components/aicser-ui/page';
import { Switch } from '@/components/aicser-ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { PluginContributionItem, PluginStateItem } from '@/services/pluginService';

interface PluginCardProps {
  plugin: PluginStateItem;
  loading?: boolean;
  onToggle: (plugin: PluginStateItem, nextEnabled: boolean) => void;
}

function renderContributionTag(contrib: PluginContributionItem, idx: number) {
  if (contrib.kind === 'visual') {
    return (
      <Badge key={`v-${idx}`} className="bg-blue-500/15 text-blue-700 dark:text-blue-300">
        <ChartColumn aria-hidden />
        Visual: {contrib.label || contrib.chart_type}
      </Badge>
    );
  }
  if (contrib.kind === 'connector') {
    return (
      <Badge key={`c-${idx}`} className="bg-purple-500/15 text-purple-700 dark:text-purple-300">
        <Database aria-hidden />
        Connector: {contrib.label || contrib.db_type}
      </Badge>
    );
  }
  if (contrib.kind === 'ai_skill') {
    return (
      <Badge key={`s-${idx}`} className="bg-green-500/15 text-green-700 dark:text-green-300">
        <Zap aria-hidden />
        AI Skill: {contrib.skill_name}
      </Badge>
    );
  }
  if (contrib.kind === 'mcp_server') {
    return (
      <Badge key={`m-${idx}`} className="bg-cyan-500/15 text-cyan-700 dark:text-cyan-300">
        <Plug aria-hidden />
        MCP: {contrib.server_name}
      </Badge>
    );
  }
  return null;
}

export const PluginCard: React.FC<PluginCardProps> = ({
  plugin,
  loading = false,
  onToggle,
}) => {
  return (
    <div
      data-testid={`plugin-card-${plugin.id}`}
      className="flex flex-col justify-between gap-4 rounded-lg border bg-card p-4 transition-shadow hover:shadow-sm sm:flex-row sm:items-center"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-foreground">
            {plugin.name}
          </span>
          <Badge variant="secondary">v{plugin.version}</Badge>
          {plugin.active ? (
            <StatusBadge tone="good" label="Active" />
          ) : !plugin.entitled ? (
            <Badge variant="warning">
              <Lock aria-hidden />
              Upgrade Required
            </Badge>
          ) : (
            <StatusBadge tone="neutral" label="Disabled" />
          )}
          {plugin.author && (
            <span className="text-xs text-muted-foreground">
              by {plugin.author}
            </span>
          )}
        </div>

        {plugin.description && (
          <p className="mt-1 mb-2.5 text-xs leading-relaxed text-muted-foreground">
            {plugin.description}
          </p>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {plugin.contributions.map((c, idx) => renderContributionTag(c, idx))}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-3 self-end sm:self-center">
        {!plugin.entitled ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <Switch
                  data-testid={`plugin-toggle-${plugin.id}`}
                  aria-label={plugin.name}
                  checked={false}
                  disabled
                />
              </span>
            </TooltipTrigger>
            <TooltipContent>
              Requires plan feature: {plugin.requires_feature || 'enterprise'}. Upgrade your plan to activate.
            </TooltipContent>
          </Tooltip>
        ) : (
          <Switch
            data-testid={`plugin-toggle-${plugin.id}`}
            aria-label={plugin.name}
            checked={plugin.enabled}
            disabled={loading}
            onCheckedChange={(checked) => onToggle(plugin, checked)}
          />
        )}
      </div>
    </div>
  );
};

