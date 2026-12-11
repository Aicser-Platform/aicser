'use client';

import React, { useEffect, useRef, useState } from 'react';

const MAX_HEIGHT = 640;

/** A cell's HTML output, in a sandboxed frame: its scripts (a Plotly or Altair chart) can't reach Aicser or the
 * session, which matters because a shared notebook's output was made by someone else. */
export function HtmlOutput({ html, dark, title }: { html: string; dark: boolean; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(80);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (event.data?.aicserOutput === 'ready') frame.current?.contentWindow?.postMessage({ html, dark }, '*');
      if (event.data?.aicserOutput === 'size') setHeight(Math.min(MAX_HEIGHT, Math.max(24, Number(event.data.height) || 0)));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [html, dark]);
  // A new output gets a new frame (key), so nothing of the last one stays.
  return <iframe ref={frame} className="block w-full border-0" style={{ height }} title={title} sandbox="allow-scripts" src="/notebook/output.html" />;
}
