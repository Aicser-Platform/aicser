'use client';

import React, { Suspense, useEffect, useState } from 'react';
import nextDynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { Alert } from '@/components/aicser-ui/alert';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notifyEmbedError, notifyEmbedReady, notifyEmbedResize, parseEmbedErrorDetail } from '@/utils/embedMessaging';
import { useEmbedTheme } from '@/hooks/useEmbedTheme';
import { useEmbedHostCommands, useEmbedSession, type EmbedSessionState } from '@/hooks/useEmbedSession';
import { EmbedSessionGate } from '@/components/embed/EmbedSessionGate';
import { resolveEmbedToken } from '@/utils/embedSession';
import { EmbedBrandingFooter } from '@/components/embed/EmbedBrandingFooter';
import { buildChartOptions } from '@/app/(dashboard)/dashboards/widgets/ChartOptionsBuilder';
import { useUiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';

const ChartRenderer = nextDynamic(
  () => import('@/app/embedded/chart/[slug]/components/ChartRenderer'),
  { ssr: false }
);

// The backend used to (incorrectly) return a pre-built `echarts_option` from
// a `widgets.config` column that doesn't exist (see the router fix). The
// real `charts` table only stores the query definition (chart_query) and
// style config (chart_options) - actual chart data has to be executed
// server-side and the echarts option built here, client-side, the same way
// every other chart in the app does it (ChartOptionsBuilder.buildChartOptions,
// also used by the dashboard/chart-designer canvas).
type EmbedChart = {
  id: string;
  title?: string;
  chart_type?: string;
  chart_query?: Record<string, unknown>;
  chart_options?: Record<string, unknown>;
  data?: unknown;
};

function EmbedChartContent({ slug }: { slug: string }) {
  const session = useEmbedSession('chart');
  return (
    <EmbedSessionGate session={session}>
      <EmbedChartView slug={slug} session={session} />
    </EmbedSessionGate>
  );
}

function EmbedChartView({ slug, session }: { slug: string; session: EmbedSessionState }) {
  const uiText = useUiText();
  const token = session.token;
  const { theme, themeStyle, dataTheme } = useEmbedTheme(session.theme);
  const [reloadKey, setReloadKey] = useState(0);
  useEmbedHostCommands(session.allowedOrigins, { refresh: () => setReloadKey((k) => k + 1) });

  const [chart, setChart] = useState<EmbedChart | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) {
      setError('Chart slug is required');
      setLoading(false);
      return;
    }

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        // Same-origin, through the Next.js /api/* proxy (pages/api/[...path].ts,
        // which forwards a `charts/...` path straight to the backend's own
        // `/charts/...` route) — not `getBackendUrl()`'s raw NEXT_PUBLIC_API_URL,
        // which is meant to be a Docker-internal hostname for server-side use
        // and isn't reachable from a visitor's actual browser. See
        // embedDashboard.ts's fetchEmbedDashboardPayload for the same fix.
        const qs = token ? `?token=${encodeURIComponent(resolveEmbedToken(token))}` : '';
        const res = await fetch(`/api/charts/embed/${encodeURIComponent(slug)}${qs}`);
        if (!res.ok) {
          const detail = await res.json().catch(() => ({}));
          throw new Error(parseEmbedErrorDetail(detail, `Failed to load chart (${res.status})`));
        }
        const data = (await res.json()) as EmbedChart;
        setChart(data);
        notifyEmbedReady({ kind: 'chart', slug, chartId: data.id });
      } catch (err) {
        const message = plainError(err, 'Failed to load chart');
        setError(message);
        notifyEmbedError(message, 'chart_load_failed');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, [slug, token, reloadKey]);

  useEffect(() => {
    if (!loading && chart) notifyEmbedResize(520);
  }, [loading, chart]);

  if (loading) {
    return (
      <AicserUi>
        <div style={themeStyle} data-theme={dataTheme}>
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 360 }}>
            <Spinner className="size-8" label={uiText("Loading chart...")} />
          </div>
        </div>
      </AicserUi>
    );
  }

  if (error) {
    return (
      <AicserUi>
        <div style={themeStyle} data-theme={dataTheme}>
          <div style={{ margin: 24 }}>
            <Alert variant="destructive" title={uiText("Unable to load chart")}>{error}</Alert>
          </div>
        </div>
      </AicserUi>
    );
  }

  let optionJson = '';
  try {
    if (chart?.data) {
      const built = buildChartOptions(
        chart.chart_type || 'bar',
        chart.data as never,
        (chart.chart_options as never) || {},
      );
      optionJson = built ? JSON.stringify(built) : '';
    }
  } catch {
    optionJson = '';
  }

  if (!optionJson) {
    return (
      <AicserUi>
        <div style={themeStyle} data-theme={dataTheme}>
          <div style={{ margin: 24 }}>
            <Alert variant="warning" title={uiText("Chart has no renderable options")} />
          </div>
        </div>
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <div style={{ ...themeStyle, width: '100%', minHeight: 480 }} data-theme={dataTheme}>
        {chart?.title ? (
          <h3 className="m-0 px-4 py-3 text-lg font-medium">{chart.title}</h3>
        ) : null}
        <ChartRenderer value={optionJson} />
        <EmbedBrandingFooter hidden={theme?.hide_aicser_branding} />
      </div>
    </AicserUi>
  );
}

export default function EmbedChartPage() {
  const routeParams = useParams();
  const slug = typeof routeParams?.slug === 'string' ? routeParams.slug : '';
  return (
    <Suspense fallback={<AicserUi><div style={{ margin: 48 }}><Spinner className="size-8" /></div></AicserUi>}>
      <EmbedChartContent slug={slug} />
    </Suspense>
  );
}
