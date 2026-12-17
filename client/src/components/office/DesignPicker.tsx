'use client';
import { useState, useSyncExternalStore } from 'react';
import { Palette } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/aicser-ui/dialog';
import { designs, frame, type Design } from '@/lib/office/design';
import { useAuth } from '@/stores/useAuthStore';
import { AicserUi } from '@/components/aicser-ui/scope';
import { useTranslations } from 'next-intl';

function Preview({ design: p }: Readonly<{ design: Design }>) {
  return (
    <svg viewBox="0 0 960 540" aria-hidden="true" className="w-24 shrink-0 rounded border">
      <rect width="960" height="540" fill={p.paper} />
      {frame(p, true).map((e, i) => (
        <rect
          key={i}
          x={e.x}
          y={e.y}
          width={e.w}
          height={e.h}
          rx={e.shape === 'ellipse' ? e.w / 2 : e.shape === 'roundRect' ? e.h * 0.22 : 0}
          fill={e.fill ?? 'none'}
        />
      ))}
      <rect x="62" y="144" width="100" height="16" fill={p.accent} />
      <path d="M62 222h420 M62 284h342" stroke={p.ink} strokeWidth="42" />
      <path d="M62 364h272" stroke={p.accent} strokeWidth="20" />
    </svg>
  );
}
function listen(change: () => void) {
  window.addEventListener('storage', change);
  window.addEventListener('office-design-change', change);
  return () => {
    window.removeEventListener('storage', change);
    window.removeEventListener('office-design-change', change);
  };
}
export function useOfficeDesign() {
  const auth = useAuth((s) => s.user);
  const key = 'office-design:' + (auth?.id ?? 'guest');
  const value = useSyncExternalStore(
    listen,
    () => {
      try {
        return localStorage.getItem(key) ?? 'auto';
      } catch {
        return 'auto';
      }
    },
    () => 'auto'
  );
  return {
    value,
    save: (id: string) => {
      try {
        localStorage.setItem(key, id);
        window.dispatchEvent(new Event('office-design-change'));
      } catch {
        return;
      }
    },
  };
}
export function DesignPicker({
  onPick,
  company = false,
  inHeader = false,
}: Readonly<{ onPick?: (id: string) => void; company?: boolean; inHeader?: boolean }>) {
  const { value, save } = useOfficeDesign();
  const [open, setOpen] = useState(() =>
    Boolean(onPick && typeof window !== 'undefined' && window.location.hash === '#design')
  );
  const [active, setActive] = useState('');
  const t = useTranslations('office_design');
  const label = t(onPick ? 'change' : 'design');
  const name = (d: Design) => t(d.id);
  const description = (d: Design) => t(d.id + '_hint');
  const hint = t(onPick ? 'keep' : 'choose');
  const current = designs.find((d) => d.id === value);
  return (
    <AicserUi>
      <Button
        type="button"
        variant={inHeader ? 'outline' : 'ghost'}
        size={inHeader ? 'default' : 'sm'}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Palette className="size-4" />
        {label}
        {!onPick && current && value !== 'auto' ? ' · ' + name(current) : ''}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{hint}</DialogDescription>
          <div className="grid gap-2">
            {designs
              .filter((d) => (onPick ? d.colors.length : d.id !== 'brand' || company))
              .map((d) => (
                <button
                  type="button"
                  key={d.id}
                  aria-pressed={(onPick ? active : value) === d.id}
                  onClick={() => {
                    if (onPick) {
                      onPick(d.id);
                      setActive(d.id);
                    } else save(d.id);
                    setOpen(false);
                  }}
                  className="flex items-center gap-3 rounded-lg border p-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary aria-pressed:border-primary aria-pressed:bg-muted"
                >
                  <Preview design={d} />
                  <span>
                    <strong className="block text-sm">{name(d)}</strong>
                    <span className="text-xs text-muted-foreground">{description(d)}</span>
                  </span>
                </button>
              ))}
          </div>
        </DialogContent>
      </Dialog>
    </AicserUi>
  );
}
