'use client';

/**
 * Draws one Mermaid diagram at a time for slides and documents. The server's headless browser opens this page,
 * calls window.__renderDiagram(source) and screenshots #diagram, so a diagram in a deck is drawn by the same library
 * as in an answer. Strict mode: labels stay text (no HTML, no scripts). The page holds nothing of its own.
 */

import React, { Suspense, useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';

declare global {
  interface Window {
    __renderDiagram?: (source: string) => Promise<boolean>;
  }
}

let seq = 0;

function DiagramRender() {
  const params = useSearchParams();
  const dark = params?.get('theme') === 'dark';
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    window.__renderDiagram = async (source) => {
      const el = ref.current;
      if (!el) return false;
      try {
        const { default: mermaid } = await import('mermaid');
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default',
          fontFamily: 'Inter, Arial, sans-serif' });
        const { svg } = await mermaid.render(`slide-diagram-${++seq}`, source);
        el.innerHTML = svg;
        return true;
      } catch {
        el.innerHTML = '';
        return false;
      }
    };
    return () => { window.__renderDiagram = undefined; };
  }, [dark]);

  return (
    <div style={{ padding: 24, background: dark ? '#141414' : '#ffffff', display: 'inline-block' }}>
      <div id="diagram" ref={ref} />
    </div>
  );
}

export default function DiagramRenderPage() {
  return (
    <Suspense fallback={null}>
      <DiagramRender />
    </Suspense>
  );
}
