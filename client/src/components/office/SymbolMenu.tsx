'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Omega } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';

const GROUPS: [string, string][] = [
  ['symbols_marks', '– — … · • ° © ® ™ § ¶ † ‡ № “ ” ‘ ’ « » ¿ ¡'],
  ['symbols_math', '± × ÷ ≠ ≈ ≤ ≥ ∞ √ ∑ ∏ ∫ ∂ ∆ π µ ½ ¼ ¾ ‰ ² ³'],
  ['symbols_money', '៛ $ € £ ¥ ₩ ₫ ฿ ₹ ₱ ¢'],
  ['symbols_arrows', '← ↑ → ↓ ↔ ⇐ ⇒ ⇔ ↩ ↪ ▲ ▼ ◆ ★ ☆ ✓ ✔ ✕ ✗ ☐ ☑'],
  ['symbols_greek', 'α β γ δ ε θ λ μ σ τ φ ω Α Β Γ Δ Θ Λ Σ Φ Ω'],
  ['symbols_faces', '🙂 😀 👍 👏 🎉 ✅ ⚠️ ❗ ❓ 💡 📌 📎 📅 📈 📉 🔒 ⭐ 🔥 🚀 ❤️'],
];

/** Characters that aren't on the keyboard. */
export function SymbolMenu({ onPick }: Readonly<{ onPick: (symbol: string) => void }>) {
  const t = useTranslations('office_tabs');
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={t('symbol')} title={t('symbol')} data-find="Emoji|Special characters" onMouseDown={(e) => e.preventDefault()}><Omega /></Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-80 w-80 overflow-y-auto p-2" onOpenAutoFocus={(e) => e.preventDefault()}>
        {GROUPS.map(([key, list]) => (
          <div key={key} role="group" aria-label={t(key as never)}>
            <div className="px-1 py-1 text-xs text-muted-foreground">{t(key as never)}</div>
            <div className="grid grid-cols-10">
              {list.split(' ').map((c) => (
                <button key={c} type="button" className="size-7 rounded border-0 bg-transparent text-base hover:bg-muted" aria-label={c} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(c)}>{c}</button>
              ))}
            </div>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
