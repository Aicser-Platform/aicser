'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

// useLayoutEffect warns during server rendering; the grid only renders in the browser.
const useMeasureEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** How long the canvas width must hold still before the grid lays out again. */
export const SETTLE_MS = 180;

/** Ignore sub-pixel / 1px thrash from scrollbars and borders while a panel opens. */
const WIDTH_EPS = 2;

/**
 * react-grid-layout's WidthProvider, but the grid only re-lays out once the width stops changing.
 * Opening a side panel (or dragging the window edge) changes the canvas width on every frame;
 * re-laying every widget and redrawing every chart each time made the board shake. The first
 * width is used at once; later ones after SETTLE_MS of quiet.
 */
export function SettledWidthProvider<P>(Grid: React.ComponentType<P>): React.FC<Omit<P, 'width'>> {
  function Settled(props: Omit<P, 'width'>) {
    const ref = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState<number | null>(null);
    useMeasureEffect(() => {
      const node = ref.current;
      if (!node) return undefined;
      // First width before paint, so the board never flashes empty.
      setWidth(Math.round(node.clientWidth) || 1280);
      if (typeof ResizeObserver === 'undefined') return undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const observer = new ResizeObserver((entries) => {
        const next = Math.round(entries[0]?.contentRect.width ?? 0);
        if (!next) return;
        setWidth((current) => {
          if (current === null) return next; // first measure: no wait
          if (Math.abs(next - current) <= WIDTH_EPS) return current;
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            setWidth((held) => {
              const measured = Math.round(node.clientWidth) || next;
              if (held !== null && Math.abs(measured - held) <= WIDTH_EPS) return held;
              return measured;
            });
          }, SETTLE_MS);
          return current;
        });
      });
      observer.observe(node);
      return () => {
        observer.disconnect();
        if (timer) clearTimeout(timer);
      };
    }, []);
    return (
      <div ref={ref} className="dashboard-grid-measure" style={{ width: '100%', minWidth: 0 }}>
        {width === null ? null : <Grid {...({ ...props, width } as unknown as P & React.JSX.IntrinsicAttributes)} />}
      </div>
    );
  }
  Settled.displayName = `Settled(${Grid.displayName || Grid.name || 'Grid'})`;
  return Settled;
}
