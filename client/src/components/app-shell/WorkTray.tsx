'use client';

import React, { useState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleAlert, CircleCheck, Loader2, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { clearFinishedWork, dismissWork, useBackgroundWork, type WorkItem } from '@/lib/ui/backgroundWork';
import { cn } from '@/lib/ui/utils';

/**
 * Header tray for work that runs on after a click (exports, sending, uploads). Hidden while there is none; a
 * spinner while something works, a mark when something failed. Finished work leaves on its own.
 */
export function WorkTray() {
  const items = useBackgroundWork();
  // Mounted only while there is work, so the list starts closed each time.
  return items.length === 0 ? null : <Tray items={items} />;
}

function Tray({ items }: { items: readonly WorkItem[] }) {
  const t = useTranslations('header.work');
  const [open, setOpen] = useState(false);
  const working = items.filter((item) => item.state === 'working').length;
  const failed = items.filter((item) => item.state === 'failed').length;
  const label = working > 0 ? t('working', { count: working }) : failed > 0 ? t('needs_you') : t('done');

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} title={label} className="relative">
          {working > 0 ? (
            <Loader2 className="animate-spin" />
          ) : failed > 0 ? (
            <CircleAlert className="text-destructive" />
          ) : (
            <CircleCheck className="text-muted-foreground" />
          )}
          {working > 1 ? (
            <span className="absolute -top-0.5 -right-0.5 rounded-full bg-primary px-1 text-[10px] leading-4 text-primary-foreground tabular-nums">
              {working}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <p className="text-sm font-medium">{t('title')}</p>
          {items.some((item) => item.state !== 'working') ? (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={clearFinishedWork}>
              {t('clear')}
            </Button>
          ) : null}
        </div>
        <ul className="max-h-80 divide-y overflow-y-auto" aria-label={t('title')}>
          {items.map((item) => (
            <WorkRow key={item.id} item={item} />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function WorkRow({ item }: { item: WorkItem }) {
  const t = useTranslations('header.work');
  const pct = item.progress === undefined ? null : Math.floor(item.progress * 100);
  return (
    <li className="flex items-start gap-2 px-3 py-2">
      <span className="mt-0.5 shrink-0" aria-hidden="true">
        {item.state === 'working' ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : item.state === 'failed' ? (
          <CircleAlert className="size-4 text-destructive" />
        ) : (
          <CircleCheck className="size-4 text-muted-foreground" />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="truncate text-sm">{item.label}</p>
        {item.state === 'working' && pct !== null ? (
          <div
            role="progressbar"
            aria-label={item.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="h-1 overflow-hidden rounded bg-muted"
          >
            <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
          </div>
        ) : null}
        {item.note ? (
          <p className={cn('text-xs', item.state === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>
            {item.note}
          </p>
        ) : null}
      </div>
      {item.state === 'failed' && item.retry ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('retry')}
          title={t('retry')}
          onClick={() => {
            dismissWork(item.id);
            item.retry?.();
          }}
        >
          <RotateCcw />
        </Button>
      ) : null}
      {item.state !== 'working' ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('dismiss')}
          title={t('dismiss')}
          onClick={() => dismissWork(item.id)}
        >
          <X />
        </Button>
      ) : null}
    </li>
  );
}
