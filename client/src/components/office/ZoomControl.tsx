'use client';

import { Minus, Plus } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Slider } from '@/components/aicser-ui/slider';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { ZOOM_MAX, ZOOM_MIN, ZOOM_PRESETS, clampZoom } from '@/lib/office/zoom';
import { useTranslations } from 'next-intl';

/** Excel's zoom at the bottom right: −, a slider, +, and the percentage (presets). */
export function ZoomControl({ zoom, onZoom }: { zoom: number; onZoom: (zoom: number) => void }) {
  const te = useTranslations('office_editor');
  const percent = Math.round(zoom * 100);
  return (
    <div className="flex shrink-0 items-center gap-1" role="group" aria-label={te('zoom')}>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={te('zoom_out')}
        disabled={zoom <= ZOOM_MIN}
        onClick={() => onZoom(clampZoom(zoom - 0.1))}
      >
        <Minus />
      </Button>
      {/* Radix slider, not <input type="range">: WebKit scrolled the grid when the native one was on the page. */}
      <Slider
        thumbLabel={te('zoom_level')}
        className="w-24"
        min={ZOOM_MIN * 100}
        max={ZOOM_MAX * 100}
        step={10}
        value={[percent]}
        onValueChange={([value]) => value !== undefined && onZoom(clampZoom(value / 100))}
      />
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={te('zoom_in')}
        disabled={zoom >= ZOOM_MAX}
        onClick={() => onZoom(clampZoom(zoom + 0.1))}
      >
        <Plus />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="h-6 w-12 px-1 text-xs tabular-nums" aria-label={te('zoom_presets')}>
            {percent}%
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {ZOOM_PRESETS.map((z) => (
            <DropdownMenuItem key={z} onSelect={() => onZoom(z)}>
              {Math.round(z * 100)}%
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
