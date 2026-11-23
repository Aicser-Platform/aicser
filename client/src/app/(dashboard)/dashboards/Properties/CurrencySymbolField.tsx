'use client';

import React, { useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { PpLabel } from './PpLabel';

/** Common currencies first; anything else can be typed (a symbol or a code). */
const COMMON_CURRENCIES = [
  'USD', 'EUR', 'GBP', 'JPY', 'CNY', 'INR', 'KHR', 'THB', 'VND', 'IDR', 'SGD', 'MYR', 'PHP',
  'KRW', 'AUD', 'CAD', 'CHF', 'HKD', 'NZD', 'BRL', 'MXN', 'ZAR', 'AED', 'SAR',
];

/**
 * The symbol a currency is written with, unambiguous across currencies ("A$", "CA$", "€", "៛").
 * Letter symbols ("CHF") get a trailing space so amounts read "CHF 1.2K".
 */
export function currencySymbolFor(code: string): string {
  try {
    const part = new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'symbol' })
      .formatToParts(1)
      .find((p) => p.type === 'currency')?.value;
    if (!part) return code;
    return /^[A-Za-z]+$/.test(part) ? `${part} ` : part;
  } catch {
    return `${code} `;
  }
}

function currencyName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'currency' }).of(code) || code;
  } catch {
    return code;
  }
}

/** Currency for amounts: pick a common one or type any symbol. Empty means "$". */
export function CurrencySymbolField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (symbol: string) => void;
}) {
  const locale = useLocale();
  const t = useTranslations('chart_specific_fields');
  const [open, setOpen] = useState(false);
  const options = useMemo(
    () =>
      COMMON_CURRENCIES.map((code) => {
        const symbol = currencySymbolFor(code);
        return {
          value: symbol,
          name: currencyName(code, locale),
          code,
          search: `${code} ${currencyName(code, locale)} ${symbol}`.toLowerCase(),
        };
      }),
    [locale],
  );
  const shown = options.filter((o) => !value || o.search.includes(value.toLowerCase()) || o.value === value);

  return (
    <AicserUi>
      <div>
        <PpLabel tip={hint}>{label}</PpLabel>
        <div className="relative">
          <Input
            value={value}
            placeholder={t('currency_placeholder')}
            aria-label={label}
            onChange={(e) => {
              onChange(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          />
          {open && shown.length ? (
            <ul className="absolute z-50 mt-1 max-h-60 w-[260px] list-none overflow-auto rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10">
              {shown.map((o) => (
                <li key={o.code}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onChange(o.value);
                      setOpen(false);
                    }}
                  >
                    <span className="pp-currency-symbol font-medium">{o.value.trim()}</span>
                    <span className="min-w-0 flex-1 truncate">{o.name}</span>
                    <span className="pp-currency-code text-xs text-muted-foreground">{o.code}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </AicserUi>
  );
}
