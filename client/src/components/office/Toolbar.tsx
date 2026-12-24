'use client';

import { Ban, Pipette } from 'lucide-react';
import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/aicser-ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { Separator } from '@/components/aicser-ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { DOCUMENT_COLORS, documentColorShades, normalizeDocumentHex } from '@/lib/office/palette';
import { UiText } from '@/lib/i18n/uiText';

// Toolbar pieces shared by the Docs and Slides editors (same look as the Sheets toolbar).

export function ToolButton({
  label,
  onClick,
  disabled,
  pressed,
  children,
}: Readonly<{
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** A toggle (bold, a list…): shown pressed when the selection has it. */
  pressed?: boolean;
  children: ReactNode;
}>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={pressed ? 'secondary' : 'ghost'}
          size="icon-sm"
          aria-label={label}
          aria-pressed={pressed}
          // Keep the editor's selection: a toolbar click must not take focus away first.
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClick}
          disabled={disabled}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export const ToolSeparator = () => <Separator orientation="vertical" className="mx-1 !h-5" />;

/** Sheets-style category: a labelled group of related controls with a trailing separator. */
export function ToolGroup({
  label,
  children,
  last = false,
}: Readonly<{
  label: string;
  children: ReactNode;
  /** Omit the trailing separator (last group on the bar). */
  last?: boolean;
}>) {
  return (
    <>
      <div role="group" aria-label={label} className="flex items-center gap-0.5">
        {children}
      </div>
      {!last && <ToolSeparator />}
    </>
  );
}

/**
 * A colour button: the icon with a bar of the current colour, and a rich palette (document colours,
 * shade ramp, custom hex) so Docs/Slides match Sheets and the dashboard picker depth.
 */
export function ColorPicker({
  label,
  icon,
  value,
  onPick,
  allowNone = true,
  disabled,
}: Readonly<{
  label: string;
  icon: ReactNode;
  value: string | null | undefined;
  onPick: (color: string | null) => void;
  allowNone?: boolean;
  disabled?: boolean;
}>) {
  const [custom, setCustom] = useState(() => normalizeDocumentHex(value));
  const active = value ? normalizeDocumentHex(value) : null;
  const shades = useMemo(() => documentColorShades(active ?? custom), [active, custom]);

  return (
    <Popover
      onOpenChange={(open) => {
        if (open && value) setCustom(normalizeDocumentHex(value));
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={label}
              disabled={disabled}
              onMouseDown={(e) => e.preventDefault()}
              className="relative"
            >
              {icon}
              <span
                aria-hidden="true"
                className="absolute inset-x-1.5 bottom-1 h-0.5 rounded-full border border-border"
                style={{ background: value ?? 'transparent' }}
              />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <PopoverContent className="w-64 space-y-2 p-2" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="grid grid-cols-8 gap-1" role="group" aria-label={label}>
          {DOCUMENT_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={color}
              aria-pressed={active === color.toLowerCase()}
              className="size-6 rounded border border-border outline-offset-1 aria-pressed:outline aria-pressed:outline-2 aria-pressed:outline-ring"
              style={{ background: color }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setCustom(color.toLowerCase());
                onPick(color);
              }}
            />
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1" role="group" aria-label={`${label} shades`}>
          {shades.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={color}
              aria-pressed={active === color.toLowerCase()}
              className="h-5 rounded border border-border outline-offset-1 aria-pressed:outline aria-pressed:outline-2 aria-pressed:outline-ring"
              style={{ background: color }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setCustom(color.toLowerCase());
                onPick(color);
              }}
            />
          ))}
        </div>
        <div className="flex items-center gap-2">
          <label className="relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded border border-border">
            <Pipette className="size-3.5 opacity-70" aria-hidden="true" />
            <input
              type="color"
              aria-label={`${label} custom`}
              className="absolute inset-0 cursor-pointer opacity-0"
              value={custom}
              onChange={(e) => {
                const next = normalizeDocumentHex(e.target.value);
                setCustom(next);
                onPick(next);
              }}
            />
          </label>
          <input
            aria-label={`${label} hex`}
            className="h-7 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2 font-mono text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
            value={custom}
            spellCheck={false}
            onChange={(e) => {
              const raw = e.target.value.trim();
              setCustom(raw.startsWith('#') ? raw : `#${raw}`);
            }}
            onBlur={() => {
              const next = normalizeDocumentHex(custom);
              setCustom(next);
              onPick(next);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const next = normalizeDocumentHex(custom);
                setCustom(next);
                onPick(next);
              }
            }}
          />
        </div>
        {allowNone && (
          <Button variant="ghost" size="sm" className="w-full" onClick={() => onPick(null)}>
            <Ban /> <UiText s="None" />
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
