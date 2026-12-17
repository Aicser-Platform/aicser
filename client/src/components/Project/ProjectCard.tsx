'use client';

import React from 'react';
import { ArrowLeftRight, CircleCheck, Database, Settings, User, Users } from 'lucide-react';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { Project } from '@/types/project';
import { UiText, useUiText } from '@/lib/i18n/uiText';

export interface ProjectCardStats {
  members: number | 'error';
  dataSources: number | 'error';
}

export interface ProjectCardProps {
  project: Project;
  isActive: boolean;
  layout: 'grid' | 'list';
  stats: ProjectCardStats;
  loadingStats?: boolean;
  onSelect: (project: Project) => void;
  onSettings?: (project: Project) => void;
  /** Opens settings on the invite row. */
  onInvite?: (project: Project) => void;
}

/** Small muted stat chip — icon + count, with loading/error sub-states. */
const StatChip: React.FC<{
  icon: React.ReactNode;
  value: number | 'error';
  loading?: boolean;
  onClick?: () => void;
  label?: string;
}> = ({ icon, value, loading, onClick, label }) => {
  const className = 'inline-flex items-center gap-2 rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground';
  const body = (
    <>
      <span className="shrink-0">{icon}</span>
      {loading ? (
        <Skeleton className="h-3 w-6" />
      ) : value === 'error' ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span>—</span>
          </TooltipTrigger>
          <TooltipContent><UiText s="Not available — you may not have access to this project's data" /></TooltipContent>
        </Tooltip>
      ) : (
        <span>{value}</span>
      )}
    </>
  );
  if (!onClick) return <span className={className}>{body}</span>;
  return (
    <button
      type="button"
      className={`${className} cursor-pointer hover:bg-accent`}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {body}
    </button>
  );
};

/**
 * Card for a single project — shown in a list or grid, used by the Settings
 * "Project" tab to let users browse and switch between all projects in the org.
 */
export const ProjectCard: React.FC<ProjectCardProps> = ({
  project,
  isActive,
  layout,
  stats,
  loadingStats = false,
  onSelect,
  onSettings,
  onInvite,
}) => {
  const uiText = useUiText();
  const isGrid = layout === 'grid';
  const ownerName = project.owner_name || 'Unknown';

  const statChips = (
    <div className={`flex items-center gap-2 ${isGrid ? '' : 'shrink-0'}`}>
      <StatChip
        icon={<Users className="size-3" />}
        value={stats.members}
        loading={loadingStats}
        label={uiText("Invite members")}
        onClick={onInvite ? () => onInvite(project) : undefined}
      />
      <StatChip icon={<Database className="size-3" />} value={stats.dataSources} loading={loadingStats} />
    </div>
  );

  const settingsAction = onSettings ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={uiText("Project settings")}
          onClick={(e) => {
            e.stopPropagation();
            onSettings(project);
          }}
        >
          <Settings />
        </Button>
      </TooltipTrigger>
      <TooltipContent><UiText s="Project settings" /></TooltipContent>
    </Tooltip>
  ) : null;

  // A dedicated action, not a whole-card click target: browsing/reading cards in this
  // list (member counts, description) must never itself change the user's active
  // project. The active card swaps this for a same-sized disabled indicator
  // (not null) — dropping the button outright left the action row a
  // different width on the active card than every sibling card, which read
  // as a layout clash across the grid/list rather than a clean "already
  // selected" state.
  const switchAction = !isActive ? (
    <Button
      variant="outline"
      size="sm"
      onClick={(e) => {
        e.stopPropagation();
        onSelect(project);
      }}
    >
      <ArrowLeftRight />
      <UiText s="Switch project" />
    </Button>
  ) : (
    <Button variant="outline" size="sm" disabled>
      <CircleCheck />
      <UiText s="Current project" />
    </Button>
  );

  const nameAndDescription = (
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-2">
        <span className="truncate font-semibold">{project.name}</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge variant="outline" className="max-w-[180px] truncate">
              <User className="size-3" />
              <UiText s="Owner:" /> {ownerName}
            </Badge>
          </TooltipTrigger>
          <TooltipContent><UiText s="Owner:" /> {ownerName}</TooltipContent>
        </Tooltip>
        {isActive && (
          <Badge><UiText s="Active" /></Badge>
        )}
      </div>
      {project.description ? (
        <p className="mb-0 mt-1 line-clamp-2 text-sm text-muted-foreground">
          {project.description}
        </p>
      ) : (
        <p className="mb-0 mt-1 text-sm text-muted-foreground"><UiText s="No description" /></p>
      )}
    </div>
  );

  return (
    <AicserUi>
      <Card className={isActive ? 'border-l-4 border-primary bg-primary/10 ring-2 ring-primary' : undefined}>
        <CardContent>
          {isGrid ? (
            <div className="flex flex-col gap-3">
              {nameAndDescription}
              {/* flex-wrap, not a fixed row: a 3-column grid leaves each card too
                  narrow to fit both stat chips and the full-width "Switch
                  project"/"Current project" button on one line without either
                  overflowing the card's own padding or the row shrinking them
                  illegibly - wrapping the actions onto their own line keeps
                  everything inside the card at any grid width. */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                {statChips}
                <div className="flex shrink-0 items-center gap-2">
                  {settingsAction}
                  {switchAction}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-row flex-wrap items-center justify-between gap-4">
              {nameAndDescription}
              {statChips}
              <div className="flex shrink-0 items-center gap-2">
                {settingsAction}
                {switchAction}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </AicserUi>
  );
};

export default ProjectCard;
