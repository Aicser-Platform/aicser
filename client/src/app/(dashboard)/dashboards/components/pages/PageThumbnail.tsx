'use client';

import React from 'react';
import type { PageSummary } from './pageContents';

const COLS = 12;

/** A page drawn as its widgets' boxes (KPI tiles, charts, tables, text, filters), in place. */
export function PageThumbnail({ summary, height = 72 }: { summary: PageSummary; height?: number }) {
  // Show the top of long pages like a first screen: at most 3 rows per column of width.
  const rows = Math.min(summary.rows, 24);
  return (
    <svg
      className="dashboard-page-thumb"
      viewBox={`0 0 ${COLS * 10} ${rows * 10}`}
      preserveAspectRatio="xMidYMin meet"
      style={{ height }}
      role="img"
      aria-hidden="true"
    >
      <rect x={0} y={0} width={COLS * 10} height={rows * 10} className="dashboard-page-thumb__bg" rx={3} />
      {summary.blocks
        .filter((b) => b.y < rows)
        .map((b) => (
          <rect
            key={b.id}
            x={b.x * 10 + 1.5}
            y={b.y * 10 + 1.5}
            width={Math.max(2, b.w * 10 - 3)}
            height={Math.max(2, Math.min(b.h, rows - b.y) * 10 - 3)}
            rx={2}
            className={`dashboard-page-thumb__block dashboard-page-thumb__block--${b.kind}`}
          />
        ))}
    </svg>
  );
}
