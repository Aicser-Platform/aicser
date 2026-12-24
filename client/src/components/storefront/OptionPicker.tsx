'use client';

/** The sizes and colours a buyer picks from: sizes as pills, colours as swatches, sold-out ones crossed out. */
import React from 'react';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/ui/utils';
import { colourOf, optionState, type OptionGroup, type VariantOption } from './storefrontLib';

const TITLE = { size: 'choose_size', colour: 'choose_colour', other: 'choose_option' } as const;
const MISSING = { size: 'pick_size_first', colour: 'pick_colour_first', other: 'pick_option_first' } as const;

/** A tick on this colour has to be dark. */
const isLight = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 160;
};

export function OptionPicker({
  variants,
  groups,
  picks,
  onPick,
  priceOf,
  showMissing,
}: {
  variants: VariantOption[];
  groups: OptionGroup[];
  picks: (string | null)[];
  onPick: (group: number, value: string) => void;
  /** The price of an option, when options cost different amounts. */
  priceOf?: (value: string) => string | null;
  /** The buyer pressed a button before choosing: say what is missing. */
  showMissing?: boolean;
}) {
  const t = useTranslations('storefront');
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g, gi) => {
        const missing = showMissing && !picks[gi];
        const titleId = `sf-option-${gi}`;
        return (
          <div key={gi} role="radiogroup" aria-labelledby={titleId} className="flex flex-col gap-2">
            <p id={titleId} className="m-0 flex flex-wrap items-baseline gap-x-2 text-[15px] font-semibold">
              {t(TITLE[g.kind])}
              {picks[gi] ? <span className="font-normal text-muted-foreground">{picks[gi]}</span> : null}
              {missing ? <span className="text-[13px] font-medium text-destructive" role="alert">{t(MISSING[g.kind])}</span> : null}
            </p>
            <div className="flex flex-wrap gap-2">
              {g.values.map((value) => {
                const on = picks[gi] === value;
                const state = optionState(variants, groups, picks, gi, value);
                const out = state === 'sold_out';
                const colour = g.kind === 'colour' ? colourOf(value) : null;
                const label = out ? `${value} · ${t('sold_out')}` : value;
                if (colour) {
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      aria-label={label}
                      title={label}
                      disabled={out}
                      onClick={() => onPick(gi, value)}
                      className={cn(
                        'relative flex size-11 items-center justify-center rounded-full ring-offset-2 ring-offset-background transition-shadow',
                        on ? 'ring-2 ring-primary dark:ring-[rgb(var(--sf-ink-dark,45_212_191))]' : missing && !out ? 'ring-1 ring-destructive' : 'ring-1 ring-border hover:ring-foreground/40',
                        state !== 'ok' && 'opacity-40',
                      )}
                    >
                      <span className="flex size-9 items-center justify-center rounded-full border border-foreground/15" style={{ backgroundColor: colour }}>
                        {on ? <Check className={cn('size-5', isLight(colour) ? 'text-black' : 'text-white')} strokeWidth={3} aria-hidden /> : null}
                      </span>
                      {out ? <span className="absolute h-px w-10 -rotate-45 bg-foreground" aria-hidden /> : null}
                    </button>
                  );
                }
                const price = priceOf?.(value);
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={label}
                    disabled={out}
                    onClick={() => onPick(gi, value)}
                    className={cn(
                      'flex min-h-11 min-w-14 flex-col items-center justify-center rounded-full border border-solid px-4 py-1 text-[15px] font-semibold leading-5 transition-colors',
                      on
                        ? 'border-primary bg-primary text-primary-foreground shadow-sm dark:ring-2 dark:ring-[rgb(var(--sf-ink-dark,45_212_191))]'
                        : cn('bg-card text-foreground hover:border-foreground/40', missing && !out ? 'border-destructive' : 'border-border'),
                      out && 'border-dashed bg-transparent text-muted-foreground line-through',
                      state === 'other' && 'text-muted-foreground',
                    )}
                  >
                    {value}
                    {price ? <span className={cn('text-[11px] font-medium leading-4 tabular-nums', on ? 'opacity-90' : 'text-muted-foreground')}>{price}</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** What a product comes in, on its card: colour dots, or the first few sizes. */
export function OptionHint({ groups }: { groups: OptionGroup[] }) {
  if (!groups.length) return null;
  return (
    <span className="flex min-h-4 flex-wrap items-center gap-x-2 gap-y-1">
      {groups.map((g, i) => {
        const more = g.values.length - 5;
        return (
          <span key={i} className="flex min-w-0 items-center gap-1 text-[11px] leading-4 text-muted-foreground">
            {g.kind === 'colour'
              ? g.values.slice(0, 5).map((v) => <span key={v} title={v} className="size-3 rounded-full ring-1 ring-inset ring-foreground/30" style={{ backgroundColor: colourOf(v) ?? undefined }} />)
              : <span className="truncate">{g.values.slice(0, 5).join(' · ')}</span>}
            {more > 0 ? <span>+{more}</span> : null}
          </span>
        );
      })}
    </span>
  );
}
