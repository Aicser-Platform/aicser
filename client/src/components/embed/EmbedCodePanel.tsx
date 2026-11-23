'use client';

import React, { useMemo, useState } from 'react';
import { Code, Copy, ExternalLink, Link } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { notify as message } from '@/lib/ui/notify';
import { buildIframeSnippet, copyEmbedText } from '@/utils/embedSnippet';
import './EmbedCodePanel.css';

export type EmbedCodePanelProps = {
  embedUrl: string;
  loading?: boolean;
  token?: string;
  title?: string;
  iframeHeight?: number;
  showPreview?: boolean;
  hint?: string;
  /** False when the link only opens inside the sites it was made for. */
  openable?: boolean;
};

export function EmbedCodePanel({
  embedUrl,
  loading = false,
  token,
  title,
  iframeHeight = 480,
  showPreview = true,
  hint,
  openable = true,
}: EmbedCodePanelProps) {
  const t = useTranslations('embed_modal');
  const [view, setView] = useState<'iframe' | 'url' | 'preview'>('iframe');

  const iframeCode = useMemo(
    () => (embedUrl ? buildIframeSnippet(embedUrl, { height: iframeHeight, title }) : ''),
    [embedUrl, iframeHeight, title],
  );

  const copy = async (text: string, successKey: 'copied_clipboard' | 'embed_snippet_copied' | 'embed_url_copied') => {
    if (!text) return;
    try {
      await copyEmbedText(text);
      message.success(t(successKey));
    } catch {
      message.error(t('copy_failed'));
    }
  };

  if (loading) {
    return (
      <AicserUi>
        <div className="embed-code-panel flex flex-col items-center gap-2 py-6">
          <Spinner label={t('embed_generating')} />
          <span className="text-sm text-muted-foreground">{t('embed_generating')}</span>
        </div>
      </AicserUi>
    );
  }

  if (!embedUrl) {
    return (
      <AicserUi>
        <Alert variant="info" title={t('embed_no_url')} />
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <div className="embed-code-panel flex flex-col gap-3">
        <p className="embed-code-panel__hint m-0 text-sm text-muted-foreground">
          {hint || t('embed_instructions')}
        </p>

        <Segmented
          label={t('embed_instructions')}
          value={view}
          onChange={setView}
          options={[
            { label: <><Code />{t('embed_iframe_code')}</>, value: 'iframe' },
            { label: <><Link />{t('embed_direct_url')}</>, value: 'url' },
            ...(showPreview
              ? [{ label: <><ExternalLink />{t('embed_preview')}</>, value: 'preview' as const }]
              : []),
          ]}
        />

        {view === 'iframe' ? (
          <>
            <Textarea
              className="embed-code-panel__code"
              value={iframeCode}
              readOnly
              rows={5}
              aria-label={t('embed_iframe_code')}
            />
            <div className="embed-code-panel__actions flex flex-wrap gap-2">
              <Button onClick={() => void copy(iframeCode, 'embed_snippet_copied')}>
                <Copy />
                {t('embed_copy_iframe')}
              </Button>
              {openable ? (
                <Button variant="outline" asChild>
                  <a href={embedUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink />
                    {t('embed_open_preview')}
                  </a>
                </Button>
              ) : null}
            </div>
          </>
        ) : null}

        {view === 'url' ? (
          <>
            <Textarea
              className="embed-code-panel__code"
              value={embedUrl}
              readOnly
              rows={3}
              aria-label={t('embed_direct_url')}
            />
            <div className="embed-code-panel__actions">
              <Button onClick={() => void copy(embedUrl, 'embed_url_copied')}>
                <Copy />
                {t('embed_copy_url')}
              </Button>
            </div>
          </>
        ) : null}

        {view === 'preview' && showPreview ? (
          <div className="embed-code-panel__preview">
            <div className="embed-code-panel__preview-label">{t('embed_preview_note')}</div>
            <iframe
              className="embed-code-panel__preview-frame"
              src={embedUrl}
              title={title || t('embed_preview')}
              style={{ height: iframeHeight }}
              allow="clipboard-write"
            />
          </div>
        ) : null}

        {token ? (
          <>
            <p className="m-0 font-medium">{t('embed_token_label_public')}</p>
            <div className="embed-code-panel__token">{token}</div>
            <Button size="sm" variant="outline" onClick={() => void copy(token, 'copied_clipboard')}>
              <Copy />
              {t('embed_copy_token')}
            </Button>
          </>
        ) : null}
      </div>
    </AicserUi>
  );
}

export default EmbedCodePanel;
