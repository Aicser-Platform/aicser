'use client';

import React, { useState } from 'react';
import { Link } from 'lucide-react';
import { Alert } from '@/components/aicser-ui/alert';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { UiText, useUiText } from '@/lib/i18n/uiText';

export interface EmbedWidgetProps {
  config?: {
    url?: string;
    allowScrolling?: boolean;
    borderRadius?: number;
    /** allow-popups allow-forms etc — space-separated sandbox tokens */
    sandboxExtra?: string;
    /** iframe title for accessibility */
    frameTitle?: string;
  };
  readOnly?: boolean;
}

function isAllowedUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function EmbedWidget({ config = {} }: EmbedWidgetProps) {
  const uiText = useUiText();
  const { url, allowScrolling = true, borderRadius = 0, sandboxExtra = '', frameTitle = 'Embedded content' } = config;
  const [loadError, setLoadError] = useState(false);

  if (!url) {
    return (
      <AicserUi>
        <div className="widget-center" style={{ flexDirection: 'column', gap: 8 }}>
          <Link className="size-7 text-muted-foreground" />
          <Empty title={uiText("No embed URL set")} description={uiText("Set URL in properties →")} className="py-2" />
        </div>
      </AicserUi>
    );
  }

  if (!isAllowedUrl(url)) {
    return (
      <AicserUi>
        <div className="widget-center" style={{ padding: 16 }}>
          <Alert variant="destructive" title={uiText("Invalid URL")}>
            Only http:// and https:// URLs are supported.
          </Alert>
        </div>
      </AicserUi>
    );
  }

  const sandbox = [
    'allow-scripts',
    'allow-same-origin',
    'allow-popups',
    'allow-forms',
    sandboxExtra,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div style={{ width: '100%', height: '100%', overflow: 'hidden', borderRadius, position: 'relative' }}>
      {loadError && (
        <AicserUi>
          <div className="widget-center" style={{ position: 'absolute', inset: 0 }}>
            <Alert variant="warning" title={uiText("Embed blocked")}>
              <UiText s="This site may not allow embedding via iframe. Try opening it directly." />
            </Alert>
          </div>
        </AicserUi>
      )}
      <iframe
        src={url}
        title={frameTitle}
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          borderRadius,
          display: loadError ? 'none' : 'block',
        }}
        sandbox={sandbox}
        scrolling={allowScrolling ? 'yes' : 'no'}
        allowFullScreen
        loading="lazy"
        onError={() => setLoadError(true)}
      />
    </div>
  );
}

export default EmbedWidget;
