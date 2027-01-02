'use client';

import * as React from 'react';
import { Dialog as SheetPrimitive } from 'radix-ui';
import { XIcon } from 'lucide-react';
import { cn } from '@/lib/ui/utils';
import { useUiText } from '@/lib/i18n/uiText';
import { Button } from './button';

function Sheet(props: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetTrigger(props: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose(props: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

/** Width of a resizable side panel, kept per panel on this device (a UI preference, nothing sensitive). */
function useSheetWidth(key: string | undefined, initial: number, min: number) {
  const [width, setWidth] = React.useState(initial);
  const [wide, setWide] = React.useState(false);
  React.useEffect(() => {
    const mq = window.matchMedia('(min-width: 640px)');
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener('change', on);
    if (key) {
      const saved = Number(window.localStorage.getItem(`aicser.sheet-width.${key}`));
      if (Number.isFinite(saved) && saved >= min) setWidth(saved);
    }
    return () => mq.removeEventListener('change', on);
  }, [key, min]);
  const save = React.useCallback((w: number) => {
    setWidth(w);
    if (key) {
      try { window.localStorage.setItem(`aicser.sheet-width.${key}`, String(Math.round(w))); } catch { /* private mode: this visit only */ }
    }
  }, [key]);
  return { width, wide, setWidth, save };
}

function SheetContent({
  className,
  children,
  side = 'right',
  showCloseButton = true,
  resizable,
  style,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: 'top' | 'right' | 'bottom' | 'left';
  showCloseButton?: boolean;
  /** A side panel whose width the person drags from its inner edge (kept per ``key``); scroll inside the children. */
  resizable?: { key: string; defaultWidth: number; min?: number };
}) {
  const uiText = useUiText();
  const min = resizable?.min ?? 380;
  const { width, wide, setWidth, save } = useSheetWidth(resizable?.key, resizable?.defaultWidth ?? 0, min);
  const sideways = side === 'left' || side === 'right';
  const sized = Boolean(resizable && sideways && wide);
  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    let latest = startW;
    const onMove = (ev: PointerEvent) => {
      const delta = side === 'right' ? startX - ev.clientX : ev.clientX - startX;
      latest = Math.max(min, Math.min(window.innerWidth - 48, startW + delta));
      setWidth(latest);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.removeProperty('cursor');
      save(latest);
    };
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const nudge = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0;
    if (!step) return;
    e.preventDefault();
    save(Math.max(min, Math.min(window.innerWidth - 48, width + (side === 'right' ? step : -step))));
  };
  return (
    <SheetPrimitive.Portal>
      <div className="aicser-ui">
        <SheetPrimitive.Overlay data-slot="sheet-overlay" className="fixed inset-0 z-[1040] bg-black/30" />
        <SheetPrimitive.Content
          data-slot="sheet-content"
          data-side={side}
          className={cn(
            'fixed z-[1040] flex flex-col gap-4 bg-popover bg-clip-padding text-sm text-popover-foreground shadow-lg outline-none',
            'data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:max-h-[85dvh] data-[side=bottom]:rounded-t-xl data-[side=bottom]:border-t',
            'data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=left]:sm:max-w-sm',
            'data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=right]:sm:max-w-sm',
            'data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:border-b',
            className
          )}
          style={sized ? { ...style, width, maxWidth: 'calc(100vw - 48px)' } : style}
          {...props}
        >
          {sized ? (
            <div role="separator" aria-orientation="vertical" aria-label={uiText('Resize panel')} tabIndex={0} onPointerDown={startDrag} onKeyDown={nudge}
              className={cn('absolute inset-y-0 z-10 w-1.5 cursor-col-resize touch-none transition-colors hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none',
                side === 'right' ? '-left-0.5' : '-right-0.5')} />
          ) : null}
          {children}
          {showCloseButton && (
            <SheetPrimitive.Close data-slot="sheet-close" asChild>
              <Button variant="ghost" className="absolute right-3 top-3" size="icon-sm">
                <XIcon />
                <span className="sr-only">Close</span>
              </Button>
            </SheetPrimitive.Close>
          )}
        </SheetPrimitive.Content>
      </div>
    </SheetPrimitive.Portal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="sheet-header" className={cn('flex flex-col gap-0.5 p-4', className)} {...props} />;
}

function SheetFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="sheet-footer" className={cn('mt-auto flex flex-col gap-2 p-4', className)} {...props} />;
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn('text-base font-medium text-foreground', className)}
      {...props}
    />
  );
}

function SheetDescription({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

export { Sheet, SheetTrigger, SheetClose, SheetContent, SheetHeader, SheetFooter, SheetTitle, SheetDescription };
