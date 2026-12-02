'use client';

import React, { useRef, useState } from 'react';
import { cn } from '@/lib/ui/utils';
import type { Box } from './types';

const LEAST = 0.03;
type Grip = 'move' | 'new' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

const inside = (b: Box): Box => {
  const w = Math.min(1, Math.max(LEAST, b.w));
  const h = Math.min(1, Math.max(LEAST, b.h));
  return { w, h, x: Math.min(1 - w, Math.max(0, b.x)), y: Math.min(1 - h, Math.max(0, b.y)) };
};

/** The box after dragging one of its grips by (dx, dy). */
export function dragBox(b: Box, grip: Grip, dx: number, dy: number): Box {
  if (grip === 'move') return inside({ ...b, x: b.x + dx, y: b.y + dy });
  let { x, y, w, h } = b;
  if (grip.includes('w')) { const right = x + w; x = Math.min(right - LEAST, Math.max(0, x + dx)); w = right - x; }
  if (grip.includes('e')) w = Math.min(1 - x, Math.max(LEAST, w + dx));
  if (grip.includes('n')) { const bottom = y + h; y = Math.min(bottom - LEAST, Math.max(0, y + dy)); h = bottom - y; }
  if (grip.includes('s')) h = Math.min(1 - y, Math.max(LEAST, h + dy));
  return { x, y, w, h };
}

const GRIPS: { grip: Grip; at: string }[] = [
  { grip: 'nw', at: '-left-1.5 -top-1.5 cursor-nwse-resize' }, { grip: 'ne', at: '-right-1.5 -top-1.5 cursor-nesw-resize' },
  { grip: 'sw', at: '-left-1.5 -bottom-1.5 cursor-nesw-resize' }, { grip: 'se', at: '-right-1.5 -bottom-1.5 cursor-nwse-resize' },
  { grip: 'n', at: 'left-1/2 -top-1.5 -translate-x-1/2 cursor-ns-resize' }, { grip: 's', at: 'left-1/2 -bottom-1.5 -translate-x-1/2 cursor-ns-resize' },
  { grip: 'w', at: '-left-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize' }, { grip: 'e', at: '-right-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize' },
];

/** Draw, move and resize a box over whatever is behind it. Arrow keys move it; with Shift they resize it. */
export function BoxEditor({ box, onChange, label, className, children }: {
  box: Box | null;
  onChange: (box: Box) => void;
  label: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ grip: Grip; x: number; y: number; from: Box } | null>(null);
  const [drawing, setDrawing] = useState(false);

  const at = (e: React.PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const down = (grip: Grip) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const p = at(e);
    drag.current = { grip, ...p, from: grip === 'new' || !box ? { x: p.x, y: p.y, w: 0, h: 0 } : box };
    setDrawing(grip === 'new');
    area.current?.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    if (d.grip === 'new') {
      const w = Math.abs(p.x - d.x);
      const h = Math.abs(p.y - d.y);
      if (w > LEAST / 2 && h > LEAST / 2) onChange(inside({ x: Math.min(p.x, d.x), y: Math.min(p.y, d.y), w, h }));
    } else onChange(dragBox(d.from, d.grip, p.x - d.x, p.y - d.y));
  };
  const up = () => {
    drag.current = null;
    setDrawing(false);
  };
  const key = (e: React.KeyboardEvent) => {
    const by = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key];
    if (!by || !box) return;
    e.preventDefault();
    onChange(dragBox(box, e.shiftKey ? 'se' : 'move', by[0], by[1]));
  };

  return (
    <div ref={area} className={cn('relative touch-none select-none overflow-hidden', className)} style={{ cursor: 'crosshair' }} onPointerDown={down('new')} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {children}
      {box ? (
        <div
          role="group"
          tabIndex={0}
          aria-label={label}
          onKeyDown={key}
          onPointerDown={drawing ? undefined : down('move')}
          className="absolute cursor-move rounded-sm outline-2 outline-primary focus-visible:outline-4"
          style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%`, boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)', outlineStyle: 'solid' }}
        >
          {GRIPS.map((g) => <span key={g.grip} aria-hidden onPointerDown={down(g.grip)} className={cn('absolute size-3 rounded-full border-2 border-primary bg-background', g.at)} />)}
        </div>
      ) : null}
    </div>
  );
}

/** A step's picture with only its box showing (the whole picture is still behind it). */
export function Cropped({ src, box, className }: { src: string; box?: Box | null; className?: string }) {
  if (!box) {
    // eslint-disable-next-line @next/next/no-img-element -- behind the recording's own access check
    return <img src={src} alt="" loading="lazy" className={cn('object-cover', className)} />;
  }
  return (
    <span className={cn('relative block overflow-hidden', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- behind the recording's own access check */}
      <img src={src} alt="" loading="lazy" className="absolute max-w-none" style={{ width: `${100 / box.w}%`, height: `${100 / box.h}%`, left: `${(-box.x / box.w) * 100}%`, top: `${(-box.y / box.h) * 100}%` }} />
    </span>
  );
}
