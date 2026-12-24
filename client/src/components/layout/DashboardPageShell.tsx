'use client';

import React from 'react';
import { AppLoadingIndicator } from '@/components/ui/AppLoadingIndicator';
import { InfoHint } from '@/components/ui/InfoHint';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Empty } from '@/components/aicser-ui/empty';
import { Button } from '@/components/aicser-ui/button';

export type DashboardPageShellProps = {
  children: React.ReactNode;
  className?: string;
  /** Max width for inner content; omit for full width within the shell */
  maxWidth?: number;
  /** Zero padding — for dashboard/chart studio full-bleed layouts */
  fullBleed?: boolean;
  /** Fill remaining viewport height (query editor, data workspaces) */
  fillHeight?: boolean;
  /** Attach to the outer `.page-wrapper` scroll container */
  innerRef?: React.Ref<HTMLDivElement>;
  style?: React.CSSProperties;
};

/** Standard dashboard page scroll container — 24px padding from layout-system.css */
export function DashboardPageShell({
  children,
  className = '',
  maxWidth,
  fullBleed = false,
  fillHeight = false,
  innerRef,
  style,
}: DashboardPageShellProps) {
  const shellClass = [
    'page-wrapper',
    fullBleed ? 'page-wrapper--full-bleed' : '',
    fillHeight ? 'page-wrapper--fill-height' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const content = maxWidth && !fullBleed ? (
    <div className="page-shell-inner" style={{ maxWidth, margin: '0 auto', width: '100%' }}>
      {children}
    </div>
  ) : (
    children
  );
  return (
    <div ref={innerRef} className={shellClass} style={style}>
      {content}
    </div>
  );
}

export type DashboardPageHeaderProps = {
  title: React.ReactNode;
  description?: React.ReactNode;
  extra?: React.ReactNode;
  sticky?: boolean;
};

/**
 * Page header — the same on every page: Title (ⓘ for what it's about) ........ Actions.
 * Words stay out of the way: the description opens from the ⓘ, the page keeps the row.
 */
export function DashboardPageHeader({
  title,
  description,
  extra,
  sticky = false,
}: DashboardPageHeaderProps) {
  return (
    <header className={`page-header${sticky ? ' page-header--sticky' : ''}`}>
      <div className="page-header-top">
        <div className="page-header-leading">
          <h1 className="page-title" style={{ margin: 0 }}>
            {title}
          </h1>
          {description ? <InfoHint text={description} /> : null}
        </div>
        {extra ? <div className="page-header-actions">{extra}</div> : null}
      </div>
    </header>
  );
}

export function DashboardPageLoading({ tip }: { tip?: string }) {
  return (
    <div className="page-state-loading">
      <AppLoadingIndicator variant="inline" tip={tip} />
    </div>
  );
}

export type DashboardPageEmptyProps = {
  description?: React.ReactNode;
  title?: React.ReactNode;
  icon?: React.ReactNode;
  /** Main call to action (e.g. "New chart"). */
  primaryAction?: React.ReactNode;
  secondaryAction?: React.ReactNode;
  /** @deprecated use primaryAction */
  action?: React.ReactNode;
  /** `search`: the list is empty only because of the search text; shows a clear-search button. */
  variant?: 'empty' | 'search';
  onClearSearch?: () => void;
  clearSearchLabel?: string;
};

export function DashboardPageEmpty({
  description,
  title,
  icon,
  primaryAction,
  secondaryAction,
  action,
  variant = 'empty',
  onClearSearch,
  clearSearchLabel,
}: DashboardPageEmptyProps) {
  const main = primaryAction ?? action;
  const buttons =
    variant === 'search' && onClearSearch ? (
      <Button variant="outline" onClick={onClearSearch}>
        {clearSearchLabel}
      </Button>
    ) : main || secondaryAction ? (
      <div className="flex flex-wrap items-center justify-center gap-2">
        {main}
        {secondaryAction}
      </div>
    ) : undefined;
  return (
    <AicserUi>
      <div className="page-state-empty rounded-xl border border-dashed border-border bg-card">
        <Empty icon={icon} title={title} description={description} action={buttons} />
      </div>
    </AicserUi>
  );
}
