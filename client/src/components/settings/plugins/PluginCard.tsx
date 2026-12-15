'use client';

import React from 'react';
import { BarChart3, Database, Lock, Plug, Zap } from 'lucide-react';
import { Badge } from '@/components/aicser-ui/badge';
import { Switch } from '@/components/aicser-ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { PluginContributionItem, PluginStateItem } from '@/services/pluginService';
import { UiText } from '@/lib/i18n/uiText';

interface PluginCardProps {
  plugin: PluginStateItem;
  loading?: boolean;
  onToggle: (plugin: PluginStateItem, nextEnabled: boolean) => void;
}

function renderContributionTag(contrib: PluginContributionItem, idx: number) {
  if (contrib.kind === 'visual') {
    return (
      <Badge key={`v-${idx}`} variant="secondary" className="gap-1">
        <BarChart3 /> <UiText s="Visual:" /> {contrib.label || contrib.chart_type}
      </Badge>
    );
  }
  if (contrib.kind === 'connector') {
    return (
      <Badge key={`c-${idx}`} variant="secondary" className="gap-1">
        <Database /> <UiText s="Connector:" /> {contrib.label || contrib.db_type}
      </Badge>
    );
  }
  if (contrib.kind === 'ai_skill') {
    return (
      <Badge key={`s-${idx}`} variant="secondary" className="gap-1">
        <Zap /> <UiText s="AI Skill:" /> {contrib.skill_name}
      </Badge>
    );
  }
  if (contrib.kind === 'mcp_server') {
    return (
      <Badge key={`m-${idx}`} variant="secondary" className="gap-1">
        <Plug /> MCP: {contrib.server_name}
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
      className="flex flex-col justify-between gap-4 rounded-lg border border-border bg-card p-4 transition-shadow hover:shadow-sm sm:flex-row sm:items-center"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-foreground">
            {plugin.name}
          </span>
          <Badge variant="outline" className="text-[11px]">
            v{plugin.version}
          </Badge>
          {plugin.active ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-green-700 dark:text-green-400">
              <span className="size-1.5 rounded-full bg-green-600 dark:bg-green-400" aria-hidden />
              <UiText s="Active" />
            </span>
          ) : !plugin.entitled ? (
            <Badge variant="warning" className="gap-1">
              <Lock /> <UiText s="Upgrade Required" />
            </Badge>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-1.5 rounded-full bg-muted-foreground/50" aria-hidden />
              <UiText s="Disabled" />
            </span>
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
              <span className="inline-flex">
                <Switch
                  data-testid={`plugin-toggle-${plugin.id}`}
                  checked={false}
                  disabled
                  aria-label={`Enable ${plugin.name}`}
                />
              </span>
            </TooltipTrigger>
            <TooltipContent>
              <UiText s="Requires plan feature:" /> {plugin.requires_feature || 'enterprise'}. Upgrade your plan to activate.
            </TooltipContent>
          </Tooltip>
        ) : (
          <Switch
            data-testid={`plugin-toggle-${plugin.id}`}
            aria-label={plugin.name}
            checked={plugin.enabled}
            disabled={loading}
            onCheckedChange={(checked) => onToggle(plugin, checked)}
            aria-label={`Toggle ${plugin.name}`}
          />
        )}
      </div>
    </div>
  );
};
