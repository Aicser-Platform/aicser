'use client';

// Tells people *what data* a query hits. Once an enabled pipeline serves a
// source, charts, the SQL editor and AI read its Silver/Gold tables in the
// lakehouse, not the original source (see server query_routing.py).

import React from 'react';
import { Clock, Network } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { SchemaInfo } from '@/stores/useDataSourceStore';
import { AicserUi, AicserUiInline } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

type ServedFrom = SchemaInfo['served_from'];

function relativeTime(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;
  const secs = Math.round((then - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
    ['second', 1],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(secs) >= size || unit === 'second') return rtf.format(Math.round(secs / size), unit);
  }
  return null;
}

/** Source-level notice: a banner (data panels) or a compact tag (toolbars). */
export function LakehouseServingNotice({
  servedFrom,
  variant = 'banner',
}: {
  servedFrom?: ServedFrom;
  variant?: 'banner' | 'tag';
}) {
  const t = useTranslations('lakehouse_serving');
  if (!servedFrom) return null;
  const pending = servedFrom === 'lakehouse_pending';

  if (variant === 'tag') {
    return (
      <AicserUiInline>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex">
              <Badge variant={pending ? 'warning' : 'default'}>
                {pending ? <Clock aria-hidden /> : <Network aria-hidden />}
                {pending ? t('pending_short') : t('served_short')}
              </Badge>
            </span>
          </TooltipTrigger>
          <TooltipContent>{pending ? t('pending_desc') : t('served_desc')}</TooltipContent>
        </Tooltip>
      </AicserUiInline>
    );
  }
  return (
    <AicserUi>
      <Alert
        variant={pending ? 'warning' : 'info'}
        className="mt-2"
        title={pending ? t('pending_title') : t('served_title')}
      >
        {pending ? t('pending_desc') : t('served_desc')}
      </Alert>
    </AicserUi>
  );
}

/** Per-table: which medallion layer answers it, and how fresh it is. */
export function LakehouseLayerTag({
  layer,
  refreshedAt,
  showFreshness = false,
}: {
  layer?: 'silver' | 'gold' | null;
  refreshedAt?: string | null;
  showFreshness?: boolean;
}) {
  const t = useTranslations('lakehouse_serving');
  const locale = useLocale();
  if (!layer) return null;
  const ago = relativeTime(refreshedAt, locale);
  const label = layer === 'gold' ? t('layer_gold') : t('layer_silver');
  const text = `${label}${showFreshness && ago ? ` · ${ago}` : ''}`;
  const badge = (
    <Badge variant={layer === 'gold' ? 'warning' : 'outline'} className="text-[11px]">
      {text}
    </Badge>
  );
  if (!ago) return <AicserUiInline>{badge}</AicserUiInline>;
  return (
    <AicserUiInline>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex">{badge}</span>
        </TooltipTrigger>
        <TooltipContent>{t('refreshed', { when: ago })}</TooltipContent>
      </Tooltip>
    </AicserUiInline>
  );
}
