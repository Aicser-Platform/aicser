'use client';

import React, { useState } from 'react';
import { Image as ImageIcon, Link, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { FileButton } from '@/components/aicser-ui/file-button';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { notify as message } from '@/lib/ui/notify';
import './ImageWidget.css';

const MAX_UPLOAD_BYTES = 2.5 * 1024 * 1024; // ~2.5MB — stored on the widget config

export type ImageObjectFit = 'contain' | 'cover' | 'fill' | 'none';

export interface ImageWidgetProps {
  config?: {
    imageUrl?: string;
    src?: string;
    altText?: string;
    objectFit?: ImageObjectFit;
    borderRadius?: number;
  };
  onUpdate?: (updates: Record<string, unknown>) => void;
  readOnly?: boolean;
  isSelected?: boolean;
}

function isHttpUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function isDataImageUrl(url: string): boolean {
  return /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(url);
}

export function ImageWidget({ config = {}, onUpdate, readOnly = false }: ImageWidgetProps) {
  const t = useTranslations('dashboards');
  const tw = useTranslations('dash_widget');
  const src = (config.imageUrl || config.src || '').trim();
  const [urlDraft, setUrlDraft] = useState('');
  const [mode, setMode] = useState<'url' | 'upload'>('url');

  const applyUrl = (next: string) => {
    const cleaned = next.trim();
    if (!cleaned) {
      onUpdate?.({ imageUrl: '' });
      return;
    }
    if (!isHttpUrl(cleaned) && !isDataImageUrl(cleaned)) {
      message.error(tw('image_invalid_url'));
      return;
    }
    onUpdate?.({ imageUrl: cleaned });
  };

  const handleFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      message.error(tw('image_invalid_file'));
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      message.error(tw('image_too_large'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (result) onUpdate?.({ imageUrl: result });
    };
    reader.onerror = () => {
      message.error(tw('image_upload_failed'));
    };
    reader.readAsDataURL(file);
  };

  if (!src) {
    if (readOnly) {
      return (
        <AicserUi>
          <div className="image-widget image-widget--empty">
            <Empty title={tw('image_empty_readonly')} className="py-4" />
          </div>
        </AicserUi>
      );
    }

    return (
      <AicserUi>
        <div className="image-widget image-widget--setup no-drag" onClick={(e) => e.stopPropagation()}>
          <div className="image-widget-setup-icon" aria-hidden>
            <ImageIcon />
          </div>
          <div className="image-widget-setup-title">{t('image_url')}</div>
          <Segmented
            label={t('image_url')}
            size="sm"
            value={mode}
            onChange={(v) => setMode(v as 'url' | 'upload')}
            options={[
              { label: <span className="inline-flex items-center gap-1"><Link className="size-3.5" />{tw('image_mode_url')}</span>, value: 'url' },
              { label: <span className="inline-flex items-center gap-1"><Upload className="size-3.5" />{tw('image_mode_upload')}</span>, value: 'upload' },
            ]}
          />
          {mode === 'url' ? (
            <div className="image-widget-setup-row">
              <Input
                value={urlDraft}
                placeholder={t('image_url_placeholder')}
                onChange={(e) => setUrlDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applyUrl(urlDraft);
                }}
              />
              <Button size="sm" onClick={() => applyUrl(urlDraft)}>
                {tw('image_apply')}
              </Button>
            </div>
          ) : (
            <div
              className="image-widget-dragger"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file) handleFile(file);
              }}
            >
              <FileButton accept="image/*" variant="outline" onFiles={(files) => files[0] && handleFile(files[0])}>
                {tw('image_drop_hint')}
              </FileButton>
              <p className="image-widget-dragger-hint">{tw('image_drop_limit')}</p>
            </div>
          )}
        </div>
      </AicserUi>
    );
  }

  return (
    <div className="image-widget image-widget--media">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={config.altText || ''}
        style={{
          maxWidth: '100%',
          maxHeight: '100%',
          width: config.objectFit === 'fill' ? '100%' : undefined,
          height: config.objectFit === 'fill' || config.objectFit === 'cover' ? '100%' : undefined,
          objectFit: config.objectFit || 'contain',
          borderRadius: config.borderRadius || 0,
        }}
      />
      {!readOnly && (
        <AicserUi>
          <div className="image-widget-replace no-drag" onClick={(e) => e.stopPropagation()}>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                onUpdate?.({ imageUrl: '' });
                setUrlDraft('');
              }}
            >
              {tw('image_replace')}
            </Button>
          </div>
        </AicserUi>
      )}
    </div>
  );
}

export default ImageWidget;
