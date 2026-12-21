'use client';

import React, { useState } from 'react';
import { Link } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';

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
  const t = useTranslations('embed_widget');
  const { url, allowScrolling = true, borderRadius = 0, sandboxExtra = '', frameTitle } = config;
  const resolvedFrameTitle = frameTitle || t('frame_title');
  const [loadError, setLoadError] = useState(false);

  if (!url) {
    return (
      <AicserUi>
        <div className="widget-center">
          <Empty
            icon={<Link className="size-7" />}
            iconClassName="size-12"
            title={t('no_url_title')}
            description={t('no_url_description')}
            className="py-2"
          />
        </div>
      </AicserUi>
    );
  }

  if (!isAllowedUrl(url)) {
    return (
      <AicserUi>
        <div className="widget-center" style={{ padding: 16 }}>
          <Alert variant="destructive" title={t('invalid_url_title')}>
            {t('invalid_url_description')}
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
            <Alert variant="warning" title={t('blocked_title')}>
              {t('blocked_description')}
            </Alert>
          </div>
        </AicserUi>
      )}
      <iframe
        src={url}
        title={resolvedFrameTitle}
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
