'use client';

import { Check, ChevronDown, Minus, Plus } from 'lucide-react';
import { Fragment } from 'react';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { FONT_GROUPS, OFFICE_FONTS, fontStack } from '@/lib/office/fonts';
import { useOrgFonts } from '@/hooks/useOrgFonts';
import { ToolButton } from './Toolbar';
import { useTranslations } from 'next-intl';

// Font name + size controls shared by Sheets, Docs and Slides: one look (menu with English / Khmer groups, each
// font drawn in itself) and one behaviour everywhere.

// Each font drawn in itself, in the script it is for.
const SAMPLE: Record<string, string> = { 'Noto Sans Thai': 'สวัสดี', 'Noto Sans JP': 'あア', 'Noto Sans SC': '你好' };

const sameName = (a: string | null | undefined, b: string) => !!a && a.toLowerCase() === b.toLowerCase();

export function FontPicker({
  value,
  onChange,
  defaultLabel: defaultLabelProp,
  defaultFont,
  disabled,
  restoreFocus = true,
}: Readonly<{
  /** The font name in use (lib/sheets/fonts); null = the default. */
  value: string | null | undefined;
  /** A font name, or null for the default. */
  onChange: (name: string | null) => void;
  /** What the default is called ("Default", "Theme font"). */
  defaultLabel?: string;
  /** The font the default draws with (for the button's preview). */
  defaultFont?: string;
  disabled?: boolean;
  /** Give focus back to the button on close; false when a text editor takes it back itself. */
  restoreFocus?: boolean;
}>) {
  const te = useTranslations('office_editor');
  const defaultLabel = defaultLabelProp ?? te('default_font');
  const shown = value || defaultLabel;
  // The organization's own fonts first (Settings › Organization › Brand fonts), one entry per family.
  const orgFamilies = Array.from(new Set(useOrgFonts().map((f) => f.family)));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-7 w-32 justify-between gap-1 px-2 text-xs"
          aria-label={te('font_is', { name: shown })}
          disabled={disabled}
          style={{ fontFamily: fontStack(value || defaultFont) }}
        >
          <span className="truncate">{shown}</span>
          <ChevronDown className="size-3.5 opacity-60" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="max-h-96"
        align="start"
        onCloseAutoFocus={restoreFocus ? undefined : (e) => e.preventDefault()}
      >
        <DropdownMenuItem onSelect={() => onChange(null)}>
          {defaultLabel}
          {!value && <Check className="ml-auto" aria-label={te('current')} />}
        </DropdownMenuItem>
        {orgFamilies.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">{te('organization')}</DropdownMenuLabel>
            {orgFamilies.map((name) => (
              <DropdownMenuItem key={`org-${name}`} onSelect={() => onChange(name)}>
                <span style={{ fontFamily: fontStack(name) }}>{name}</span>
                <span className="ml-auto pl-4 text-muted-foreground" style={{ fontFamily: fontStack(name) }} aria-hidden="true">
                  Aa
                </span>
                {sameName(value, name) && <Check aria-label={te('current')} />}
              </DropdownMenuItem>
            ))}
          </>
        )}
        {FONT_GROUPS.map((group) => (
          <Fragment key={group}>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">{group}</DropdownMenuLabel>
            {OFFICE_FONTS.filter((f) => f.group === group).map((f) => (
              <DropdownMenuItem key={f.name} onSelect={() => onChange(f.name)}>
                <span style={{ fontFamily: f.stack }}>{f.name}</span>
                <span className="ml-auto pl-4 text-muted-foreground" style={{ fontFamily: f.stack }} aria-hidden="true">
                  {SAMPLE[f.name] ?? (group === 'Khmer' ? 'សួស្តី' : 'Aa')}
                </span>
                {sameName(value, f.name) && <Check aria-label={te('current')} />}
              </DropdownMenuItem>
            ))}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Smaller / size menu / larger, as in the Sheets toolbar. `value` null = mixed or unknown (shown as —). */
export function FontSizePicker({
  value,
  sizes,
  onChange,
  min,
  max,
  disabled,
  restoreFocus = true,
}: Readonly<{
  value: number | null;
  sizes: readonly number[];
  onChange: (size: number) => void;
  min: number;
  max: number;
  disabled?: boolean;
  restoreFocus?: boolean;
}>) {
  const te = useTranslations('office_editor');
  return (
    <>
      <ToolButton
        label={te('smaller_text')}
        disabled={disabled || value === null || value <= min}
        onClick={() => value !== null && onChange(Math.max(min, value - 1))}
      >
        <Minus />
      </ToolButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="h-7 w-11 px-1 text-xs"
            aria-label={te('font_size')}
            disabled={disabled}
          >
            {value ?? '—'}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="max-h-96 min-w-16"
          onCloseAutoFocus={restoreFocus ? undefined : (e) => e.preventDefault()}
        >
          {sizes.map((size) => (
            <DropdownMenuItem key={size} onSelect={() => onChange(size)}>
              {size}
              {value === size && <Check className="ml-auto" aria-label={te('current')} />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <ToolButton
        label={te('larger_text')}
        disabled={disabled || value === null || value >= max}
        onClick={() => value !== null && onChange(Math.min(max, value + 1))}
      >
        <Plus />
      </ToolButton>
    </>
  );
}
