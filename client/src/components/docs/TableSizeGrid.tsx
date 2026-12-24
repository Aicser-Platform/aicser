'use client';

import { useState } from 'react';
import { useUiText } from '@/lib/i18n/uiText';

/** The table size grid's columns and rows (Google Docs offers up to 20 × 20; more rows can be added later). */
const GRID_COLS = 10;
const GRID_ROWS = 8;

/** Pick a table's size by pointing at a grid: the cells up to the pointer light up and the label reads "columns × rows". */
export function TableSizeGrid({ onPick }: Readonly<{ onPick: (rows: number, cols: number) => void }>) {
  const uiText = useUiText();
  const [size, setSize] = useState({ rows: 1, cols: 1 });
  const clamp = (n: number, max: number) => Math.min(max, Math.max(1, n));
  return (
    <div className="px-2 pb-2">
      <div
        role="group"
        aria-label={uiText("Table size")}
        tabIndex={0}
        className="grid w-fit gap-0.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ gridTemplateColumns: `repeat(${GRID_COLS}, 1rem)` }}
        onKeyDown={(e) => {
          const step: Record<string, [number, number]> = {
            ArrowRight: [0, 1],
            ArrowLeft: [0, -1],
            ArrowDown: [1, 0],
            ArrowUp: [-1, 0],
          };
          const move = step[e.key];
          if (move) {
            e.preventDefault();
            e.stopPropagation();
            setSize((s) => ({ rows: clamp(s.rows + move[0], GRID_ROWS), cols: clamp(s.cols + move[1], GRID_COLS) }));
          } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPick(size.rows, size.cols);
          }
        }}
      >
        {Array.from({ length: GRID_ROWS }, (_, r) =>
          Array.from({ length: GRID_COLS }, (_, c) => {
            const lit = r < size.rows && c < size.cols;
            return (
              <button
                key={`${r}-${c}`}
                type="button"
                tabIndex={-1}
                aria-label={`Insert table, ${c + 1} columns by ${r + 1} rows`}
                className={`size-4 rounded-[3px] border transition-colors ${
                  lit ? 'border-primary bg-primary/25' : 'border-border bg-background'
                }`}
                onMouseEnter={() => setSize({ rows: r + 1, cols: c + 1 })}
                onFocus={() => setSize({ rows: r + 1, cols: c + 1 })}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onPick(r + 1, c + 1)}
              />
            );
          })
        )}
      </div>
      <p className="mt-1.5 text-center text-xs text-muted-foreground" aria-live="polite">
        {size.cols} × {size.rows}
      </p>
    </div>
  );
}
