'use client';

import * as React from 'react';
import { useLocale } from 'next-intl';
import { cn } from '@/lib/ui/utils';
import { COUNTRIES, countryName, joinPhone, splitPhone } from '@/lib/countries';
import { Combobox, type ComboboxOption } from './combobox';
import { Flag } from './flag';
import { Input } from './input';

/** What a local number looks like, where it is worth showing; elsewhere just digits. */
const EXAMPLE: Record<string, string> = { KH: '12 345 678', TH: '81 234 5678', VN: '91 234 56 78', US: '201 555 0123', GB: '7400 123456' };

/**
 * A phone number as two parts: the country (flag and code, searchable by name, code or +number) and the number.
 * Stored as one text, "+855 12345678" (a local leading 0 dropped), so lists, search and links keep working.
 */
function PhoneInput({
  value,
  onChange,
  defaultCountry = 'KH',
  disabled,
  placeholder,
  id,
  className,
  'aria-label': ariaLabel,
  searchPlaceholder,
  autoFocus,
  compact,
}: {
  value?: string | null;
  onChange: (value: string) => void;
  /** The country before one is chosen or found in the number. */
  defaultCountry?: string;
  disabled?: boolean;
  placeholder?: string;
  id?: string;
  className?: string;
  'aria-label'?: string;
  searchPlaceholder?: string;
  /** Focus the number (a table cell opening to edit it). */
  autoFocus?: boolean;
  /** A narrow place such as a table cell: the country shows as its flag alone, leaving room for the number. */
  compact?: boolean;
}) {
  const locale = useLocale();
  // The chosen country is kept here too, so an empty number keeps it and a shared code (+1) keeps the one picked.
  const [picked, setPicked] = React.useState<string | undefined>(undefined);
  const parsed = splitPhone(value ?? '', defaultCountry, picked);
  const country = parsed.country;
  // What was typed (a local 0 first, spaces) stays on screen; only the stored value drops the 0.
  const [typed, setTyped] = React.useState(parsed.national);
  const national = joinPhone(country, typed) === (value ?? '').trim() ? typed : parsed.national;
  const options = React.useMemo<ComboboxOption[]>(
    () =>
      COUNTRIES.map((c) => ({ value: c.code, label: countryName(c.code, locale), description: `+${c.dial}`, icon: <Flag code={c.code} />,
        keywords: `${c.code} +${c.dial} ${c.dial} ${countryName(c.code, 'en')}` }))
        .sort((a, b) => a.label.localeCompare(b.label, locale)),
    [locale],
  );
  return (
    <div className={cn('flex w-full min-w-0 gap-1.5', className)}>
      <Combobox
        className={compact ? 'w-auto shrink-0' : 'w-[7.5rem] shrink-0'}
        value={country}
        disabled={disabled}
        options={options}
        searchPlaceholder={searchPlaceholder}
        aria-label={ariaLabel ? `${ariaLabel}: country code` : 'Country code'}
        renderValue={(o) => <span className="flex items-center gap-1.5 tabular-nums" title={o.description}><Flag code={o.value} />{compact ? null : o.description}</span>}
        onChange={(code) => {
          setPicked(code);
          setTyped(national);
          onChange(joinPhone(code, national));
        }}
      />
      <Input
        id={id}
        autoFocus={autoFocus}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        className="min-w-0 flex-1"
        disabled={disabled}
        aria-label={ariaLabel}
        placeholder={EXAMPLE[country] ?? placeholder}
        value={national}
        onChange={(e) => {
          setPicked(country);
          const text = e.target.value;
          // Pasted with its own +code: that code wins.
          if (text.trim().startsWith('+')) {
            const next = splitPhone(text, country);
            setPicked(next.country);
            setTyped(next.national);
            onChange(joinPhone(next.country, next.national));
            return;
          }
          const clean = text.replace(/[^\d\s-]/g, '');
          setTyped(clean);
          onChange(joinPhone(country, clean));
        }}
      />
    </div>
  );
}

export { PhoneInput };
