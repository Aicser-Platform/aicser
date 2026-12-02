'use client';

import React, { useEffect, useState } from 'react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Spinner } from '@/components/aicser-ui/spinner';
import { useTranslations } from 'next-intl';
import { TableRowsSkeleton } from './TableRowsSkeleton';

export type AppLoadingIndicatorProps = {
  /** Shown below (full/inline) or beside (minimal) the mark */
  tip?: React.ReactNode;
  size?: 'small' | 'default' | 'large';
  /**
   * full = viewport overlay (auth gate, page boot)
   * inline = centered in parent, min-height box (page/section loading)
   * minimal = compact, no wrapper box — drop-in for a bare small `<Spin>` inside
   *   buttons, table cells, or inline text
   */
  /** `page`: the page's shape (title, a line, rows) while a route loads, not a spinner on a blank page. */
  variant?: 'full' | 'inline' | 'minimal' | 'page';
  className?: string;
  /**
   * full/inline only: after this many ms, add a calm "taking longer than usual" line with
   * Reload and Back, so a stuck load never leaves the user with a spinner and no way out.
   */
  slowAfterMs?: number;
};

function SlowLoadingHint() {
  const t = useTranslations('common');
  return (
    <div className="app-loading-indicator__slow" style={{ marginTop: 12, textAlign: 'center' }}>
      <div style={{ color: 'var(--ant-color-text-secondary)', marginBottom: 8 }}>{t('loading_slow')}</div>
      <AicserUi>
        <div className="flex justify-center gap-2">
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>{t('reload')}</Button>
          <Button size="sm" variant="ghost" onClick={() => window.history.back()}>{t('go_back')}</Button>
        </div>
      </AicserUi>
    </div>
  );
}

/** Logo size per mark, also set inline: the loader can paint before the stylesheet arrives, and
 * an unstyled <img> showed the logo full size in the top-left corner. */
const LOGO_PX = { small: 20, default: 30, large: 44 } as const;

const MARK_SIZE_CLASS = {
  small: 'app-loading-indicator__mark--small',
  default: 'app-loading-indicator__mark--default',
  large: 'app-loading-indicator__mark--large',
} as const;

/**
 * Shared, on-brand loading indicator for auth gates, full-page boot, dashboard
 * sections, and inline spinners. `full`/`inline` render the Aicser mark with a
 * spinning brand-color ring; `minimal` is the kit's small spinner for places too small for the mark.
 */
export function AppLoadingIndicator({
  tip,
  size,
  variant = 'inline',
  className = '',
  slowAfterMs,
}: AppLoadingIndicatorProps) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!slowAfterMs || variant === 'minimal') return;
    const id = window.setTimeout(() => setSlow(true), slowAfterMs);
    return () => window.clearTimeout(id);
  }, [slowAfterMs, variant]);

  if (variant === 'page') {
    return (
      <div className={['page-wrapper app-loading-page', className].filter(Boolean).join(' ')} role="status" aria-live="polite" aria-busy="true">
        <span className="sr-only">{tip}</span>
        <div className="app-loading-page__title" />
        <div className="app-loading-page__line" />
        <div className="app-loading-page__body">
          <TableRowsSkeleton columns={5} rows={7} />
        </div>
        {slow ? <SlowLoadingHint /> : null}
      </div>
    );
  }

  if (variant === 'minimal') {
    return (
      <span
        className={['app-loading-indicator-minimal', className].filter(Boolean).join(' ')}
        role="status"
        aria-live="polite"
        aria-busy="true"
      >
        <span className="aicser-ui"><Spinner className={size === 'large' ? 'size-6' : size === 'default' ? 'size-5' : 'size-4'} label={typeof tip === 'string' ? tip : undefined} /></span>
        {tip ? <span className="app-loading-indicator-minimal__tip">{tip}</span> : null}
      </span>
    );
  }

  const resolvedSize = size ?? (variant === 'full' ? 'large' : 'default');
  const markClass = MARK_SIZE_CLASS[resolvedSize as keyof typeof MARK_SIZE_CLASS] ?? MARK_SIZE_CLASS.default;
  const logoPx = LOGO_PX[resolvedSize as keyof typeof LOGO_PX] ?? LOGO_PX.default;

  const rootClass = [
    'app-loading-indicator',
    variant === 'full' ? 'app-loading-indicator--full' : 'app-loading-indicator--inline',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={rootClass}
      role="status"
      aria-live="polite"
      aria-busy="true"
      // Centred without the stylesheet too (see LOGO_PX).
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        ...(variant === 'full' ? { position: 'fixed', inset: 0, zIndex: 9999 } : {}),
      }}
    >
      <div className={`app-loading-indicator__mark ${markClass}`}>
        <span className="app-loading-indicator__ring" aria-hidden="true" />
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative, must render before hydration/auth resolve */}
        <img
          src="/aiser-logo.png"
          alt=""
          className="app-loading-indicator__logo"
          aria-hidden="true"
          width={logoPx}
          height={logoPx}
          style={{ width: logoPx, height: logoPx }}
        />
      </div>
      {tip ? <div className="app-loading-indicator__tip">{tip}</div> : null}
      {slow ? <SlowLoadingHint /> : null}
    </div>
  );
}

/** The page skeleton: the route's and a lazily loaded page's waits look the same, so nothing flashes between them. */
export function PageLoading() {
  return <AppLoadingIndicator variant="page" slowAfterMs={8000} />;
}

export default AppLoadingIndicator;
