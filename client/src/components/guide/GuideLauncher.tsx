'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, Compass, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { Progress } from '@/components/aicser-ui/progress';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { COMMUNITY_URL, showCommunity } from '@/constants/community';
import { nextItem, skipKey, visibleItems, type ChecklistItem } from './guides';
import { onOpenChecklist, startGuide } from './guideEvents';
import { useJourney, useSaveGuide } from './useJourney';
import './guide.css';

/** The getting-started list, one header button. Gone once everything is done, or when hidden. */
export function GuideLauncher() {
  const t = useTranslations('guide');
  const [open, setOpen] = useState(false);
  useEffect(() => onOpenChecklist(() => setOpen(true)), []);
  const { data: journey } = useJourney();
  const save = useSaveGuide();
  const items = visibleItems(journey);
  const next = nextItem(journey);
  if (!items.length || !next || journey?.guides.checklist?.status === 'dismissed') return null;
  const done = items.filter((item) => journey?.steps[item.step]).length;

  const go = (item: ChecklistItem) => {
    setOpen(false);
    startGuide(item.guide);
  };

  const list = (
    <div className="guide-list">
      <Progress value={Math.round((done / items.length) * 100)} />
      {items.map((item) => {
        const finished = Boolean(journey?.steps[item.step]);
        return (
          <div key={item.step} className="guide-list__item">
            <button
              type="button"
              className={`guide-list__row${finished ? ' guide-list__row--done' : ''}${item === next ? ' guide-list__row--next' : ''}`}
              disabled={finished}
              onClick={() => go(item)}
            >
              {finished ? <CheckCircle2 aria-hidden className="size-4" /> : <span className="guide-list__dot" aria-hidden />}
              <span>{t(`checklist.${item.step}`)}</span>
            </button>
            {!finished && (
              <Button
                variant="ghost"
                size="icon-sm"
                className="guide-list__skip"
                title={t('skip')}
                aria-label={t('skip')}
                onClick={() => save(skipKey(item.step), 'dismissed')}
              >
                <X />
              </Button>
            )}
          </div>
        );
      })}
      <div className="guide-list__foot">
        {showCommunity ? <a href={COMMUNITY_URL} target="_blank" rel="noopener noreferrer">{t('community')}</a> : <span />}
        <Button variant="ghost" size="sm" className="guide-list__hide" onClick={() => save('checklist', 'dismissed')}>
          {t('hide_list')}
        </Button>
      </div>
    </div>
  );

  return (
    <AicserUiInline>
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="header-shell-icon-btn icon-only-btn relative"
                aria-label={t('open', { done, total: items.length })}
              >
                <Compass />
                {done === 0 ? <span className="absolute top-1 right-1 size-1.5 rounded-full bg-destructive" /> : null}
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          {open ? null : <TooltipContent>{t('title')}</TooltipContent>}
        </Tooltip>
        <PopoverContent side="bottom" align="end" className="w-80">
          <p className="m-0 font-medium">{t('title')}</p>
          {list}
        </PopoverContent>
      </Popover>
    </AicserUiInline>
  );
}
