'use client';

/**
 * When something runs, said in words on a button; press it to change that with the one schedule picker.
 * For things that keep a word ("daily", "off") and, once someone picks more than that, a rule.
 */
import React, { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { describeRule, ruleFromLegacy, type ScheduleRule } from '@/lib/schedule/rule';
import { SchedulePicker } from './SchedulePicker';
import { plainError } from '@/lib/ui/plainError';

type Saved = { rule?: ScheduleRule | null; word?: string | null };
const OFF = ['off', 'manual', ''];

const toRule = ({ rule, word }: Saved): ScheduleRule | null => {
  if (rule) return rule;
  if (!word || OFF.includes(word)) return null;
  if (word === '15min') return { every: 'minutes', interval: 15, tz: ruleFromLegacy({}).tz };
  return ruleFromLegacy({ frequency: word });
};

/** A saved schedule in words. An older one only says how often, so only that is said. */
export function useScheduleWords() {
  const t = useTranslations('schedule_picker');
  const locale = useLocale();
  return ({ rule, word }: Saved, offLabel?: string): string => {
    if (rule) return describeRule(rule, t as unknown as Parameters<typeof describeRule>[1], locale);
    switch (word) {
      case '15min': return t('desc_minutes', { n: 15 });
      case 'hourly': return t('word_hourly');
      case 'daily': return t('every_day');
      case 'weekdays': return t('weekdays');
      case 'weekly': return t('word_weekly');
      case 'monthly': return t('word_monthly');
      default: return offLabel ?? t('manual');
    }
  };
}

export function ScheduleButton({ rule, word, kind, subjectId, onSave, label, offLabel, disabled, open: opened, onOpenChange, hideButton = false }: Saved & {
  /** model | sync | segment | decision: what runs, for the plan check and the estimate. */
  kind: string;
  subjectId?: string;
  /** null: only when someone starts it. Throw to keep the dialog open with the reason. */
  onSave: (rule: ScheduleRule | null) => void | Promise<unknown>;
  /** What the schedule is for: the dialog's title, and read out before the button's words. */
  label: string;
  offLabel?: string;
  disabled?: boolean;
  /** Opened from elsewhere (a menu item), with no button of its own. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideButton?: boolean;
}) {
  const t = useTranslations('schedule_picker');
  const words = useScheduleWords()({ rule, word }, offLabel);
  const [own, setOwn] = useState(false);
  const open = opened ?? own;
  const setOpen = (o: boolean) => { setOwn(o); onOpenChange?.(o); };
  return (
    <>
      {hideButton ? null : (
        <Button type="button" variant="outline" size="sm" className="max-w-full" disabled={disabled} aria-label={`${label}: ${words}`} onClick={() => setOpen(true)}>
          <CalendarClock /><span className="min-w-0 truncate">{words}</span>
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
          {open ? <Editor start={toRule({ rule, word })} kind={kind} subjectId={subjectId} onSave={onSave} onClose={() => setOpen(false)} saveLabel={t('save')} cancelLabel={t('cancel')} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Editor({ start, kind, subjectId, onSave, onClose, saveLabel, cancelLabel }: {
  start: ScheduleRule | null; kind: string; subjectId?: string; onSave: (rule: ScheduleRule | null) => void | Promise<unknown>;
  onClose: () => void; saveLabel: string; cancelLabel: string;
}) {
  const [rule, setRule] = useState(start);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await onSave(rule);
      onClose();
    } catch (e) {
      notify.error(plainError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SchedulePicker value={rule} onChange={setRule} kind={kind} subjectId={subjectId} allowManual />
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{cancelLabel}</Button>
        <Button disabled={busy} onClick={() => void save()}>{busy ? <Spinner /> : null}{saveLabel}</Button>
      </DialogFooter>
    </>
  );
}
