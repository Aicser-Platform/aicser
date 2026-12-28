'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bookmark, Check, Star, Trash2, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { Label } from '@/components/aicser-ui/label';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify as message } from '@/lib/ui/notify';
import type { DashboardSavedView, DashboardViewState } from '@/types/dashboard';
import { chartService } from '../services/chartService';

type Props = {
  dashboardId: string;
  /** What is on screen now (saved as a view). */
  getState: () => DashboardViewState;
  applyState: (state: DashboardViewState) => void;
  /** Saving a view for everyone needs edit rights on the dashboard. */
  canShare: boolean;
  /** The dashboard's own state has loaded: a view may now be applied over it. */
  ready: boolean;
  /** Open with this view (from the address), else with the person's chosen one when nothing else was asked for. */
  initialViewId?: string | null;
  openDefault?: boolean;
  onViewApplied?: (view: DashboardSavedView | null) => void;
};

/** Saved views of a dashboard: open one, save what is on screen, share it, choose one to open with. */
export function DashboardViewsMenu({
  dashboardId,
  getState,
  applyState,
  canShare,
  ready,
  initialViewId,
  openDefault = true,
  onViewApplied,
}: Props) {
  const t = useTranslations('dashboards');
  const tCommon = useTranslations('common');
  const [views, setViews] = useState<DashboardSavedView[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [openWith, setOpenWith] = useState(false);
  const openedRef = useRef<string | null>(null);

  const reload = useCallback(
    () =>
      chartService
        .listViews(dashboardId)
        .then((list) => {
          setViews(list);
          return list;
        })
        .catch(() => [] as DashboardSavedView[]),
    [dashboardId],
  );

  const apply = useCallback(
    (view: DashboardSavedView) => {
      applyState(view.state || {});
      setCurrent(view.id);
      onViewApplied?.(view);
    },
    [applyState, onViewApplied],
  );

  useEffect(() => {
    if (!ready || openedRef.current === dashboardId) return;
    openedRef.current = dashboardId;
    let cancelled = false;
    void reload().then((list) => {
      if (cancelled) return;
      const wanted = initialViewId ? list.find((v) => v.id === initialViewId) : null;
      const start = wanted ?? (openDefault ? list.find((v) => v.is_default) : undefined);
      if (start) apply(start);
    });
    return () => {
      cancelled = true;
    };
  }, [ready, dashboardId, initialViewId, openDefault, reload, apply]);

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const view = await chartService.createView(dashboardId, {
        name: trimmed,
        state: getState(),
        shared: canShare && shared,
        is_default: openWith,
      });
      await reload();
      setCurrent(view.id);
      onViewApplied?.(view);
      setDialogOpen(false);
      message.success(t('views_saved'));
    } catch {
      message.error(t('views_save_failed'));
    } finally {
      setSaving(false);
    }
  };

  const update = async (view: DashboardSavedView, changes: Partial<DashboardSavedView>) => {
    try {
      await chartService.updateView(dashboardId, view.id, changes);
      await reload();
    } catch {
      message.error(t('views_save_failed'));
    }
  };

  const remove = async (view: DashboardSavedView) => {
    try {
      await chartService.deleteView(dashboardId, view.id);
      if (current === view.id) {
        setCurrent(null);
        onViewApplied?.(null);
      }
      await reload();
    } catch {
      message.error(t('views_save_failed'));
    }
  };

  const currentView = views.find((v) => v.id === current);

  return (
    <>
      <DropdownMenu onOpenChange={(open) => open && void reload()}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                className={`icon-only-btn${currentView ? ' icon-only-btn--primary' : ''}`}
                aria-label={currentView ? t('views_current', { name: currentView.name }) : t('views')}
              >
                <Bookmark />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{currentView ? t('views_current', { name: currentView.name }) : t('views')}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="min-w-64">
          <DropdownMenuLabel>{t('views')}</DropdownMenuLabel>
          {views.length === 0 ? (
            <p className="m-0 px-2 py-1.5 text-sm text-muted-foreground">{t('views_empty')}</p>
          ) : null}
          {views.map((view) => (
            <div key={view.id} className="flex items-center gap-1">
              <DropdownMenuItem className="flex-1" onSelect={() => apply(view)}>
                {view.id === current ? <Check /> : <span className="size-4" aria-hidden />}
                <span className="truncate">{view.name}</span>
                {view.shared ? <Users className="ml-auto opacity-60" aria-label={t('views_shared')} /> : null}
              </DropdownMenuItem>
              {view.mine ? (
                <>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="icon-only-btn"
                    aria-label={view.is_default ? t('views_open_with_off') : t('views_open_with')}
                    aria-pressed={view.is_default}
                    onClick={() => void update(view, { is_default: !view.is_default })}
                  >
                    <Star className={view.is_default ? 'fill-current' : undefined} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="icon-only-btn"
                    aria-label={t('views_delete', { name: view.name })}
                    onClick={() => void remove(view)}
                  >
                    <Trash2 />
                  </Button>
                </>
              ) : null}
            </div>
          ))}
          <DropdownMenuSeparator />
          {currentView?.mine ? (
            <DropdownMenuItem onSelect={() => void update(currentView, { state: getState() })}>
              {t('views_update', { name: currentView.name })}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            onSelect={() => {
              setName('');
              setShared(false);
              setOpenWith(false);
              setDialogOpen(true);
            }}
          >
            {t('views_save_current')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('views_save_current')}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <Input
              aria-label={t('views_name')}
              placeholder={t('views_name')}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void save();
              }}
            />
            {canShare ? (
              <div className="flex items-center gap-2 text-sm">
                <Checkbox id="view-shared" checked={shared} onCheckedChange={(v) => setShared(v === true)} />
                <Label htmlFor="view-shared">{t('views_share')}</Label>
              </div>
            ) : null}
            <div className="flex items-center gap-2 text-sm">
              <Checkbox id="view-open-with" checked={openWith} onCheckedChange={(v) => setOpenWith(v === true)} />
              <Label htmlFor="view-open-with">{t('views_open_with')}</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              {tCommon('cancel')}
            </Button>
            <Button disabled={saving || !name.trim()} onClick={() => void save()}>
              {saving ? <Spinner /> : null}
              {tCommon('save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default DashboardViewsMenu;
